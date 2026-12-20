// A launch's community as the page reads it (web/community.js load and send),
// run on its own - the files as the site serves them - in a sandbox with a
// chain whose answers are given here. Held here (Codex, final review):
//   03  a post that could not be read is not a post that is not there: a poll
//       with a vote, its own record or its receipt unread is a partial count,
//       never a result; a vote for a poll not read is not "refused"; read
//       again, all of it counts;
//   04  the index's file for a launch is used only as the list describes it:
//       missing, or older than the list's entry, the chain is read from where
//       the file stops (or from the launch) - a launch with no entry stays a
//       plain empty one;
//   05  which of a voter's votes, or of a field's links, came last is the
//       chain's order (each one's receipt), never the index's; where it cannot
//       be read, there is no result for that poll or field;
//   07  a post whose receipt is never seen is "sent, not confirmed", with its
//       transaction - never "failed on chain".
// The page around it is covered by web/e2e/community.spec.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { ROOT } from './helpers.ts';

const WEB = join(ROOT, '..', '..', 'web');
const src = (f: string) => readFileSync(join(WEB, f), 'utf8').replace(/^﻿/, '');

/** The scripts community.js needs, then community.js; `logs(from, to)` is the chain's Attested logs. */
function sandbox(o: { logs?: (from: number, to: number) => any[]; files?: Record<string, unknown> } = {}): any {
  const box: any = {
    TextEncoder, TextDecoder, URL, console, BigInt,
    AbortSignal: { timeout: () => undefined },
    // NO WAITING: a receipt asked for again is asked at once.
    setTimeout: (fn: () => void) => { queueMicrotask(fn); return 0; },
    fetch: async (path: string) => {
      const body = o.files && o.files[path];
      return body ? { ok: true, json: async () => body } : { ok: false, json: async () => null };
    },
  };
  box.window = box;
  vm.createContext(box);
  for (const f of ['keccak.js', 'abi.js', 'community-rules.js']) vm.runInContext(src(f), box, { filename: f });
  box.CurbSharing = {
    getLogs: async (_r: unknown, _filter: unknown, from: number, to: number) => ({ logs: o.logs ? o.logs(from, to) : [], complete: true, reached: to }),
  };
  vm.runInContext(src('community.js'), box, { filename: 'community.js' });
  return box;
}

const hex = (n: bigint | number, bytes = 32) => '0x' + BigInt(n).toString(16).padStart(bytes * 2, '0');
const addr = (n: number) => hex(n, 20);
const EAS = '0x4200000000000000000000000000000000000021';
const TOKEN = addr(0x70), CREATOR = addr(0xc0), V1 = addr(0xa1), V2 = addr(0xa2);
const CHAIN = 8453, SINCE = 100, HEAD = 1000, NOW = 1_000_500, T0 = 1_000_000;

interface Post { kind: string; uid: string; tx: string; block: number; index: number; by: string; time: number; ref: string; values: unknown[] }

/** THE CHAIN: an update, a poll, V1's two votes in one block (choice 0, then
 *  1), V2's vote (choice 0), and an X link taken down in the block it was
 *  posted in. Balances at the poll's snapshot: V1 300, V2 100. */
function world() {
  let n = 0;
  const post = (kind: string, by: string, block: number, index: number, values: unknown[], ref = '0x' + '00'.repeat(32)): Post =>
    ({ kind, uid: hex(0x1000 + ++n), tx: hex(0x2000 + n), block, index, by, time: T0 + block, ref, values });
  const update = post('update', CREATOR, 150, 0, ['Liquidity is locked forever.']);
  const poll = post('proposal', CREATOR, 200, 0, ['Next step?', ['Wait', 'Build'], T0 + 200 + 86400]);
  const v1a = post('vote', V1, 300, 1, [0], poll.uid);
  const v1b = post('vote', V1, 300, 3, [1], poll.uid);
  const v2 = post('vote', V2, 310, 0, [0], poll.uid);
  const link = post('profile', CREATOR, 320, 0, ['x', 'https://x.com/curbone', '']);
  const down = post('profile', CREATOR, 320, 2, ['x', '', '']);
  const posts = [update, poll, v1a, v1b, v2, link, down];
  return { posts, update, poll, v1a, v1b, v2, link, down, balances: new Map([[V1, 300n], [V2, 100n]]) };
}
type World = ReturnType<typeof world>;

function encodeAtt(C: any, A: any, p: Post | undefined): string {
  const { encode, T } = A;
  const Z = '0x' + '00'.repeat(32);
  const rec = p
    ? [p.uid, C.ID[p.kind], p.time, 0, 0, p.ref, TOKEN, p.by, false, C.dataOf(p.kind, p.values)]
    : [Z, Z, 0, 0, 0, Z, addr(0), addr(0), false, '0x'];
  return encode([T.tuple([T.bytesN(32), T.bytesN(32), T.uint(64), T.uint(64), T.uint(64), T.bytesN(32), T.address, T.address, T.bool, T.bytes])], [rec]);
}
const logOf = (C: any, p: Post) => ({
  address: EAS, topics: [C.ID.attested, '0x' + TOKEN.slice(2).padStart(64, '0'), '0x' + p.by.slice(2).padStart(64, '0'), C.ID[p.kind]],
  data: p.uid, blockNumber: hex(p.block, 0).replace(/^0x$/, '0x0'), logIndex: '0x' + p.index.toString(16), transactionHash: p.tx,
});

interface Fail { attest?: Set<string>; receipt?: Set<string> }
/** A reader on the chain; `fail` lists the records and receipts that do not answer. */
function reader(box: any, w: World, fail: Fail = {}) {
  const C = box.CurbCommunity, A = box.CurbAbi;
  const byUid = new Map(w.posts.map((p) => [p.uid, p]));
  const byTx = new Map(w.posts.map((p) => [p.tx, p]));
  return {
    asked: [] as string[],
    head: async () => ({ number: HEAD, ts: NOW, at: Date.now() }),
    calls: async (list: { to: string; data: string; block?: string }[]) => list.map((c) => {
      if (c.data.startsWith(C.SEL.getAttestation)) {
        const uid = '0x' + c.data.slice(10);
        return fail.attest && fail.attest.has(uid) ? null : encodeAtt(C, A, byUid.get(uid));
      }
      if (c.data.startsWith(C.SEL.balanceOf)) return hex(w.balances.get('0x' + c.data.slice(-40)) || 0n);
      return null;
    }),
    async rpc(method: string, params: any[]) {
      if (method !== 'eth_getTransactionReceipt') throw new Error('not asked here: ' + method);
      if (fail.receipt && fail.receipt.has(params[0])) throw new Error('header not found');
      const p = byTx.get(params[0]);
      return p ? { status: '0x1', transactionHash: p.tx, blockNumber: hex(p.block, 0), logs: [logOf(box.CurbCommunity, p)] } : null;
    },
  };
}

/** THE INDEX: its list and the launch's file, complete to `to`. `swap`
 *  puts V1's two votes, and the link and its removal, the other way round. */
function index(w: World, o: { to?: number; fileTo?: number; file?: boolean; entry?: boolean; swap?: boolean } = {}) {
  const to = o.to ?? 900, fileTo = o.fileTo ?? to;
  const at = (p: Post) => {
    const sw = o.swap ? new Map([[w.v1a.uid, w.v1b.index], [w.v1b.uid, w.v1a.index], [w.link.uid, w.down.index], [w.down.uid, w.link.index]]) : new Map();
    return { uid: p.uid, tx: p.tx, block: p.block, index: sw.has(p.uid) ? sw.get(p.uid) : p.index, time: p.time };
  };
  const upTo = (p: Post) => p.block <= fileTo;
  const file = {
    schema: 'curb.community/1', chainId: CHAIN, token: TOKEN, creator: CREATOR, to: fileTo, checks: {},
    posts: [w.update].filter(upTo).map((p) => ({ ...at(p), by: p.by, text: String(p.values[0]) })),
    links: [w.link, w.down].filter(upTo).map((p) => ({ ...at(p), by: p.by, field: p.values[0], value: p.values[1], proof: '' })),
    proposals: [w.poll].filter(upTo).map((p) => ({ ...at(p), by: p.by, question: p.values[0], choices: p.values[1], ends: p.values[2], snapshot: p.block - 1,
      votes: [w.v1a, w.v1b, w.v2].filter(upTo).map((v) => ({ ...at(v), voter: v.by, choice: v.values[0], weight: '0' })), tally: ['0', '0'], voters: 0 })),
  };
  const entry = { updates: 1, last: 0, proposals: 1, ends: 0, links: [], verified: [], nextCheck: 0, fileTo: o.fileTo ?? to };
  const list = { schema: 'curb.communities/1', chainId: CHAIN, from: 1, to, generatedAt: { block: to, timestamp: 1 }, launches: o.entry === false ? {} : { [TOKEN]: entry } };
  return {
    ['/sharing/' + CHAIN + '/communities.json']: list,
    ...(o.file === false ? {} : { ['/sharing/' + CHAIN + '/community/' + TOKEN + '.json']: file }),
  };
}

async function read(w: World, o: { files?: Record<string, unknown>; fail?: Fail; useIndex?: boolean } = {}) {
  const useIndex = o.useIndex ?? !!o.files;
  const box = sandbox({ files: o.files, logs: (from, to) => w.posts.filter((p) => p.block >= from && p.block <= to).map((p) => logOf(box.CurbCommunity, p)) });
  const r = reader(box, w, o.fail);
  const d = await box.CurbCommunity.load({ r, chainId: CHAIN, token: TOKEN, creator: CREATOR, since: SINCE, useIndex });
  return JSON.parse(JSON.stringify(d, (_k, v) => (typeof v === 'bigint' ? v.toString() : v instanceof Map ? Object.fromEntries(v) : v)));
}
const pollOf = (d: any) => d.polls[0];

test('the chain alone: each voter\'s last vote, at the snapshot, and the link taken down', async () => {
  const w = world();
  const d = await read(w);
  assert.deepEqual(pollOf(d).tally, ['100', '300']);
  assert.ok(!pollOf(d).partial);
  assert.equal(d.profile.x, undefined, 'the link was taken down after it was posted');
  assert.equal(d.posts.length, 1);
});

// 05: THE ORDER IS THE CHAIN'S.
test('which vote and which link came last is read from each one\'s receipt, not from the index', async () => {
  const w = world();
  const d = await read(w, { files: index(w, { swap: true }) });
  assert.deepEqual(pollOf(d).tally, ['100', '300'], 'V1\'s later vote, in the same block, is the one that counts');
  assert.equal(pollOf(d).partial, false);
  assert.equal(d.profile.x, undefined, 'the removal came after the link in its block');
  // A RECEIPT THAT DOES NOT ANSWER: no result for that poll or that field.
  const u = await read(w, { files: index(w, { swap: true }), fail: { receipt: new Set([w.v1b.tx, w.down.tx]) } });
  assert.equal(pollOf(u).partial, true, 'V1\'s order could not be read');
  assert.ok(u.unsure.includes('x'), 'the X link\'s order could not be read');
  assert.equal(u.profile.x, undefined, 'no link is shown as the one in force');
  assert.equal(u.complete, false, 'an order not confirmed leaves the read not complete');
  assert.equal(d.complete, true);
});

// 03: A POST NOT READ IS NOT A POST NOT THERE.
test('a vote, a poll or its receipt not read makes a partial count; read again, all of it counts', async () => {
  const w = world();
  const files = index(w);
  // V1'S LAST VOTE NOT READ: its earlier one is not counted as its last.
  const last = await read(w, { files, fail: { attest: new Set([w.v1b.uid]) } });
  assert.equal(pollOf(last).partial, true);
  assert.ok(last.unread >= 1);
  assert.equal(last.complete, false, 'a read with a post not read is not complete');
  assert.equal(last.scanned, true, 'though the chain was read to its head');
  // ANOTHER VOTER'S VOTE NOT READ.
  const other = await read(w, { files, fail: { attest: new Set([w.v2.uid]) } });
  assert.equal(pollOf(other).partial, true);
  // THE POLL'S RECEIPT NOT READ: no poll shown, said as not read - and its votes are not "refused".
  const noPoll = await read(w, { files, fail: { receipt: new Set([w.poll.tx]) } });
  assert.equal(noPoll.polls.length, 0);
  assert.ok(noPoll.unread >= 1, 'the poll is counted as not read');
  assert.equal(noPoll.refused, 0, 'its votes are not refused posts');
  assert.equal(noPoll.complete, false, 'a poll not read leaves the read not complete');
  // READ AGAIN, WITH EVERYTHING ANSWERING.
  const again = await read(w, { files });
  assert.equal(pollOf(again).partial, false);
  assert.equal(again.unread, 0);
  assert.equal(again.complete, true);
  assert.deepEqual(pollOf(again).tally, ['100', '300']);
});

// 04: THE FILE AS THE LIST DESCRIBES IT.
test('a missing or older file is not taken as the whole story; a launch with no entry is plainly empty', async () => {
  const w = world();
  // THE LIST NAMES THE LAUNCH, ITS FILE IS NOT THERE: the chain from the launch.
  const missing = await read(w, { files: index(w, { file: false }) });
  assert.equal(missing.from, SINCE);
  assert.equal(missing.posts.length, 1);
  assert.deepEqual(pollOf(missing).tally, ['100', '300']);
  assert.equal(missing.stale, true);
  // A COPY OLDER THAN THE LIST'S ENTRY: the chain from where the copy stops.
  const older = await read(w, { files: index(w, { fileTo: 900, to: 900 }) });
  assert.equal(older.stale, false);
  const files = index(w, { to: 900, fileTo: 250 });
  (files['/sharing/' + CHAIN + '/communities.json'] as any).launches[TOKEN].fileTo = 900;
  const stale = await read(w, { files });
  assert.equal(stale.from, 251);
  assert.deepEqual(pollOf(stale).tally, ['100', '300'], 'the votes after the copy are read from the chain');
  assert.equal(stale.stale, true);
  // NO ENTRY, NO FILE: no post up to the list's block - read after it, and that is complete.
  const none = await read(world(), { files: index(w, { entry: false, file: false }) });
  assert.equal(none.from, 901);
  assert.equal(none.stale, false);
  assert.equal(none.complete, true);
});

// 07: A RECEIPT NEVER SEEN.
test('a post whose receipt is never seen is sent and not confirmed, with its transaction - never failed', async () => {
  const box = sandbox();
  const HASH = '0x' + 'ab'.repeat(32);
  box.CurbBuilder = { attribute: (x: unknown) => x };
  box.CurbBar = {
    wallet: () => ({ request: async ({ method }: { method: string }) => (method === 'eth_chainId' ? '0x2105' : HASH) }),
    account: () => CREATOR, config: () => ({ rpc: 'https://node.example' }),
  };
  let asked = 0;
  const r = { rpc: async (m: string) => (m === 'eth_chainId' ? '0x2105' : m === 'eth_call' ? '0x' : (asked++, null)) };
  const said: string[][] = [];
  const ok = await box.CurbCommunity.send({ r, chainId: CHAIN, kind: 'update', token: TOKEN, values: ['hello'], say: (k: string, t: string) => said.push([k, t]) });
  assert.equal(ok, false);
  assert.ok(asked > 1, 'the receipt was asked for more than once');
  const [kind, text] = said[said.length - 1];
  assert.notEqual(kind, 'err');
  assert.match(text, /not confirmed/i);
  assert.ok(text.includes(HASH), 'the transaction is named');
  assert.doesNotMatch(text, /failed on chain/i);
  assert.match(text, /before posting again/i);
});
