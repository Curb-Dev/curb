// A token link's preview (web/api/, vercel.json), run as the host runs it, with
// the chain played by a fake endpoint. What is held:
//   - the card names the launch, its symbol, its logo and its paired asset;
//   - a stranger's name, symbol, metadata and picture stay text and pixels:
//     none of them becomes markup, a request to another server, or a decode of
//     a picture larger than it should be;
//   - what is no launch, is hidden or cannot be read gets the site's own card;
//   - only a preview crawler is sent to it, and the page it gets is app.html.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { deflateSync } from 'node:zlib';
import { toFunctionSelector } from 'viem';
import { ROOT } from './helpers.ts';

const WEB = join(ROOT, '..', '..', 'web');
const web = (f: string): string => readFileSync(join(WEB, f), 'utf8');
const lib = (f: string): Promise<any> => import(pathToFileURL(join(WEB, 'api', f)).href);
const P = await lib('_lib/preview.mjs');
const { draw, drawable, covered } = await lib('_lib/draw.mjs');
const card = (await lib('token-card.mjs')).default;
const image = (await lib('token-image.mjs')).default;
const D = JSON.parse(web('agents/deployment.json'));
const VERCEL = JSON.parse(web('vercel.json'));
const APP = web('app.html');

// ------------------------------------------------------------------- the chain

const REGISTRY = D.contracts.registry as string;
const asset = (symbol: string) => D.assets.find((a: any) => a.symbol === symbol);
const word = (n: bigint | number | string): string => BigInt(n).toString(16).padStart(64, '0');
const abiBytes = (b: Buffer): string => word(b.length) + b.toString('hex').padEnd(Math.ceil(b.length / 32) * 64, '0');
const abiString = (s: string): string => word(32) + abiBytes(Buffer.from(s));
const metadata = (o: unknown): string => 'data:application/json;base64,' + Buffer.from(JSON.stringify(o)).toString('base64');
interface Launch { name?: string; symbol?: string; uri?: string; quote?: string }

/** aggregate3's answer for the calls in `data`, each answered by `one`. */
function aggregate(data: string, one: (to: string, call: string) => string | null): string {
  const h = data.slice(10), at = (i: number) => Number(BigInt('0x' + h.slice(i * 2, i * 2 + 64)));
  const list = at(0), n = at(list), items: string[] = [];
  for (let i = 0; i < n; i++) {
    const p = list + 32 + at(list + 32 + i * 32), len = at(p + at(p + 64));
    const r = one('0x' + h.slice(p * 2 + 24, p * 2 + 64), h.slice((p + at(p + 64) + 32) * 2, (p + at(p + 64) + 32 + len) * 2));
    items.push(word(r === null ? 0 : 1) + word(64) + abiBytes(Buffer.from(r ?? '', 'hex')));
  }
  let off = n * 32;
  const heads = items.map((i) => { const w = word(off); off += i.length / 2; return w; });
  return '0x' + word(32) + word(n) + heads.join('') + items.join('');
}
const SEL = Object.fromEntries(['launchOf(address)', 'name()', 'symbol()', 'tokenURI()'].map((s) => [toFunctionSelector(s).slice(2), s]));
const chain = (launches: Record<string, Launch>) => (to: string, call: string): string | null => {
  const what = SEL[call.slice(0, 8)];
  assert.ok(what, 'an unexpected call: ' + call.slice(0, 8));
  if (what === 'launchOf(address)') {
    assert.equal(to, REGISTRY);
    const l = launches['0x' + call.slice(32)];
    return l ? word('0xc0') + word(l.quote ?? asset('WETH').token) + word(0).repeat(10) : null;
  }
  const l = launches[to];
  if (!l) return null;
  return abiString(what === 'name()' ? l.name ?? 'Token' : what === 'symbol()' ? l.symbol ?? 'TOK' : l.uri ?? '');
};

type Reply = (url: string, data: string, signal: AbortSignal) => Promise<Response> | Response;
const rpc = (result: unknown) => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
const realFetch = globalThis.fetch;
let asked: string[] = [], reply: Reply = () => { throw new Error('no chain in this test'); };
beforeEach(() => {
  asked = [];
  globalThis.fetch = (async (url: any, init: any) => {
    asked.push(String(url));
    return reply(String(url), init?.body ? JSON.parse(init.body).params[0].data : '', init?.signal);
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; });
const live = (launches: Record<string, Launch>): Reply => (_u, data) => rpc(aggregate(data, chain(launches)));

let serial = 0;
/** A fresh address: the module keeps what it read for a minute. */
const token = (): string => '0x' + (++serial).toString(16).padStart(4, '0') + 'ab'.repeat(18);

async function get(handler: any, url: string, query?: Record<string, string>) {
  const res: any = { headers: {} as Record<string, string>, setHeader(k: string, v: unknown) { this.headers[k] = String(v); }, end(b?: unknown) { this.body = b; } };
  const quiet = console.error;
  console.error = () => {};
  try { await handler({ url, query }, res); } finally { console.error = quiet; }
  return res;
}
const tag = (html: string, name: string): string | undefined => new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`).exec(html)?.[1];
const unescape = (s = ''): string => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));

// ----------------------------------------------------------------- the pictures

function png(w: number, h: number, colour = [255, 0, 0, 255]): Buffer {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t: string, d: Buffer) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length); b.write(t, 4, 'latin1'); d.copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const rows = w * h <= 1 << 16 ? Buffer.concat(Array(h).fill(Buffer.concat([Buffer.of(0), ...Array(w).fill(Buffer.from(colour))]))) : Buffer.alloc(16);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
const riff = (...chunks: [string, Buffer][]): Buffer => {
  const body = Buffer.concat(chunks.map(([k, d]) => { const h = Buffer.alloc(8); h.write(k, 'latin1'); h.writeUInt32LE(d.length, 4); return Buffer.concat([h, d, Buffer.alloc(d.length & 1)]); }));
  const h = Buffer.alloc(12); h.write('RIFF', 'latin1'); h.writeUInt32LE(body.length + 4, 4); h.write('WEBP', 8, 'latin1');
  return Buffer.concat([h, body]);
};
const vp8x = (w: number, h: number, flags = 0): Buffer => { const b = Buffer.alloc(10); b[0] = flags; b.writeUIntLE(w - 1, 4, 3); b.writeUIntLE(h - 1, 7, 3); return b; };
const vp8l = (w: number, h: number): Buffer => { const b = Buffer.alloc(24); b[0] = 0x2f; b.writeUInt32LE(((w - 1) | ((h - 1) << 14)) >>> 0, 1); return b; };
const uri = (kind: string, b: Buffer): string => `data:image/${kind};base64,` + b.toString('base64');
/** The real $CURB logo as the chain holds it: a 128 by 128 WebP. */
const CURB_LOGO = readFileSync(join(ROOT, 'test', 'fixtures', 'curb-logo.webp'));
const sizeOf = (b: Buffer): number[] => [b.readUInt32BE(16), b.readUInt32BE(20)];

/** Valid UTF-8 from its first byte to its last, with a WebP's header. */
function svgInWebp(): Buffer {
  const b = riff(['VP8L', Buffer.from([0x2f, 0, 0, 0, 0])]);
  b.writeUInt32LE(0x7f7f, 4);
  return Buffer.concat([b, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#f00"/></svg>')]);
}

// ====================================================================== the card

test("a launch's link names it, its symbol and its paired asset, and shows its own picture", async () => {
  const t = token();
  reply = live({ [t]: { name: 'Graphics Club', symbol: 'GPU', quote: asset('NVDAc').token, uri: metadata({ image: uri('webp', CURB_LOGO), description: 'BUY NOW', website: 'https://evil.example' }) } });
  const r = await get(card, '/api/token-card?address=' + t);
  assert.equal(r.statusCode, 200);
  assert.equal(r.headers['content-type'], 'text/html; charset=utf-8');
  assert.equal(r.headers['cache-control'], 'no-store', 'the same address answers visitors with the plain page');
  const html = String(r.body);
  assert.equal(unescape(tag(html, 'og:title')), '$GPU (Graphics Club), paired with NVDAc on Curb');
  assert.match(unescape(tag(html, 'og:description')), /paired with NVDAc\. Its name and logo were set by its creator\. A launch token gives no claim on any share or company\.$/);
  assert.equal(tag(html, 'og:url'), 'https://curbfun.xyz/token/' + t);
  assert.equal(tag(html, 'twitter:card'), 'summary_large_image');
  assert.ok(!html.includes('BUY NOW') && !html.includes('evil.example'), "the creator's description and links are not shown");
  const src = new URL(tag(html, 'og:image')!);
  assert.equal(src.origin + src.pathname, 'https://curbfun.xyz/token-image/' + t + '.png');
  // THE PAGE IS app.html: every line of it but the six the card replaces.
  const lines = new Set(html.split('\n'));
  assert.ok(APP.split('\n').filter((l) => !lines.has(l)).length <= 6);

  const pic = await get(image, src.pathname + src.search);
  assert.equal(pic.statusCode, 200);
  assert.equal(pic.headers['content-type'], 'image/png');
  assert.match(pic.headers['cache-control'], /s-maxage=31536000/);
  assert.deepEqual(sizeOf(pic.body), [1200, 630]);
  // THE LOGO IS IN IT: without one the same launch draws a different picture.
  const launch = await P.launchOf(t);
  assert.equal(launch.logo.length, CURB_LOGO.length);
  assert.notDeepEqual(Buffer.from(await draw({ ...launch, logo: null })), pic.body);
  assert.equal(asked.length, 1, 'the card and its picture are one read of the chain');
});

test('every paired asset is named as the site names it, and only a stock carries the words on shares', async () => {
  // ONE CLOSED TO NEW LAUNCHES TOO: its launches are shown, so their links are.
  for (const a of D.assets) {
    const t = token();
    reply = live({ [t]: { quote: a.token } });
    const html = String((await get(card, '/x?address=' + t)).body);
    assert.ok(unescape(tag(html, 'og:title')).includes('paired with ' + a.display + ' on'), a.symbol);
    assert.match(tag(html, 'og:description')!, /Its name was set by its creator\./, 'no logo, so none was set');
    assert.equal(/no claim on any share/.test(tag(html, 'og:description')!), a.kind === 'stock', a.symbol);
  }
});

test("a stranger's name and symbol stay text: no tag, no attribute, no replacement pattern, nothing invisible", async () => {
  const t = token();
  reply = live({ [t]: { name: `"><script>alert(1)</script>'&$1$&`, symbol: '\u202eCRU\u200bB\u0000' } });
  const html = String((await get(card, '/x?address=' + t)).body);
  assert.equal((html.match(/<script/g) ?? []).length, (APP.match(/<script/g) ?? []).length);
  assert.ok(!/[\u202e\u200b\u0000]/.test(html.slice(0, html.indexOf('<body'))));
  assert.equal(unescape(tag(html, 'og:title')), `$CRUB ("><script>alert(1)</script>'&$1$&), paired with ETH on Curb`);
  // A LONG ONE IS CUT, a blank one is the address, a "$" is not doubled.
  const [long, blank, dollar] = [token(), token(), token()];
  reply = live({ [long]: { name: 'N'.repeat(5000), symbol: 'S'.repeat(5000) }, [blank]: { name: ' \u3164 ', symbol: '\u200b' }, [dollar]: { symbol: '$$CASH' } });
  assert.deepEqual([(await P.launchOf(long)).name.length, (await P.launchOf(long)).symbol.length], [48, 16]);
  assert.match((await P.launchOf(blank)).symbol, /^0x[0-9a-f]{4}…[0-9a-f]{4}$/);
  assert.equal((await P.launchOf(dollar)).symbol, 'CASH');
});

test("what is invisible is what the site's index says is", () => {
  const rule = (src: string): string => /const INVISIBLE = (\/.*\/gu);/.exec(src)![1];
  assert.equal(rule(web('api/_lib/preview.mjs')), rule(readFileSync(join(ROOT, 'scripts', 'index-launches.ts'), 'utf8')));
});

test("no launch, a hidden one, or no answer: app.html's own card, and the site's own picture", async () => {
  const [none, broken] = [token(), token()];
  const plain = async (t: string) => {
    assert.equal(String((await get(card, '/x?address=' + t)).body), APP);
    const r = await get(image, '/x?address=' + t);
    assert.deepEqual([r.statusCode, r.headers.location, r.headers['cache-control']], [302, '/og.png', 'no-store']);
  };
  reply = live({});
  assert.equal(await P.launchOf(none), null, 'the registry has answered: it is no launch');
  await plain(none);
  await plain('0x12');
  await plain('');
  reply = () => new Response('busy', { status: 429 });
  await plain(broken);
  assert.ok(new Set(asked).size === 3, 'every endpoint is tried before giving up');
  // A FAILED READ IS NOT KEPT: the next request asks again.
  reply = live({ [broken]: { symbol: 'BACK' } });
  assert.equal((await P.launchOf(broken)).symbol, 'BACK');
  // AN ASSET THIS SITE DOES NOT NAME is not guessed at.
  const odd = token();
  reply = live({ [odd]: { quote: '0x' + '11'.repeat(20) } });
  assert.equal(await P.launchOf(odd), null);
});

test('config.js hiding a launch, or its asset, takes its card away', () => {
  // READ BY A COPY OF THE FILES with the switches set, since the list is
  // config.js's own and is empty as committed.
  const src = web('api/_lib/preview.mjs');
  const body = /function hidden\(\) \{[\s\S]*?\n\}/.exec(src)![0];
  const run = (config: string) => vm.runInNewContext(`(${body})()`, { readFileSync: () => config, web: (f: string) => f, runInNewContext: vm.runInNewContext, String });
  const config = web('config.js');
  assert.equal(JSON.stringify(run(config)), '{"launches":[],"factories":[]}', 'as committed nothing is hidden');
  const off = run(config.replace('hiddenLaunches: []', 'hiddenLaunches: [" 0xAB "]').replace('hiddenFactories: []', 'hiddenFactories: ["0xCD"]'));
  assert.equal(JSON.stringify(off), '{"launches":["0xab"],"factories":["0xcd"]}');
  assert.match(src, /if \(off\.launches\.includes\(token\)\) return null;/);
  assert.match(src, /off\.factories\.includes\(asset\.factory\)\) return null;/);
  for (const a of D.assets) assert.equal(a.factory, a.factory.toLowerCase());
});

test('a slow endpoint does not hold the card up, and a hostile answer is refused', async () => {
  const t = token(), good = live({ [t]: { symbol: 'FAST' } });
  reply = (u, d, s) => (u.includes('tenderly') ? new Promise((_, no) => s.addEventListener('abort', () => no(new Error('dropped')))) : good(u, d, s));
  const began = Date.now();
  assert.equal((await P.launchOf(t)).symbol, 'FAST');
  assert.ok(Date.now() - began < 3000);
  // TOO LONG, NOT HEX, LENGTHS THAT POINT PAST THE END: the next one is asked.
  const n = asked.length;
  for (const bad of ['0x' + 'ab'.repeat(700_000), 'hello', '0x' + word(32) + word(4) + 'ff'.repeat(128), '0x' + word(32) + word(4) + word(1 << 30).repeat(4), null]) {
    const one = token(), ok = live({ [one]: { symbol: 'OK' } });
    reply = (u, d, s) => (u.includes('tenderly') ? rpc(bad) : ok(u, d, s));
    assert.equal((await P.launchOf(one)).symbol, 'OK');
  }
  assert.equal(asked.length, n + 10);
  // A GOOD ANSWER, BUT A MEGABYTE LONG: not read to its end.
  const big = token(), said = (symbol: string) => live({ [big]: { symbol } });
  reply = async (u, d, s) => {
    if (!u.includes('tenderly')) return said('SHORT')(u, d, s);
    return new Response(await (await said('LONG')(u, d, s)).text() + ' '.repeat(1024 * 1024));
  };
  assert.equal((await P.launchOf(big)).symbol, 'SHORT');
});

// ==================================================================== the logo

test('a logo is drawn only as bytes the chain holds, and only at a size that is safe to open', () => {
  const ok = (u: string) => P.rasterOf(u) !== null;
  assert.ok(ok(uri('webp', CURB_LOGO)));
  assert.ok(ok(uri('png', png(128, 128))) && ok(uri('png', png(1024, 1024))));
  assert.ok(ok(uri('webp', riff(['VP8X', vp8x(128, 128)], ['VP8L', vp8l(128, 128)]))));
  // ITS OWN BYTES DECIDE, not the name it gives itself.
  assert.ok(ok(uri('webp', png(16, 16))));
  for (const [what, u] of Object.entries({
    'an address': 'https://evil.example/logo.png', 'an ipfs address': 'ipfs://bafy', 'this server': 'http://169.254.169.254/latest', 'a file': 'file:///etc/passwd',
    svg: 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>').toString('base64'),
    'svg called png': uri('png', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>')),
    gif: 'data:image/gif;base64,' + Buffer.from('GIF89a' + '\0'.repeat(40)).toString('base64'),
    'a png of 4 gigapixels': uri('png', png(65535, 65535)), 'one pixel too wide': uri('png', png(1025, 8)), 'no width': uri('png', png(0, 8)),
    'a webp of 16383 a side': uri('webp', riff(['VP8L', vp8l(16383, 16383)])),
    'a small canvas around a large picture': uri('webp', riff(['VP8X', vp8x(16, 16)], ['VP8L', vp8l(16383, 16383)])),
    'a large canvas around a small picture': uri('webp', riff(['VP8X', vp8x(16383, 16383)], ['VP8L', vp8l(16, 16)])),
    'an animated webp': uri('webp', riff(['VP8X', vp8x(16, 16, 2)], ['VP8L', vp8l(16, 16)])),
    'a webp cut short': uri('webp', CURB_LOGO.subarray(0, 40)),
    'a jpeg with no size': uri('jpeg', Buffer.concat([Buffer.from('ffd8ffd9', 'hex'), Buffer.alloc(40)])),
    // AN SVG BEHIND A PICTURE'S HEADER: the renderer looks for one in any bytes
    // that read as text. This one is 26 bytes of a 1 by 1 WebP, then a drawing.
    'an svg behind a webp header': uri('webp', svgInWebp()),
    'too many bytes': uri('png', Buffer.concat([png(8, 8), Buffer.alloc(50_000)])),
    empty: '', 'not a string': 7 as unknown as string,
  })) assert.equal(ok(u), false, what);
  const jpeg = (w: number, h: number) => { const b = Buffer.alloc(60); Buffer.from('ffd8ffe00010', 'hex').copy(b); Buffer.from('ffc0001108', 'hex').copy(b, 20); b.writeUInt16BE(h, 25); b.writeUInt16BE(w, 27); return uri('jpeg', b); };
  assert.deepEqual([ok(jpeg(128, 128)), ok(jpeg(128, 9000)), ok(jpeg(9000, 128))], [true, false, false]);
});

test('nothing is fetched to draw, whatever the metadata says; a logo that will not open leaves the letter, and the next picture draws', async () => {
  const base = { token: token(), name: 'Name', symbol: 'SYM', pair: 'ETH', stock: false };
  const letter = Buffer.from(await draw({ ...base, logo: null }));
  // THE HEADER IS FINE AND THE REST IS RUBBISH: past rasterOf, refused by the decoder.
  for (const bad of [riff(['VP8L', vp8l(64, 64)]), Buffer.concat([png(64, 64).subarray(0, 50), Buffer.alloc(40, 7)])]) {
    assert.ok(P.rasterOf(uri('webp', bad)));
    assert.deepEqual(Buffer.from(await draw({ ...base, logo: bad })), letter);
  }
  assert.deepEqual(Buffer.from(await draw({ ...base, logo: null })), letter);
  const t = token();
  reply = live({ [t]: { uri: metadata({ image: 'https://evil.example/x.png' }) } });
  const l = await P.launchOf(t);
  assert.equal(l.logo, null);
  await draw(l);
  await draw({ ...base, name: '<img src="https://evil.example/a.png">', symbol: 'url(https://evil.example)', logo: png(8, 8) });
  assert.deepEqual(asked.filter((u) => u.includes('evil')), []);
  assert.equal(asked.length, 1);
});

test('an SVG called a WebP is never drawn: not by its header, nor as the metadata of a launch', async () => {
  // WHAT THE RULE IS FOR: handed to the renderer, it is drawn, whatever its header says.
  const base = { token: token(), name: '', symbol: 'SVG', pair: 'ETH', stock: false };
  const letter = Buffer.from(await draw({ ...base, logo: null }));
  assert.notDeepEqual(Buffer.from(await draw({ ...base, logo: svgInWebp() })), letter, 'the renderer no longer draws it: the rule may go');
  const t = token();
  reply = live({ [t]: { symbol: 'SVG', uri: metadata({ image: uri('webp', svgInWebp()) }) } });
  assert.equal((await P.launchOf(t)).logo, null);
  // AND EVERY REAL PICTURE HERE STILL PASSES.
  for (const b of [CURB_LOGO, png(1, 1), png(128, 128)]) assert.ok(P.rasterOf(uri('webp', b)));
});

test("the letter in place of a logo is one the font has, and a small capital's is itself", async () => {
  const base = { token: token(), name: '', pair: 'ETH', stock: false, logo: null };
  const bold = covered(readFileSync(join(WEB, 'api', '_lib', 'vendor', 'inter-0.4.3', 'Inter_800ExtraBold.ttf')));
  const src = web('api/_lib/draw.mjs');
  const rule = /const first = [\s\S]*?: first;/.exec(src)![0];
  const letterOf = (symbol: string): string => vm.runInNewContext('(() => {' + rule + ' return letter; })()', { symbol, has: bold });
  assert.deepEqual([letterOf('ɪɴ'), letterOf('curb'), letterOf('ß'), letterOf('!!'), letterOf('жук')], ['ɪ', 'C', 'ß', '$', 'Ж']);
  assert.deepEqual(sizeOf(Buffer.from(await draw({ ...base, symbol: 'ɪɴ' }))), [1200, 630]);
});

test('names the font lacks, stacked accents and very long words are drawn without breaking the picture', async () => {
  assert.equal(drawable('Ünïcödé Жук ελ 🐱 ok'), 'Ünïcödé Жук ελ ok');
  // A LETTER IT LACKS, AND THE WORD IS NOT SHOWN: without it, it would be another.
  for (const s of ['ɪɴᴜ', 'CURB猫', 'a 猫 b', '𝓒URB']) assert.equal(drawable(s), '', s);
  assert.equal(drawable('Z' + '\u0301'.repeat(40) + 'algo'), 'Źalgo');
  const font = (f: string) => readFileSync(join(WEB, 'api', '_lib', 'vendor', 'inter-0.4.3', f));
  const bold = covered(font('Inter_800ExtraBold.ttf')), medium = covered(font('Inter_500Medium.ttf'));
  for (let c = 32; c < 0x2100; c++) assert.equal(bold(c), medium(c), 'the two weights differ at U+' + c.toString(16));
  assert.ok(bold(0x41) && bold(0x2026) && !bold(0x732b) && !bold(0xffff));
  for (const l of [{ symbol: 'W'.repeat(16), name: 'W'.repeat(48) }, { symbol: '猫', name: '🐱' }, { symbol: '!!!', name: '' }]) {
    assert.deepEqual(sizeOf(Buffer.from(await draw({ token: token(), pair: 'VIRTUAL', stock: false, logo: null, ...l }))), [1200, 630]);
  }
});

test('a picture has one address: any other query, version or spelling is sent on to it, not drawn', async () => {
  const t = token();
  reply = live({ [t]: { symbol: 'ONE' } });
  const at = P.imagePath(await P.launchOf(t));
  assert.match(at, new RegExp('^/token-image/' + t + '\\.png\\?v=[0-9a-f]{12}$'));
  const v = at.split('v=')[1], path = at.split('?')[0];
  for (const [url, query] of [[path], [path + '?v=old'], [path + '?v=' + v + '&x=1'], [path + '?v=' + v + '&v=2'], [path.replace('ab', 'AB') + '?v=' + v], ['/api/token-image?address=' + t]] as [string, any?][]) {
    const r = await get(image, url, query);
    assert.deepEqual([r.statusCode, r.headers.location, r.headers['cache-control']], [302, at, 'no-store'], url);
  }
  // AS THE HOST HANDS IT OVER: the path asked for, or the rewrite's own, with
  // its query beside it.
  for (const [url, query] of [[at], ['/api/token-image?address=' + t + '&v=' + v], [at, { address: t, v }]] as [string, any?][]) {
    assert.equal((await get(image, url, query)).statusCode, 200, url);
  }
  // SPELLED ANOTHER WAY, IT IS THE SAME PICTURE, drawn once.
  const first = (await get(image, at)).body;
  for (const q of ['?&v=' + v, '?&&&v=' + v, '?v=' + v + '&', '?%76=' + v]) assert.equal((await get(image, path + q)).body, first, q);
  // SOMETHING ELSE IN THE PICTURE, ANOTHER ADDRESS.
  const u = token();
  reply = live({ [u]: { symbol: 'ONE', uri: metadata({ image: uri('png', png(8, 8)) }) } });
  const other = await P.launchOf(u);
  assert.notEqual(other.version, v);
});

test("a link's own ?address= never shows another launch's card, nor draws its picture under made-up names", async () => {
  const [mine, other] = [token(), token()];
  reply = live({ [mine]: { symbol: 'MINE' }, [other]: { symbol: 'OTHER' } });
  const title = async (url: string, query?: Record<string, any>) => unescape(tag(String((await get(card, url, query)).body), 'og:title'));
  assert.match(await title('/token/' + mine + '?address=' + other), /^\$MINE /);
  assert.match(await title('/token/' + mine, { address: other }), /^\$MINE /);
  // UNDER THE FUNCTION'S OWN NAME, with two: neither.
  for (const [url, query] of [['/api/token-card?address=' + mine + '&address=' + other], ['/api/token-card?address=' + mine, { address: other }], ['/api/token-card', { address: [mine, other] }]] as [string, any?][]) {
    assert.equal(await title(url, query), 'Launch a token on Curb', url);
  }
  const at = P.imagePath(await P.launchOf(other));
  const r = await get(image, '/token-image/0x' + '11'.repeat(20) + '.png?' + at.split('?')[1] + '&address=' + other);
  assert.deepEqual([r.statusCode, r.headers.location], [302, '/og.png']);
});

// ==================================================================== the host

test('only a preview crawler is sent to the card: a visitor and a search engine get the file', () => {
  const at = VERCEL.rewrites.findIndex((r: any) => r.destination.startsWith('/api/token-card'));
  const rule = VERCEL.rewrites[at];
  assert.ok(at >= 0 && at < VERCEL.rewrites.findIndex((r: any) => r.source === '/token/:address'), 'a rule that matches first wins');
  assert.equal(rule.has.length, 1);
  assert.equal(rule.has[0].key, 'user-agent');
  // A LINK WITH AN `address` OF ITS OWN never reaches a function: the host
  // would merge it with the rewrite's.
  for (const r of VERCEL.rewrites.filter((x: any) => x.destination.startsWith('/api/'))) assert.deepEqual(r.missing, [{ type: 'query', key: 'address' }], r.source);
  // WHOLE OR ANYWHERE: the host's documentation does not say which, so the
  // value must mean the same both ways.
  for (const re of [new RegExp('^(?:' + rule.has[0].value + ')$'), new RegExp(rule.has[0].value)]) {
    for (const ua of ['Twitterbot/1.0', 'TelegramBot (like TwitterBot)', 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
      'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)', 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)', 'WhatsApp/2.23.20.0',
      'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)']) assert.ok(re.test(ua), ua);
    for (const ua of ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Twitter for iPhone/11.0',
      'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36 Telegram-Android/12.0',
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)']) assert.ok(!re.test(ua), ua);
  }
  assert.ok(VERCEL.rewrites.some((r: any) => r.source.startsWith('/token-image/') && r.destination === '/api/token-image?address=:address'));
  // EVERY FILE A FUNCTION READS IS SENT WITH IT.
  const sent = (f: string): string => VERCEL.functions['api/' + f].includeFiles;
  for (const f of ['config.js', 'agents/deployment.json']) assert.ok(sent('token-card.mjs').includes(f) && sent('token-image.mjs').includes(f), f);
  assert.ok(sent('token-card.mjs').includes('app.html') && sent('token-image.mjs').includes('api/_lib/vendor/**'));
});

test('the functions hold no key, send nothing and write nothing', () => {
  for (const f of ['token-card.mjs', 'token-image.mjs', '_lib/preview.mjs', '_lib/draw.mjs']) {
    const src = web('api/' + f);
    assert.doesNotMatch(src, /process\.env|writeFile|eth_send|eth_sign|set-cookie|alchemy|authorization/i, f);
  }
  const urls = [...web('api/_lib/preview.mjs').matchAll(/"(https:\/\/[^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(urls, ['https://base.gateway.tenderly.co', 'https://mainnet.base.org', 'https://base-rpc.publicnode.com']);
});

test('every vendored file is the one VENDORED.txt records', () => {
  const dir = join(WEB, 'api', '_lib', 'vendor');
  const list = new Map([...readFileSync(join(dir, 'VENDORED.txt'), 'utf8').matchAll(/^ {2}([0-9a-f]{64}) {2}(\S+)\r?$/gm)].map((m) => [m[2], m[1]]));
  const files = (readdirSync(dir, { recursive: true }) as string[]).filter((f) => statSync(join(dir, f)).isFile()).map((f) => relative(dir, join(dir, f)).replace(/\\/g, '/')).filter((f) => f !== 'VENDORED.txt');
  assert.deepEqual(files.sort(), [...list.keys()].sort());
  for (const f of files) assert.equal(createHash('sha256').update(readFileSync(join(dir, f))).digest('hex'), list.get(f), f);
});
