// Curb's SDK (web/curb-sdk.js) and the embeds built on it (web/embed/), run
// on their own - the files as the site serves them. What is held:
//   - the SDK asks an endpoint for eth_chainId, eth_blockNumber and eth_call
//     and nothing else, refuses an endpoint for another chain, and reads the
//     lens's records field by field;
//   - it has no code that signs or sends, and neither have the embeds;
//   - its launch links are prefill.js's, answer for answer;
//   - the docs publish the file's sha256, and it is the file's.
// The embeds in a browser, framed by another site, are web/e2e/embed.spec.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { ROOT } from './helpers.ts';

const WEB = join(ROOT, '..', '..', 'web');
const SRC = readFileSync(join(WEB, 'curb-sdk.js'), 'utf8');
function load(): any {
  const box: any = { window: {}, URLSearchParams, TextDecoder, BigInt };
  vm.runInNewContext(SRC, box, { filename: 'curb-sdk.js' });
  return box.window.CurbSDK;
}
const SDK = load();
const PREFILL = (() => {
  const box: any = { window: {}, URLSearchParams };
  vm.runInNewContext(readFileSync(join(WEB, 'prefill.js'), 'utf8'), box, { filename: 'prefill.js' });
  return box.window.CurbPrefill;
})();

/** Code that signs, sends or reaches a wallet, by the names it would use. */
const WALLET_CODE = /eth_send|eth_sign|personal_sign|signTypedData|sendRawTransaction|wallet_|\bethereum\b|requestAccounts|walletconnect(?!ProjectId)/i;

/** A file's code, its comments taken out: what it does, not what it says. */
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const word = (n: bigint | number) => BigInt(n).toString(16).padStart(64, '0');
const aw = (a: string) => a.slice(2).toLowerCase().padStart(64, '0');
const strAnswer = (s: string) => { const h = Buffer.from(s).toString('hex'); return '0x' + word(32) + word(h.length / 2) + h.padEnd(Math.ceil(h.length / 64) * 64 || 64, '0'); };
const A = (n: number) => '0x' + n.toString(16).padStart(40, '0');
const LENS = A(0x1e45), REG = A(0x4e6), TOKEN = A(0x70c), CURVE = A(0xc0e), WETH = '0x4200000000000000000000000000000000000006', ME = A(0xbe1);
/** A launch's record, its sixteen words as the lens returns them. */
function record(status: number, raised: bigint, threshold: bigint): string {
  return [status, BigInt(CURVE), BigInt(WETH), BigInt(ME), 10n ** 18n, 8n * 10n ** 26n, raised, threshold, 10n ** 27n,
    BigInt(WETH), BigInt(TOKEN), 10000, (1n << 24n) - 60n, BigInt(A(0x400c)), 1_760_000_000, 0].map((x) => word(x as any)).join('');
}
/** A stand-in endpoint for chain `chain`, recording every method asked. */
function endpoint(chain = 8453) {
  const asked: string[] = [];
  const fetch = async (_url: string, init: any) => {
    const req = JSON.parse(init.body);
    asked.push(req.method);
    let result: string;
    if (req.method === 'eth_chainId') result = '0x' + chain.toString(16);
    else if (req.method === 'eth_blockNumber') result = '0x10';
    else {
      const { to, data } = req.params[0];
      const sel = data.slice(0, 10);
      if (to === REG && sel === '0x27cca59f') result = '0x' + word(3);
      else if (to === LENS && sel === '0xb55ab098') {
        const start = Number(BigInt('0x' + data.slice(10, 74))), count = Number(BigInt('0x' + data.slice(74, 138)));
        const toks = Array.from({ length: count }, (_, i) => A(0x900 + start + i));
        const tokensAt = 64, viewsAt = 64 + 32 * (1 + count);
        result = '0x' + word(tokensAt) + word(viewsAt) + word(count) + toks.map(aw).join('') + word(count) +
          toks.map((_, i) => record(1, BigInt(start + i) * 10n ** 18n, 4n * 10n ** 18n)).join('');
      } else if (to === LENS && sel === '0x3cb24365') result = '0x' + (data.slice(34) === TOKEN.slice(2) ? record(1, 3n * 10n ** 18n, 4n * 10n ** 18n) : word(0).repeat(16));
      else if (sel === '0x06fdde03') result = strAnswer(to === WETH ? 'Wrapped Ether' : 'Moon <b>Cat</b>');
      else if (sel === '0x95d89b41') result = strAnswer(to === WETH ? 'WETH' : 'MCAT');
      else if (sel === '0x313ce567') result = '0x' + word(18);
      else if (sel === '0x3c130d90') result = strAnswer('ipfs://bafy');
      else if (sel === '0x70a08231') result = '0x' + word(42n * 10n ** 18n);
      else throw new Error('unexpected read ' + to + ' ' + sel);
    }
    return { ok: true, json: async () => ({ jsonrpc: '2.0', id: req.id, result }) };
  };
  return { fetch, asked };
}

test('the SDK reads launches through three read methods and no other, field by field', async () => {
  const e = endpoint();
  const curb = SDK.connect({ rpc: 'https://rpc.example', fetch: e.fetch, lens: LENS, registry: REG });
  const page = await curb.launches({ start: 1, count: 10 });
  assert.equal(page.total, 3);
  assert.deepEqual([...page.launches.map((l: any) => l.token)], [A(0x901), A(0x902)], 'clamped to the launches there are');
  assert.equal(page.launches[1].raised, 2n * 10n ** 18n);
  assert.equal(page.launches[1].progressBps, 5000);
  const l = await curb.launch(TOKEN);
  assert.equal(l.statusName, 'selling');
  assert.equal(l.curve, CURVE.toLowerCase());
  assert.equal(l.quoteToken, WETH);
  assert.equal(l.creator, ME.toLowerCase());
  assert.equal(l.pool.tickSpacing, -60, 'int24, signed');
  assert.equal(l.pool.fee, 10000);
  assert.equal(l.launchedAt, 1_760_000_000);
  assert.equal(l.progressBps, 7500);
  assert.equal(l.name, 'Moon <b>Cat</b>', 'the creator\'s text, as text');
  assert.equal(l.symbol, 'MCAT');
  assert.equal(l.url, 'https://curbfun.xyz/token/' + TOKEN.toLowerCase());
  assert.equal(await curb.launch(A(0xdead)), null, 'no launch there');
  assert.deepEqual({ ...(await curb.tokenInfo(WETH)) }, { token: WETH, name: 'Wrapped Ether', symbol: 'WETH', decimals: 18 });
  assert.equal(await curb.balanceOf(TOKEN, ME), 42n * 10n ** 18n);
  assert.equal(await curb.blockNumber(), 16);
  assert.deepEqual([...new Set(e.asked)].sort(), ['eth_blockNumber', 'eth_call', 'eth_chainId']);
  assert.equal(e.asked.filter((m) => m === 'eth_chainId').length, 1, 'the chain is asked once');
});

test('an endpoint for another chain is refused before anything is read; a bad address before anything is asked', async () => {
  const e = endpoint(1);
  const curb = SDK.connect({ rpc: 'https://rpc.example', fetch: e.fetch, lens: LENS, registry: REG });
  await assert.rejects(curb.launches(), /serves chain 1, not 8453/);
  assert.deepEqual(e.asked, ['eth_chainId']);
  await assert.rejects(curb.launch('0x1234'), /not an address/);
  assert.throws(() => SDK.connect({ rpc: 'wss://x' }), /http\(s\) JSON-RPC endpoint/);
  assert.deepEqual([...SDK.READS], ['eth_chainId', 'eth_blockNumber', 'eth_call']);
});

test('the SDK and the embeds have no code that signs, sends or reaches a wallet', () => {
  assert.ok(!WALLET_CODE.test(SRC), 'curb-sdk.js, comments and all: ' + (SRC.match(WALLET_CODE) || [''])[0]);
  for (const page of ['card.html', 'launch-button.html']) {
    const html = readFileSync(join(WEB, 'embed', page), 'utf8');
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
    assert.ok(scripts.every((m) => !m[2].trim()), page + ' has no inline script');
    const srcs = scripts.map((m) => /\bsrc="([^"]+)"/.exec(m[1])![1]);
    for (const s of srcs) {
      assert.match(s, /^\/(config\.js|curb-sdk\.js|embed\/[a-z-]+\.js)$/, page + ' loads ' + s);
      const body = code(readFileSync(join(WEB, s), 'utf8'));
      assert.ok(!WALLET_CODE.test(body), page + ' loads ' + s + ', which has ' + (body.match(WALLET_CODE) || [''])[0]);
    }
    assert.ok(!/<form\b|<button\b|<input\b|<iframe\b/i.test(html), page + ' has no form, button, field or frame');
    assert.ok([...html.matchAll(/<a\b[^>]*>/g)].every((m) => /target="_blank"/.test(m[0]) && /rel="noopener noreferrer"/.test(m[0])), page + "'s links open Curb in a new tab");
  }
});

test("the SDK's launch links are the site's own, answer for answer", () => {
  const F = A(0xfac);
  const o = { siteFactories: [F], hiddenFactories: [], nameMax: SDK.LIMITS.nameMax, symbolMax: SDK.LIMITS.symbolMax, taxMinBps: SDK.LIMITS.taxMinBps, taxMaxBps: SDK.LIMITS.taxMaxBps };
  const names = ['Moon Cat', 'Café Crème', 'evil.com', 'evil dot com', 'Dr. Who', 'Сurb', ' lead', 'x'.repeat(33), 'Na\'vidia (beta) #1', 'St. louis'];
  const values = [
    ...names.map((name) => ({ factory: F, name, symbol: 'MCAT', tax: '2', earn: 'you' })),
    { factory: F, name: 'Ok', symbol: 'TOOLONGSYMB', tax: '5.01', earn: 'everyone' },
    { factory: F, name: 'Ok', symbol: 'A1', tax: '1', earn: 'holders' },
    { factory: F, tax: '02' }, { factory: F, tax: '2.555' }, { factory: F, tax: '0.99' }, { factory: F, tax: '5' },
  ];
  for (const v of values) {
    const site = PREFILL.build(v, o), mine = SDK.launchLink(v);
    assert.deepEqual({ url: mine.url, left: [...mine.left] }, { url: site.url, left: [...site.left] }, JSON.stringify(v));
  }
  // NEVER A WALLET OR A DEV BUY: there is no key for them.
  const r = SDK.launchLink({ factory: F, name: 'Ok', creator: ME, devBuy: '5', recipient: ME } as any);
  assert.equal(r.url, 'https://curbfun.xyz/launchpad?factory=' + F + '&name=Ok');
  // THE EMBED SNIPPETS: escaped, and only what a launch link carries.
  const curb = SDK.connect({ rpc: 'https://rpc.example', fetch: endpoint().fetch, lens: LENS, registry: REG });
  assert.equal(curb.embedCard(TOKEN, 'A "quoted" <title>'),
    '<iframe src="https://curbfun.xyz/embed/card?token=' + TOKEN.toLowerCase() + '" title="A &quot;quoted&quot; &lt;title>" width="360" height="200" style="border:0;max-width:100%" loading="lazy"></iframe>');
  assert.match(curb.embedButton({ factory: F, name: 'Ok', creator: ME } as any), /src="https:\/\/curbfun\.xyz\/embed\/launch-button\?factory=0x0{37}fac&amp;name=Ok"/);
  // SHARING A LAUNCH: its page, and posts for X and Telegram as the site's promo links make them.
  const sh = curb.shareLinks(TOKEN, '$MCAT is live on Curb & more');
  assert.equal(sh.url, 'https://curbfun.xyz/token/' + TOKEN.toLowerCase());
  assert.equal(sh.x, 'https://x.com/intent/post?text=%24MCAT+is+live+on+Curb+%26+more&url=' + encodeURIComponent(sh.url));
  assert.equal(sh.telegram, 'https://t.me/share/url?url=' + encodeURIComponent(sh.url) + '&text=%24MCAT+is+live+on+Curb+%26+more');
});

/** keccak-256 as the site computes it (web/keccak.js), to hold the SDK's own to. */
const SITE_KECCAK = (() => {
  const box: any = { window: {} };
  vm.runInNewContext(readFileSync(join(WEB, 'keccak.js'), 'utf8'), box, { filename: 'keccak.js' });
  return box.window.CurbKeccak.keccak256 as (hex: string) => string;
})();

test("the SDK's keccak-256 is the site's, at every length a block boundary can split", () => {
  for (const n of [0, 1, 31, 32, 64, 135, 136, 137, 271, 272, 273, 500]) {
    const hex = '0x' + Buffer.from(Array.from({ length: n }, (_, i) => (i * 37 + n) & 255)).toString('hex');
    assert.equal(SDK.keccak256(hex), SITE_KECCAK(hex), n + ' bytes');
  }
  assert.equal(SITE_KECCAK('0x' + Buffer.from('getSlot0(bytes32)').toString('hex')).slice(0, 10), '0xc815641c');
});

test("a launch's price and market cap: the curve's while it sells, its pool's once graduated, none where the chain gives none", async () => {
  const G = A(0x70d), HOOKS = A(0x400c), SV = '0xa3c0c9b65bad0b08107aa264b0f3db444b867a71';
  // GRADUATED: the token is currency0, WETH currency1; the pool's sqrtPriceX96 is 2^81,
  // so a token's smallest unit is worth 2^-30 of WETH's, and with 18 decimals each.
  const gradRecord = [3, BigInt(CURVE), BigInt(WETH), BigInt(ME), 10n ** 18n, 8n * 10n ** 26n, 4n * 10n ** 18n, 4n * 10n ** 18n, 10n ** 27n,
    BigInt(G), BigInt(WETH), 10000, (1n << 256n) - 60n, BigInt(HOOKS), 1_760_000_000, 0].map((x) => word(x as any)).join('');
  const id = SITE_KECCAK('0x' + aw(G) + aw(WETH) + word(10000) + word((1n << 256n) - 60n) + aw(HOOKS));
  let sqrt = 1n << 81n;
  const base = endpoint();
  const stateAsked: string[] = [];
  const fetch = async (url: string, init: any) => {
    const req = JSON.parse(init.body);
    if (req.method === 'eth_call') {
      const { to, data } = req.params[0];
      const reply = (r: string) => ({ ok: true, json: async () => ({ jsonrpc: '2.0', id: req.id, result: r }) });
      if (to === LENS && data.slice(0, 10) === '0x3cb24365' && data.slice(34) === G.slice(2)) return reply('0x' + gradRecord);
      if (to === SV) {
        stateAsked.push(data);
        assert.equal(data, '0xc815641c' + id.slice(2), 'getSlot0 of the pool key\'s id');
        return reply('0x' + word(sqrt) + word(0) + word(0) + word(0));
      }
    }
    return base.fetch(url, init);
  };
  const curb = SDK.connect({ rpc: 'https://rpc.example', fetch, lens: LENS, registry: REG });
  assert.equal(SDK.poolIdOf({ currency0: G, currency1: WETH, fee: 10000, tickSpacing: -60, hooks: HOOKS }), id);

  // ON ITS CURVE: quoteReserve 1 WETH, tokenReserve 8e8 tokens, supply 1e9.
  const c = await curb.market(TOKEN);
  assert.equal(c.source, 'curve');
  assert.equal(c.quote.symbol, 'WETH');
  assert.equal(c.price, 1 / 8e8);
  assert.equal(c.marketCap, 1.25);
  // GRADUATED: the pool's price, never the curve's last one.
  const g = await curb.market(G);
  assert.equal(g.source, 'pool');
  assert.equal(g.price, 2 ** -30);
  assert.equal(g.marketCap, 2 ** -30 * 1e9);
  assert.equal(stateAsked.length, 1);
  // A POOL WITH NO PRICE: none, said so - not the curve's.
  sqrt = 0n;
  const none = await curb.market(G);
  assert.deepEqual([none.price, none.marketCap, none.source], [null, null, 'unpriced']);
  // NO SUCH LAUNCH.
  assert.equal(await curb.market(A(0x999)), null);
});

test('the docs publish the SDK file\'s sha256, and it is the file\'s', () => {
  const docs = readFileSync(join(WEB, 'docs.md'), 'utf8');
  const hash = 'sha256-' + createHash('sha256').update(readFileSync(join(WEB, 'curb-sdk.js'))).digest('base64');
  assert.ok(docs.includes('integrity="' + hash + '"'), 'docs.md does not publish ' + hash + ' (update the SDK section when the file changes)');
  assert.ok(docs.includes('SDK version ' + SDK.VERSION), 'docs.md names the version');
});
