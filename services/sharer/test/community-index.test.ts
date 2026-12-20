// A launch's community posts (Sprint 4): the rules web/community-rules.js
// keeps for the site and the index alike, and the index the data repo keeps
// (scripts/index-community.ts) - who may post what, what a vote weighs, and
// when a link is called verified.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, keccak256, parseAbiParameters, toFunctionSelector } from 'viem';
import { indexCommunity, loadRules, parseCommunity, publicAddress, fetchText, communityPath, listPath, LIST_SCHEMA, SCHEMA, CHECKS_PER_RUN, RECHECK_AFTER, RETRY_UNREAD, settle, nextCheckOf, verifyLink, checkLinks, recordChecks, pinnedFetch, publicLookupWith, type CommunityFile, type ListFile } from '../scripts/index-community.ts';
import type { Rpc } from '../src/chain/rpc.ts';

const R = loadRules();
const ID = R.ids((h: string) => keccak256(h as `0x${string}`));
const own = <T>(x: T): T => JSON.parse(JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));

const REGISTRY = '0x86e9a01f3959a96469051ae1a73d5c09b0bac110';
const EAS = R.EAS.toLowerCase();
const TOKEN = '0xf8bdcd06f7a5939c8b2340e27419facdf16a407e';
const OTHER = '0x1111111111111111111111111111111111111111';
const CREATOR = '0xc0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0';
const STRANGER = '0x5555555555555555555555555555555555555555';
const HOLDER_A = '0xaaaa00000000000000000000000000000000aaaa';
const HOLDER_B = '0xbbbb00000000000000000000000000000000bbbb';
const NOBODY = '0xdddd00000000000000000000000000000000dddd';
const w = (x: bigint | string): string => (typeof x === 'bigint' ? x.toString(16) : x.toLowerCase().replace(/^0x/, '')).padStart(64, '0');
const hex = (n: number | bigint): string => '0x' + BigInt(n).toString(16);
const ZERO32 = '0x' + '0'.repeat(64);
const GET_ATT = toFunctionSelector('getAttestation(bytes32)');
const BAL = toFunctionSelector('balanceOf(address)');

const DATA = {
  update: (t: string) => encodeAbiParameters(parseAbiParameters('string'), [t]),
  profile: (f: string, v: string, p = '') => encodeAbiParameters(parseAbiParameters('string,string,string'), [f, v, p]),
  proposal: (q: string, c: string[], ends: number) => encodeAbiParameters(parseAbiParameters('string,string[],uint64'), [q, c, BigInt(ends)]),
  vote: (c: number) => encodeAbiParameters(parseAbiParameters('uint8'), [c]),
};
interface Att { uid: string; kind: 'update' | 'profile' | 'proposal' | 'vote'; attester: string; recipient: string; block: number; index: number; time: number; ref?: string; data: string; revocable?: boolean; liar?: string }
let n = 0;
function att(kind: Att['kind'], attester: string, block: number, data: string, o: Partial<Att> = {}): Att {
  const uid = '0x' + w(BigInt(++n) * 7919n + 0xabcdefn);
  return { uid, kind, attester, recipient: TOKEN, block, index: 0, time: block * 10, data, ...o };
}
const encodeAtt = (a: Att): string => encodeAbiParameters(
  parseAbiParameters('(bytes32,bytes32,uint64,uint64,uint64,bytes32,address,address,bool,bytes)'),
  [[a.uid as `0x${string}`, ID[a.kind], BigInt(a.time), 0n, 0n, (a.ref ?? ZERO32) as `0x${string}`, a.recipient as `0x${string}`, (a.liar ?? a.attester) as `0x${string}`, !!a.revocable, a.data as `0x${string}`]],
);

/** A chain with two launches (TOKEN by CREATOR, OTHER by STRANGER), the
 *  attestations given, and balances by block. */
function chain(o: { safe: number; atts: Att[]; balances?: (who: string, block: number) => bigint; creator?: string; failBalance?: boolean }) {
  const launches = [{ token: TOKEN, creator: o.creator ?? CREATOR }, { token: OTHER, creator: STRANGER }];
  const calls: { method: string; params: any[] }[] = [];
  const rpc: Rpc = {
    label: 'a',
    async request({ method, params = [] }) {
      calls.push({ method, params: params as any[] });
      const p = params as any[];
      if (method === 'eth_getBlockByNumber') {
        const b = p[0] === 'safe' ? o.safe : Number(BigInt(p[0]));
        return b > o.safe ? null : { number: hex(b), timestamp: hex(b * 10) };
      }
      if (method === 'eth_call') {
        const { to, data } = p[0];
        if (to === REGISTRY && data.startsWith('0x27cca59f')) return '0x' + w(BigInt(launches.length));
        if (to === REGISTRY && data.startsWith('0x7f5780c4')) return '0x' + w(launches[Number(BigInt('0x' + data.slice(10)))].token);
        if (to === REGISTRY) {
          const l = launches.find((x) => data.endsWith(w(x.token)))!;
          return '0x' + [w('0x01'), w('0x02'), w(l.creator), ...Array(8).fill(w(0n)), w(1000n)].join('');
        }
        if (to.toLowerCase() === EAS && data.startsWith(GET_ATT)) {
          const a = o.atts.find((x) => x.uid === '0x' + data.slice(10));
          return a ? encodeAtt(a) : '0x';
        }
        if (data.startsWith(BAL)) {
          if (o.failBalance) throw new Error('no archive');
          return '0x' + w((o.balances ?? (() => 0n))('0x' + data.slice(34), Number(BigInt(p[1]))));
        }
        throw new Error('unexpected call ' + to + ' ' + data.slice(0, 10));
      }
      if (method === 'eth_getLogs') {
        const f = p[0];
        const from = Number(BigInt(f.fromBlock)), to = Number(BigInt(f.toBlock));
        return o.atts.filter((a) => a.block >= from && a.block <= to && (f.topics[1] == null || f.topics[1] === '0x' + w(a.recipient)))
          .map((a) => ({ address: EAS, topics: [ID.attested, '0x' + w(a.recipient), '0x' + w(a.attester), ID[a.kind]], data: a.uid, blockNumber: hex(a.block), blockHash: '0x' + w(BigInt(a.block)), logIndex: hex(a.index), transactionHash: '0x' + w(BigInt(a.block * 100 + a.index)) }));
      }
      throw new Error('unexpected method ' + method);
    },
  };
  return { rpc, calls };
}
function store() {
  const files = new Map<string, Uint8Array>();
  return {
    files,
    read: async (p: string) => files.get(p) ?? null,
    write: async (p: string, b: Uint8Array) => void files.set(p, b),
    json: <T>(p: string) => JSON.parse(Buffer.from(files.get(p)!).toString('utf8')) as T,
  };
}
/** The web as the checks see it: each URL's answer, each host's addresses. */
function web(pages: Record<string, { status?: number; body?: string; location?: string }>, hosts: Record<string, string[]> = {}) {
  const asked: string[] = [];
  return {
    asked,
    fetch: (async (url: string) => {
      asked.push(url);
      const p = pages[url];
      if (!p) return new Response('', { status: 404 });
      return new Response(p.body ?? '', { status: p.status ?? 200, headers: p.location ? { location: p.location } : {} });
    }) as unknown as typeof fetch,
    lookup: async (host: string) => hosts[host] ?? ['93.184.216.34'],
  };
}

// ------------------------------------------------------------------ the rules
test('the schemas are EAS uids of their strings, with no resolver and not revocable', () => {
  // keccak256(abi.encodePacked(schema, address(0), false))
  const u = (s: string) => keccak256(('0x' + Buffer.from(s).toString('hex') + '00'.repeat(20) + '00') as `0x${string}`);
  assert.equal(ID.update, u('string curbUpdate'));
  assert.equal(ID.vote, u('uint8 curbChoice'));
  assert.equal(ID.attested, keccak256(('0x' + Buffer.from('Attested(address,address,bytes32,bytes32)').toString('hex')) as `0x${string}`));
  assert.equal(new Set([ID.update, ID.profile, ID.proposal, ID.vote]).size, 4);
});

test('a link is kept in one spelling, and a proof must be by the account linked', () => {
  const N = (f: string, v: string, p = '') => own(R.normalize(f, v, p));
  assert.deepEqual(N('x', '@CurbFun'), { value: 'https://x.com/CurbFun', proof: '' });
  assert.deepEqual(N('x', 'https://twitter.com/CurbFun/'), { value: 'https://x.com/CurbFun', proof: '' });
  assert.deepEqual(N('x', 'x.com/CurbFun', 'https://twitter.com/curbfun/status/123?s=20'), { value: 'https://x.com/CurbFun', proof: 'https://x.com/curbfun/status/123' });
  assert.equal(N('x', 'x.com/CurbFun', 'https://x.com/someoneelse/status/123'), null, 'a post by another account');
  assert.deepEqual(N('telegram', 't.me/curb_chat'), { value: 'https://t.me/curb_chat', proof: '' });
  assert.deepEqual(N('telegram', '@curb_chat', 'https://t.me/curb_chat/42'), { value: 'https://t.me/curb_chat', proof: 'https://t.me/curb_chat/42' });
  assert.equal(N('telegram', 't.me/abc'), null, 'too short a name');
  assert.deepEqual(N('website', 'curbfun.xyz/about'), { value: 'https://curbfun.xyz/about', proof: '' });
  assert.deepEqual(N('website', 'https://CurbFun.xyz/'), { value: 'https://curbfun.xyz', proof: '' });
  for (const bad of ['http://curbfun.xyz', 'https://127.0.0.1', 'https://localhost', 'https://a@curbfun.xyz', 'https://curbfun.xyz:8443', 'javascript:alert(1)', 'https://intranet']) assert.equal(N('website', bad), null, bad);
  assert.deepEqual(N('note', '  Fair launch, no team tokens.  '), { value: 'Fair launch, no team tokens.', proof: '' });
  assert.equal(N('note', 'abc‮dcb'), null, 'a direction override');
  assert.equal(N('note', 'x'.repeat(281)), null);
  assert.deepEqual(N('website', ''), { value: '', proof: '' }, 'an empty value takes the field down');
});

test('only the creator posts updates, links and polls; a vote counts its last choice, weighed at the snapshot', () => {
  const base = { recipient: TOKEN, revocable: false, revocationTime: 0, expirationTime: 0, refUID: ZERO32, time: 1000 };
  const ctx = { token: TOKEN, creator: CREATOR, proposals: new Map() };
  assert.equal(R.check('update', { ...base, attester: CREATOR }, ['gm'], ctx).ok, true);
  assert.equal(R.check('update', { ...base, attester: STRANGER }, ['gm'], ctx).why, 'not the creator');
  assert.equal(R.check('update', { ...base, attester: CREATOR, recipient: OTHER }, ['gm'], ctx).why, 'made out to another token');
  assert.equal(R.check('update', { ...base, attester: CREATOR, revocable: true }, ['gm'], ctx).why, 'revocable');
  assert.equal(R.check('update', { ...base, attester: CREATOR }, ['   '], ctx).why, 'text');
  const poll = (c: string[], ends: number) => R.check('proposal', { ...base, attester: CREATOR }, ['Burn the rest?', c, ends], ctx);
  assert.deepEqual(own(poll(['Yes', 'No'], 1000 + 86400)), { ok: true, item: { question: 'Burn the rest?', choices: ['Yes', 'No'], ends: 87400 } });
  assert.equal(poll(['Yes'], 87400).why, 'choices');
  assert.equal(poll(['Yes', 'yes'], 87400).why, 'choices repeat');
  assert.equal(poll(['Yes', 'No'], 1000 + 60).why, 'ends', 'under an hour');
  assert.equal(poll(['Yes', 'No'], 1000 + 31 * 86400).why, 'ends', 'over thirty days');
  const P = { uid: '0x' + w(9n), choices: ['Yes', 'No'], ends: 5000, block: 100 };
  ctx.proposals.set(P.uid, P);
  const v = (who: string, c: number, t: number) => R.check('vote', { ...base, attester: who, refUID: P.uid, time: t }, [c], ctx);
  assert.equal(v(HOLDER_A, 1, 4000).ok, true);
  assert.equal(v(HOLDER_A, 2, 4000).why, 'no such choice');
  assert.equal(v(HOLDER_A, 0, 5001).why, 'after the poll ended');
  assert.equal(R.check('vote', { ...base, attester: HOLDER_A, refUID: '0x' + w(8n) }, [0], ctx).why, 'no such poll');
  const ballots = R.ballotsOf([
    { voter: HOLDER_A, choice: 0, block: 101, index: 0 },
    { voter: HOLDER_B, choice: 1, block: 102, index: 0 },
    { voter: HOLDER_B, choice: 0, block: 103, index: 0 },
    { voter: NOBODY, choice: 1, block: 104, index: 0 },
  ]);
  const t = R.tally(P, ballots, (who: string) => ({ [HOLDER_A]: 300n, [HOLDER_B]: 100n } as Record<string, bigint>)[who] ?? 0n);
  assert.deepEqual(own(t), { weights: ['400', '0'], voters: 2, total: '400' });
  assert.equal(R.snapshotOf(P), 99);
});

test('posts decode strictly: bytes that are not UTF-8, or a length past the end, are no post', () => {
  assert.deepEqual(own(R.decodeData('proposal', DATA.proposal('Q?', ['A', 'B', 'C'], 99))), ['Q?', ['A', 'B', 'C'], 99]);
  assert.deepEqual(own(R.decodeData('profile', DATA.profile('x', '@a', ''))), ['x', '@a', '']);
  const notUtf8 = '0x' + w(32n) + w(2n) + 'c328'.padEnd(64, '0');
  assert.throws(() => R.decodeData('update', notUtf8));
  const short = '0x' + w(32n) + w(64n) + 'aa'.padEnd(64, '0');
  assert.throws(() => R.decodeData('update', short));
});

// ------------------------------------------------------------------ the index
function scenario() {
  n = 0;
  const update = att('update', CREATOR, 100, DATA.update('Liquidity is locked forever.'));
  const forged = att('update', STRANGER, 101, DATA.update('Send me your tokens'));
  const liar = att('update', CREATOR, 101, DATA.update('a log that names the creator, a record that does not'), { index: 1, liar: STRANGER });
  const elsewhere = att('update', CREATOR, 102, DATA.update('not a launch'), { recipient: '0x9999999999999999999999999999999999999999' });
  const x = att('profile', CREATOR, 103, DATA.profile('x', '@curbfun', 'https://x.com/curbfun/status/77'));
  const tg = att('profile', CREATOR, 103, DATA.profile('telegram', 't.me/curb_chat'), { index: 1 });
  const site = att('profile', CREATOR, 103, DATA.profile('website', 'curbfun.xyz'), { index: 2 });
  const inner = att('profile', CREATOR, 103, DATA.profile('website', 'evil.example'), { index: 3 });
  const poll = att('proposal', CREATOR, 110, DATA.proposal('Burn the rest?', ['Yes', 'No'], 110 * 10 + 86400));
  const va = att('vote', HOLDER_A, 111, DATA.vote(0), { ref: poll.uid });
  const vb1 = att('vote', HOLDER_B, 112, DATA.vote(1), { ref: poll.uid });
  const vb2 = att('vote', HOLDER_B, 113, DATA.vote(0), { ref: poll.uid });
  const vn = att('vote', NOBODY, 114, DATA.vote(1), { ref: poll.uid });
  const late = att('vote', HOLDER_A, 200, DATA.vote(1), { ref: poll.uid, time: 110 * 10 + 86401 });
  return { update, forged, liar, elsewhere, x, tg, site, inner, poll, va, vb1, vb2, vn, late };
}
const BALANCES = (who: string, block: number): bigint => {
  assert.equal(block, 109, 'balances are read at the block before the poll');
  return ({ [HOLDER_A]: 300n, [HOLDER_B]: 100n } as Record<string, bigint>)[who] ?? 0n;
};
const TOKEN_WEB = web({
  ['https://publish.twitter.com/oembed?omit_script=true&dnt=true&url=' + encodeURIComponent('https://x.com/curbfun/status/77')]:
    { body: JSON.stringify({ author_url: 'https://twitter.com/CurbFun', html: '<blockquote>CA: ' + TOKEN.toUpperCase().replace('0X', '0x') + '</blockquote>' }) },
  'https://t.me/curb_chat': { body: '<meta property="og:description" content="The Curb chat. Nothing about a token.">' },
  'https://curbfun.xyz/': { status: 301, location: 'https://www.curbfun.xyz/' },
  'https://www.curbfun.xyz/': { body: '<p>Our token: ' + TOKEN + '</p>' },
  'https://evil.example/': { body: TOKEN },
}, { 'evil.example': ['10.0.0.5'] });

test('the index keeps what the rules accept, weighs each vote at the snapshot, and checks the other side of each link', async () => {
  const s = scenario();
  const atts = [s.update, s.forged, s.liar, s.elsewhere, s.x, s.tg, s.site, s.poll, s.va, s.vb1, s.vb2, s.vn, s.late];
  const c = chain({ safe: 300, atts, balances: BALANCES });
  const st = store();
  const r = await indexCommunity({ rpc: c.rpc, chainId: 8453, registry: REGISTRY, read: st.read, write: st.write, log: () => {}, now: () => 5000, ...TOKEN_WEB });
  assert.equal(r.failed, 0);
  const f = st.json<CommunityFile>(communityPath(8453, TOKEN));
  assert.equal(f.schema, SCHEMA);
  assert.deepEqual(f.posts.map((p) => p.text), ['Liquidity is locked forever.'], 'the stranger, the record that lies and the other recipient are not kept');
  assert.deepEqual(f.links.map((l) => [l.field, l.value, l.proof]), [['x', 'https://x.com/curbfun', 'https://x.com/curbfun/status/77'], ['telegram', 'https://t.me/curb_chat', ''], ['website', 'https://curbfun.xyz', '']]);
  const p = f.proposals[0];
  assert.equal(p.snapshot, 109);
  assert.deepEqual(p.votes.map((v) => [v.voter, v.choice, v.weight]), [[HOLDER_A, 0, '300'], [HOLDER_B, 1, '100'], [HOLDER_B, 0, '100'], [NOBODY, 1, '0']], 'the late vote is not kept');
  assert.deepEqual(p.tally, ['400', '0']);
  assert.equal(p.voters, 2, 'a voter with no balance is not counted');
  // THE CHECKS: the X post by the account, naming the token in any case; the
  // channel that does not name it; the site, after its redirect.
  const byUid = (u: string) => f.checks[u];
  assert.deepEqual([byUid(s.x.uid).ok, byUid(s.tg.uid).ok, byUid(s.site.uid).ok], [true, false, true]);
  assert.equal(byUid(s.site.uid).how, 'page');
  const list = st.json<ListFile>(listPath(8453));
  assert.equal(list.schema, LIST_SCHEMA);
  assert.equal(list.to, 300);
  assert.deepEqual(list.launches[TOKEN], { updates: 1, last: 1000, proposals: 1, ends: 1100 + 86400, links: ['telegram', 'website', 'x'], verified: ['website', 'x'], nextCheck: 5000 + RECHECK_AFTER, fileTo: 300 })
  // THE FILE SAYS THE BLOCK IT IS COMPLETE TO, AND THE LIST'S ENTRY NAMES IT
  // (Codex, final review 04): a cached copy older than the list's is told apart.
  assert.equal(f.to, 300);;
  assert.equal(list.launches[OTHER], undefined, 'a launch with no post is not listed');

  // NOTHING NEW, NOTHING DUE: nothing written.
  const before = new Map(st.files);
  const again = await indexCommunity({ rpc: chain({ safe: 310, atts, balances: BALANCES }).rpc, chainId: 8453, registry: REGISTRY, read: st.read, write: async (p, b) => { st.files.set(p, b); assert.fail('wrote ' + p); }, log: () => {}, now: () => 5100, ...TOKEN_WEB });
  assert.equal(again.written, 0);
  assert.deepEqual([...st.files.keys()], [...before.keys()]);

  // THE WEBSITE NOW POINTS AT A PRIVATE ADDRESS: it is never asked, and not verified.
  const later = [...atts, { ...s.inner, block: 320 }];
  const w2 = web({}, { 'evil.example': ['10.0.0.5'] });
  await indexCommunity({ rpc: chain({ safe: 330, atts: later, balances: BALANCES }).rpc, chainId: 8453, registry: REGISTRY, read: st.read, write: st.write, log: () => {}, now: () => 6000, ...w2 });
  const f2 = st.json<CommunityFile>(communityPath(8453, TOKEN));
  assert.equal(f2.checks[s.inner.uid].ok, false);
  assert.equal(f2.checks[s.site.uid], undefined, 'a link no longer in force keeps no check');
  assert.deepEqual(w2.asked, [], 'nothing on the private network was asked');
  assert.deepEqual(st.json<ListFile>(listPath(8453)).launches[TOKEN].verified, ['x']);
});

test('a run that cannot weigh a vote keeps its cursor, and the next adds nothing twice', async () => {
  const s = scenario();
  const atts = [s.update, s.poll, s.va];
  const st = store();
  const failing = await indexCommunity({ rpc: chain({ safe: 300, atts, failBalance: true }).rpc, chainId: 8453, registry: REGISTRY, read: st.read, write: st.write, log: () => {}, now: () => 0, ...web({}) });
  assert.equal(failing.failed, 1);
  assert.equal(st.files.has(communityPath(8453, TOKEN)), false, 'a launch not wholly read is not written - it would claim the run\'s block');
  const cursor = st.json<ListFile>(listPath(8453)).to;
  assert.ok(cursor < 100, 'the cursor stays before the window');
  await indexCommunity({ rpc: chain({ safe: 300, atts, balances: BALANCES }).rpc, chainId: 8453, registry: REGISTRY, read: st.read, write: st.write, log: () => {}, now: () => 0, ...web({}) });
  const f = st.json<CommunityFile>(communityPath(8453, TOKEN));
  assert.equal(f.posts.length, 1);
  assert.deepEqual(f.proposals[0].votes.map((v) => v.weight), ['300']);
  assert.equal(st.json<ListFile>(listPath(8453)).to, 300);
});

test('another creator now: what the last one posted is no longer shown', async () => {
  const s = scenario();
  const st = store();
  const atts = [s.update, s.poll];
  await indexCommunity({ rpc: chain({ safe: 300, atts }).rpc, chainId: 8453, registry: REGISTRY, read: st.read, write: st.write, log: () => {}, now: () => 0, ...web({}) });
  const next = att('update', HOLDER_A, 310, DATA.update('The new creator speaks.'));
  await indexCommunity({ rpc: chain({ safe: 320, atts: [...atts, next], creator: HOLDER_A }).rpc, chainId: 8453, registry: REGISTRY, read: st.read, write: st.write, log: () => {}, now: () => 0, ...web({}) });
  const f = st.json<CommunityFile>(communityPath(8453, TOKEN));
  assert.equal(f.creator, HOLDER_A);
  assert.deepEqual(f.posts.map((p) => p.text), ['The new creator speaks.']);
  assert.deepEqual(f.proposals, []);
});

test('a file that is not this launch\'s is not read back, and a public host is one that resolves to no private address', async () => {
  const good: CommunityFile = { schema: SCHEMA, chainId: 8453, token: TOKEN, creator: CREATOR, posts: [], links: [], checks: {}, proposals: [] };
  const b = (o: object) => new Uint8Array(Buffer.from(JSON.stringify({ ...good, ...o })));
  assert.ok(parseCommunity(b({}), 8453, TOKEN));
  assert.equal(parseCommunity(b({ token: OTHER }), 8453, TOKEN), null);
  assert.equal(parseCommunity(b({ posts: [{ uid: 'x' }] }), 8453, TOKEN), null);
  for (const ip of ['10.1.2.3', '127.0.0.1', '169.254.169.254', '172.20.0.1', '192.168.1.1', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '0.0.0.0']) assert.equal(publicAddress(ip), false, ip);
  for (const ip of ['93.184.216.34', '2606:4700::1111']) assert.equal(publicAddress(ip), true, ip);
  const w1 = web({ 'https://a.example/': { status: 302, location: 'http://a.example/' } });
  assert.equal(await fetchText(w1, 'https://a.example/'), null, 'a redirect to plain http is not followed');
  const w2 = web({ 'https://a.example/': { status: 302, location: 'https://b.example/' }, 'https://b.example/': { body: 'x' } }, { 'b.example': ['192.168.0.1'] });
  assert.equal(await fetchText(w2, 'https://a.example/'), null, 'nor one to a private address');
  assert.deepEqual(w2.asked, ['https://a.example/']);
  const big = web({ 'https://a.example/': { body: 'x'.repeat(2_000_001) } });
  assert.equal(await fetchText(big, 'https://a.example/'), null, 'a page over the limit');
  assert.equal(CHECKS_PER_RUN, 25);
});

// ------------------------------------------------- what a check found (risk C)
// THREE THINGS, NOT TWO (Codex, final review, risk C): the other side read and
// naming the token, read and not naming it, or not read. A try that could not
// read it is no evidence: an earlier result stands, and it is tried again
// within the hour - not taken as a week's "does not name it".
test('a check that could not read the other side changes no earlier result and is tried again within the hour', async () => {
  const found = settle(undefined, { ok: true, state: 'found', how: 'post' }, 1000);
  assert.deepEqual(found, { ok: true, at: 1000, how: 'post', state: 'found' });
  assert.equal(nextCheckOf(found), 1000 + RECHECK_AFTER);
  const after = settle(found, { ok: false, state: 'unread', how: 'the post could not be read' }, 2000);
  assert.deepEqual([after.ok, after.state, after.at, after.tried], [true, 'found', 1000, 2000], 'the earlier result stands');
  assert.equal(nextCheckOf(after), 2000 + RETRY_UNREAD);
  const first = settle(undefined, { ok: false, state: 'unread', how: 'the page could not be read' }, 3000);
  assert.deepEqual([first.ok, first.state], [false, 'unread']);
  assert.equal(nextCheckOf(first), 3000 + RETRY_UNREAD, 'not a week later');
  const site = { field: 'website', value: 'https://a.example/', proof: '' };
  assert.equal((await verifyLink(web({}), site, TOKEN)).state, 'unread', 'a page that did not answer');
  assert.equal((await verifyLink(web({ 'https://a.example/': { body: 'nothing about it' } }), site, TOKEN)).state, 'absent');
  assert.equal((await verifyLink(web({ 'https://a.example/': { body: 'CA ' + TOKEN } }), site, TOKEN)).state, 'found');
  const tg = { field: 'telegram', value: 'https://t.me/curb_chat', proof: '' };
  assert.equal((await verifyLink(web({}), tg, TOKEN)).state, 'unread');
  assert.equal((await verifyLink(web({ 'https://t.me/curb_chat': { body: '<meta property="og:description" content="Chat.">' } }), tg, TOKEN)).state, 'absent');
});

// -------------------------------------------- reading strangers' sites (risk B)
// THE CONNECTION ITSELF GOES ONLY TO A PUBLIC ADDRESS (Codex, final review,
// risk B): a host that resolves to a public address for the check before, and
// to a private one when the connection is made, is refused - no socket opens.
test('a host that answers a private address when the connection is made is refused, whatever the check before said', async () => {
  const asked: string[] = [];
  const f = pinnedFetch(publicLookupWith((host, _o, cb) => { asked.push(host); cb(null, [{ address: '10.0.0.5', family: 4 }]); }));
  await assert.rejects(f('https://evil.example/'), /not a public address/);
  assert.equal(await fetchText({ fetch: f, lookup: async () => ['93.184.216.34'] }, 'https://evil.example/'), null, 'rebound between the check and the connection');
  assert.deepEqual(asked, ['evil.example', 'evil.example']);
  await assert.rejects(f('http://plain.example/'), /https only/);
});

// THE STEP WITH THE ENDPOINT AND THE DATA REPO'S TOKEN READS NO OTHER SITE:
// the links due go out to the step that does, which holds no secret, and its
// results come back to be recorded - each file keeping its `to`.
test('the links are checked outside the step that holds the secrets, and recorded after', async () => {
  const s = scenario();
  const atts = [s.update, s.x, s.tg, s.site, s.poll, s.va];
  const st = store();
  const r = await indexCommunity({ rpc: chain({ safe: 300, atts, balances: BALANCES }).rpc, chainId: 8453, registry: REGISTRY, read: st.read, write: st.write, log: () => {}, now: () => 5000,
    checkLinks: false, fetch: (async () => { throw new Error('no other site is read in this step'); }) as unknown as typeof fetch, lookup: async () => { throw new Error('nor looked up'); } });
  assert.equal(r.failed, 0);
  assert.equal(r.checked, 0);
  assert.deepEqual(r.due.map((x) => x.field).sort(), ['telegram', 'website', 'x']);
  const before = st.json<CommunityFile>(communityPath(8453, TOKEN));
  assert.deepEqual(before.checks, {}, 'nothing checked yet');
  const results = await checkLinks(TOKEN_WEB, JSON.parse(JSON.stringify(r.due)));
  const w = await recordChecks({ chainId: 8453, read: st.read, write: st.write, log: () => {}, now: () => 5000 }, r.due, results);
  assert.equal(w.written, 1);
  const f = st.json<CommunityFile>(communityPath(8453, TOKEN));
  assert.deepEqual([f.checks[s.x.uid].state, f.checks[s.tg.uid].state, f.checks[s.site.uid].state], ['found', 'absent', 'found']);
  assert.equal(f.to, before.to, 'the file keeps its block');
  const list = st.json<ListFile>(listPath(8453));
  assert.deepEqual(list.launches[TOKEN].verified, ['website', 'x']);
  assert.equal(list.launches[TOKEN].fileTo, f.to, 'and the list still names it');
  // A RESULT FOR A LINK NO LONGER IN FORCE, OR NOT ONE OF THE THREE STATES: not recorded.
  const odd = await recordChecks({ chainId: 8453, read: st.read, write: st.write, log: () => {}, now: () => 6000 }, r.due,
    { [s.x.uid]: { ok: true, state: 'maybe' as never, how: 'x' }, ['0x' + 'ab'.repeat(32)]: { ok: true, state: 'found', how: 'x' } });
  assert.equal(odd.written, 0);
});
