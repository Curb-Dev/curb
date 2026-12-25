// The history index the site reads before the chain (scripts/index-history.ts):
// the same logs the endpoint returns, kept once each and in order, read from
// a launch's start and then only after the last block written, and a file
// that is not this launch's is read again from the start rather than trusted.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toFunctionSelector } from 'viem';
import { indexAll, merge, parseFile, parseChecked, parseCounted, parseStats, slim, SCHEMA, CHECKED_SCHEMA, STATS_SCHEMA, TOPIC, CURB_ROUTER, POOL_MANAGER, REWRITE_AFTER, type HistoryFile, type IndexLog } from '../scripts/index-history.ts';
import type { Rpc } from '../src/chain/rpc.ts';

const REGISTRY = '0x86e9a01f3959a96469051ae1a73d5c09b0bac110';
const LENS = '0xe6f85a3e97dd2f1a58acba7a68a663e1f66c52c8';
const TOKEN = '0xf8bdcd06f7a5939c8b2340e27419facdf16a407e';
const CURVE = '0x65cff633da0f81924242467d0c1404c6e0fea7e4';
const w = (x: bigint | string): string => (typeof x === 'bigint' ? x.toString(16) : x.toLowerCase().replace(/^0x/, '')).padStart(64, '0');
const hex = (n: number | bigint): string => '0x' + BigInt(n).toString(16);

function log(address: string, topic0: string, block: number, index: number, extra: string[] = []): IndexLog {
  return { address, topics: [topic0, ...extra], data: '0x' + w(1n), blockNumber: hex(block), logIndex: hex(index), transactionHash: '0x' + w(BigInt(block * 1000 + index)) };
}

/** The quote asset every launch here is paired with: 6 decimals. */
const QUOTE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const DECIMALS = '0x313ce567';
/** The lens's launchState: status, curve, quote asset; words 9-13 the pool
 *  key; word 15 the holder distributor, zero while the launch does not share. */
const state = (status: number, curve = CURVE, pool: string[] = Array(5).fill(w(0n)), distributor = '0x' + '00'.repeat(20)): string =>
  '0x' + [w(BigInt(status)), w(curve), w(QUOTE), ...Array(6).fill(w(0n)), ...pool, w(0n), w(distributor)].join('');
const TOTAL_PAID0 = toFunctionSelector('totalPaid0()'), TOTAL_PAID1 = toFunctionSelector('totalPaid1()');

/** A chain with one launch (or the ones given): launchedAt at block 1,000
 *  (2 s blocks from t=0, or the clock `ts` gives each block), the safe head
 *  where the test puts it, and the logs it is given. `paid` is each holder
 *  distributor's totalPaid0 and totalPaid1. */
function chain(o: { safe: number; logs: IndexLog[]; launches?: { token: string; curve: string; state?: string }[]; paid?: Record<string, [bigint, bigint]>; ts?: (n: number) => number; launchedAt?: number }) {
  const launches = o.launches ?? [{ token: TOKEN, curve: CURVE }];
  const calls: { method: string; params: any[] }[] = [];
  const ts = o.ts ?? ((n: number) => n * 2);
  const rpc: Rpc = {
    label: 'a',
    async request({ method, params = [] }) {
      calls.push({ method, params: params as any[] });
      if (method === 'eth_getBlockByNumber') {
        const n = (params as any[])[0] === 'safe' ? o.safe : Number(BigInt((params as any[])[0]));
        return n > o.safe ? null : { number: hex(n), timestamp: hex(ts(n)) };
      }
      if (method === 'eth_call') {
        const { to, data } = (params as any[])[0];
        if (to === REGISTRY && data.startsWith('0x27cca59f')) return '0x' + w(BigInt(launches.length)); // launchCount
        if (to === REGISTRY && data.startsWith('0x7f5780c4')) return '0x' + w(launches[Number(BigInt('0x' + data.slice(10)))].token); // launchAt(i)
        const paid = o.paid && o.paid[to];
        if (paid && data === TOTAL_PAID0) return '0x' + w(paid[0]);
        if (paid && data === TOTAL_PAID1) return '0x' + w(paid[1]);
        const of = launches.find((l) => data.endsWith(w(l.token)));
        if (to === REGISTRY) return '0x' + [w(of!.curve), w('0x01'), w('0x02'), w('0x03'), w(0n), w(0n), w(0n), w('0x04'), w(100n), w(50n), w('0x05'), w(BigInt(o.launchedAt ?? 2000))].join(''); // launchOf: launchedAt t=2000 -> block 1000
        if (to === LENS) return of!.state ?? state(1, of!.curve); // Selling
        if (to === QUOTE && data === DECIMALS) return '0x' + w(6n);
        throw new Error('unexpected call ' + to + ' ' + data.slice(0, 10));
      }
      if (method === 'eth_getLogs') {
        const f = (params as any[])[0];
        const from = Number(BigInt(f.fromBlock)), to = Number(BigInt(f.toBlock));
        const t0 = Array.isArray(f.topics[0]) ? f.topics[0] : [f.topics[0]];
        return o.logs.filter((l) => l.address === f.address && t0.includes(l.topics[0]) && Number(BigInt(l.blockNumber)) >= from && Number(BigInt(l.blockNumber)) <= to &&
          (f.topics[2] == null || l.topics[2] === f.topics[2]));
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
    file: (p: string) => JSON.parse(Buffer.from(files.get(p)!).toString('utf8')) as HistoryFile,
  };
}
const PATH = `sharing/8453/history/${TOKEN}.json`;

test('merge keeps each log once, in block and log order', () => {
  const a = [log(CURVE, TOPIC.curveBuy, 5, 1), log(CURVE, TOPIC.curveBuy, 3, 0)];
  const b = [log(CURVE, TOPIC.curveSell, 5, 1), log(CURVE, TOPIC.curveSell, 4, 2), log(CURVE, TOPIC.curveBuy, 5, 0)];
  const m = merge(a, b);
  assert.deepEqual(m.map((l) => [Number(BigInt(l.blockNumber)), Number(BigInt(l.logIndex))]), [[3, 0], [4, 2], [5, 0], [5, 1]]);
  assert.equal(m.find((l) => l.blockNumber === hex(5) && l.logIndex === hex(1))!.topics[0], TOPIC.curveBuy, 'the first seen is kept');
});

test('slim keeps exactly the fields the site reads, lower-cased', () => {
  const s = slim({ address: CURVE.toUpperCase().replace('0X', '0x'), topics: [TOPIC.curveBuy.toUpperCase().replace('0X', '0x')], data: '0x01', blockNumber: '0x5', logIndex: '0x0', transactionHash: '0x' + 'AB'.repeat(32), removed: false } as any);
  assert.deepEqual(Object.keys(s).sort(), ['address', 'blockNumber', 'data', 'logIndex', 'topics', 'transactionHash']);
  assert.equal(s.address, CURVE);
  assert.equal(s.topics[0], TOPIC.curveBuy);
});

test("a file that is not this launch's, or not this schema, is not read back", () => {
  const good: HistoryFile = { schema: SCHEMA, chainId: 8453, token: TOKEN, curve: CURVE, from: 1, to: 9, curveLogs: [], transfers: [], routerSold: [], swaps: [], fees: [] };
  const b = (o: object) => new Uint8Array(Buffer.from(JSON.stringify({ ...good, ...o })));
  assert.ok(parseFile(b({}), 8453, TOKEN, CURVE));
  assert.equal(parseFile(b({ schema: 'curb.history/0' }), 8453, TOKEN, CURVE), null);
  assert.equal(parseFile(b({}), 1, TOKEN, CURVE), null, 'another chain');
  assert.equal(parseFile(b({ token: CURVE }), 8453, TOKEN, CURVE), null, 'another token');
  assert.equal(parseFile(b({ curve: TOKEN }), 8453, TOKEN, CURVE), null, 'another curve');
  assert.equal(parseFile(b({ transfers: null }), 8453, TOKEN, CURVE), null, 'a list missing');
  assert.equal(parseFile(new Uint8Array(Buffer.from('{not json')), 8453, TOKEN, CURVE), null);
  assert.equal(parseFile(null, 8453, TOKEN, CURVE), null);
});

test('the first run reads from before the launch to the safe block; the next only after it, and writes the logs once each', async () => {
  const s = store();
  const logs = [
    log(CURVE, TOPIC.curveBuy, 1001, 0), log(TOKEN, TOPIC.transfer, 1001, 1),
    log(CURVE, TOPIC.curveSell, 1500, 0), log(CURB_ROUTER, TOPIC.routerSold, 1500, 2, ['0x' + w('0x09'), '0x' + w(TOKEN)]),
    log(CURB_ROUTER, TOPIC.routerSold, 1500, 3, ['0x' + w('0x09'), '0x' + w('0x0b')]), // another token's sale
  ];
  const c = chain({ safe: 2000, logs });
  const r1 = await indexAll({ rpc: c.rpc, chainId: 8453, registry: REGISTRY, lens: LENS, read: s.read, write: s.write, log: () => {} });
  assert.deepEqual(r1, { launches: 1, written: 1, failed: 0 });
  const f1 = s.file(PATH);
  assert.equal(f1.to, 2000);
  assert.ok(f1.from <= 1000, 'from no later than the launch');
  assert.equal(f1.curveLogs.length, 2);
  assert.equal(f1.transfers.length, 1);
  assert.equal(f1.routerSold.length, 1, "only this token's router sales");
  const asked = c.calls.filter((x) => x.method === 'eth_getLogs').map((x) => Number(BigInt(x.params[0].fromBlock)));
  assert.equal(Math.min(...asked), f1.from, "the reads start at the file's from");

  // NEW BLOCKS, ONE NEW TRADE: read from the block after the file, appended.
  logs.push(log(CURVE, TOPIC.curveBuy, 2100, 0));
  const c2 = chain({ safe: 2200, logs });
  const r2 = await indexAll({ rpc: c2.rpc, chainId: 8453, registry: REGISTRY, lens: LENS, read: s.read, write: s.write, log: () => {} });
  assert.equal(r2.written, 1);
  const f2 = s.file(PATH);
  assert.equal(f2.to, 2200);
  assert.equal(f2.from, f1.from, 'the start is kept');
  assert.equal(f2.curveLogs.length, 3);
  const asked2 = c2.calls.filter((x) => x.method === 'eth_getLogs').map((x) => Number(BigInt(x.params[0].fromBlock)));
  assert.equal(Math.min(...asked2), 2001, 'the second run reads only after the first');

  // NOTHING NEW, NOT FAR BEHIND: nothing is written.
  const c3 = chain({ safe: 2300, logs });
  const r3 = await indexAll({ rpc: c3.rpc, chainId: 8453, registry: REGISTRY, lens: LENS, read: s.read, write: s.write, log: () => {} });
  assert.equal(r3.written, 0);
  assert.equal(s.file(PATH).to, 2200);

  // NOTHING NEW, BUT REWRITE_AFTER BEHIND: rewritten so a page reads little.
  const far = 2200 + Number(REWRITE_AFTER);
  const r4 = await indexAll({ rpc: chain({ safe: far, logs }).rpc, chainId: 8453, registry: REGISTRY, lens: LENS, read: s.read, write: s.write, log: () => {} });
  assert.equal(r4.written, 1);
  assert.equal(s.file(PATH).to, far);
  assert.equal(s.file(PATH).curveLogs.length, 3);
});

test("a new launch's file starts at its first second, found from the blocks' own times, on a chain that went from 2 s blocks to five a second", async () => {
  // 2 s BLOCKS TO 1,000 (t=2,000), THEN FIVE TO EACH SECOND, as Base from
  // block 53,556,127. The launch is the fourth block of its second, and the
  // run comes an hour after it: a block every 2 s put its start 13,000
  // blocks late, past its first trades.
  const ts = (n: number) => (n <= 1000 ? n * 2 : 2000 + Math.floor((n - 1000) / 5));
  const launchBlock = 1000 + 5 * 40_000 + 3;
  const launchedAt = ts(launchBlock);
  const safe = launchBlock + 5 * 3600;
  const logs = [log(CURVE, TOPIC.curveBuy, launchBlock, 4), log(TOKEN, TOPIC.transfer, launchBlock, 5), log(CURVE, TOPIC.curveBuy, launchBlock + 2, 0)];
  const s = store();
  const c = chain({ safe, logs, ts, launchedAt });
  await indexAll({ rpc: c.rpc, chainId: 8453, registry: REGISTRY, lens: LENS, read: s.read, write: s.write, log: () => {} });
  const f = s.file(PATH);
  assert.equal(f.from, launchBlock - 3, 'the file starts at the first block of the launch\'s second');
  assert.equal(f.curveLogs.length, 2, 'both trades of the first second are in the file');
  assert.equal(f.transfers.length, 1);
  const heads = c.calls.filter((x) => x.method === 'eth_getBlockByNumber').length;
  assert.ok(heads <= 2 + Math.ceil(Math.log2(safe)), `${heads} headers to find a launch's first block`);
});

test("a file of another launch at the path is read again from the launch's start", async () => {
  const s = store();
  s.files.set(PATH, new Uint8Array(Buffer.from(JSON.stringify({ schema: SCHEMA, chainId: 8453, token: TOKEN, curve: '0x' + 'ee'.repeat(20), from: 1, to: 1900, curveLogs: [], transfers: [], routerSold: [], swaps: [], fees: [] }))));
  const c = chain({ safe: 2000, logs: [log(CURVE, TOPIC.curveBuy, 1001, 0)] });
  await indexAll({ rpc: c.rpc, chainId: 8453, registry: REGISTRY, lens: LENS, read: s.read, write: s.write, log: () => {} });
  const f = s.file(PATH);
  assert.equal(f.curve, CURVE);
  assert.equal(f.curveLogs.length, 1, 'the trade at 1001, below the other file\'s to, is there');
});

const CHECKED = 'sharing/8453/history/checked.json';
const checkedOf = (s: ReturnType<typeof store>) => JSON.parse(Buffer.from(s.files.get(CHECKED)!).toString('utf8'));
const run = (s: ReturnType<typeof store>, safe: number, logs: IndexLog[], rpc?: Rpc) =>
  indexAll({ rpc: rpc ?? chain({ safe, logs }).rpc, chainId: 8453, registry: REGISTRY, lens: LENS, read: s.read, write: s.write, log: () => {} });

test("checked.json says how far each file is complete: a quiet run moves it on though the file is not rewritten", async () => {
  const s = store();
  const logs = [log(CURVE, TOPIC.curveBuy, 1001, 0)];
  await run(s, 2000, logs);
  assert.deepEqual(checkedOf(s), { schema: CHECKED_SCHEMA, chainId: 8453, launches: { [TOKEN]: { curve: CURVE, file: 2000, to: 2000 } }, counted: { stats: 2000, to: 2000 } });
  // NOTHING NEW: the file stays at 2000, and it is known complete to 2300.
  const r = await run(s, 2300, logs);
  assert.equal(r.written, 0);
  assert.equal(s.file(PATH).to, 2000);
  assert.deepEqual(checkedOf(s).launches[TOKEN], { curve: CURVE, file: 2000, to: 2300 }, 'for the file at 2000, complete to 2300');
  // A NEW TRADE: the file is rewritten to the run's block, and so is its entry.
  logs.push(log(CURVE, TOPIC.curveSell, 2400, 0));
  await run(s, 2500, logs);
  assert.equal(s.file(PATH).to, 2500);
  assert.deepEqual(checkedOf(s).launches[TOKEN], { curve: CURVE, file: 2500, to: 2500 });
});

test('checked.json is not written again when it would say the same, and parseChecked keeps only well-formed entries', async () => {
  const s = store();
  const writes: string[] = [];
  const counted = { ...s, write: async (p: string, b: Uint8Array) => { writes.push(p); await s.write(p, b); } };
  const logs = [log(CURVE, TOPIC.curveBuy, 1001, 0)];
  await indexAll({ rpc: chain({ safe: 2000, logs }).rpc, chainId: 8453, registry: REGISTRY, lens: LENS, read: counted.read, write: counted.write, log: () => {} });
  writes.length = 0;
  await indexAll({ rpc: chain({ safe: 2000, logs }).rpc, chainId: 8453, registry: REGISTRY, lens: LENS, read: counted.read, write: counted.write, log: () => {} });
  assert.deepEqual(writes, [], 'the same block again writes nothing');
  const bytes = (j: unknown) => new Uint8Array(Buffer.from(JSON.stringify(j)));
  assert.deepEqual(parseChecked(bytes({ schema: 'other', chainId: 8453, launches: { [TOKEN]: { curve: CURVE, file: 5, to: 5 } } }), 8453), {});
  assert.deepEqual(parseChecked(bytes({ schema: CHECKED_SCHEMA, chainId: 1, launches: { [TOKEN]: { curve: CURVE, file: 5, to: 5 } } }), 8453), {});
  assert.deepEqual(parseChecked(bytes({ schema: CHECKED_SCHEMA, chainId: 8453, launches: {
    [TOKEN]: { curve: CURVE, file: 4, to: 5 }, ['0x' + 'AB'.repeat(20)]: { curve: CURVE, file: 5, to: 5 }, ['0x' + 'cd'.repeat(20)]: { curve: CURVE, file: 5, to: 1.5 },
    ['0x' + 'ef'.repeat(20)]: { curve: CURVE, to: 5 }, ['0x' + '12'.repeat(20)]: { curve: CURVE, file: 6, to: 5 },
  } }), 8453), { [TOKEN]: { curve: CURVE, file: 4, to: 5 } }, 'no file, or a file past its to, is not an entry');
  assert.deepEqual(parseChecked(new Uint8Array(Buffer.from('not json')), 8453), {});
});

test("a launch the run cannot read keeps the entry it had, and an entry naming another curve is dropped", async () => {
  const s = store();
  const logs = [log(CURVE, TOPIC.curveBuy, 1001, 0)];
  await run(s, 2000, logs);
  // THE LAUNCH CANNOT BE READ THIS RUN (its lens refuses): it fails, and its entry stands.
  const broken = chain({ safe: 2600, logs });
  const failing: Rpc = { label: 'a', request: (a) => (a.method === 'eth_call' && (a.params as any[])[0].to === LENS ? Promise.reject(new Error('down')) : broken.rpc.request(a)) };
  const r = await run(s, 2600, logs, failing);
  assert.equal(r.failed, 1);
  assert.deepEqual(checkedOf(s).launches[TOKEN], { curve: CURVE, file: 2000, to: 2000 });
  // AN ENTRY FOR ANOTHER CURVE AT THIS TOKEN says nothing of this file: gone, and replaced once read.
  s.files.set(CHECKED, new Uint8Array(Buffer.from(JSON.stringify({ schema: CHECKED_SCHEMA, chainId: 8453, launches: { [TOKEN]: { curve: '0x' + 'ee'.repeat(20), file: 9999, to: 9999 } } }))));
  await run(s, 2600, logs, failing);
  assert.equal(checkedOf(s).launches[TOKEN], undefined);
  await run(s, 2700, logs);
  assert.deepEqual(checkedOf(s).launches[TOKEN], { curve: CURVE, file: 2000, to: 2700 }, 'the file at 2000, unchanged, complete to 2700');
});

test("checked.json's counted says how far stats.json is counted, and for which stats.json: a run that could not count a launch leaves it", async () => {
  const s = store();
  const logs = [buy(CURVE, A, 1001, 0, [1000n, 500n, 10n, 5n])];
  await run(s, 2000, logs);
  // A QUIET RUN: the same stats.json, counted further.
  await run(s, 2300, logs);
  assert.deepEqual([checkedOf(s).counted, statsOf(s).generatedAt.block], [{ stats: 2000, to: 2300 }, 2000]);
  // A TRADE WHOSE NUMBERS CANNOT BE COUNTED (no decimals()): its log file and
  // that file's entry move on, stats.json lacks the trade, and nothing says
  // otherwise.
  logs.push(ev(CURVE, [TOPIC.curveSell, at(A), at(A)], [50n, 150n, 2n, 1n], 2400, 0));
  const c = chain({ safe: 2500, logs });
  const noDecimals: Rpc = { label: 'a', request: (a) => (a.method === 'eth_call' && (a.params as any[])[0].to === QUOTE ? Promise.resolve('0x') : c.rpc.request(a)) };
  assert.equal((await run(s, 2500, logs, noDecimals)).failed, 1);
  assert.equal(checkedOf(s).launches[TOKEN].to, 2500);
  assert.deepEqual([checkedOf(s).counted, statsOf(s).launches[TOKEN].curveSells], [{ stats: 2000, to: 2300 }, 0]);
  // COUNTED AGAIN: a new stats.json, and counted names it.
  await run(s, 2600, logs);
  assert.deepEqual([checkedOf(s).counted, statsOf(s).generatedAt.block, statsOf(s).launches[TOKEN].curveSells], [{ stats: 2600, to: 2600 }, 2600, 1]);
  // READ BACK only well formed.
  const bytes = (j: unknown) => new Uint8Array(Buffer.from(JSON.stringify(j)));
  assert.deepEqual(parseCounted(bytes({ counted: { stats: 5, to: 9, x: 1 } })), { stats: 5, to: 9 });
  for (const bad of [{}, { counted: null }, { counted: { stats: 9, to: 5 } }, { counted: { stats: '5', to: 9 } }, null]) assert.equal(parseCounted(bytes(bad)), undefined);
  assert.equal(parseCounted(null), undefined);
});

test("blocks' times are asked of the endpoint without its waits, and a refused one is left out", async () => {
  const s = store();
  const logs = [log(CURVE, TOPIC.curveBuy, 1001, 0), log(CURVE, TOPIC.curveBuy, 1002, 0)];
  const c = chain({ safe: 2000, logs });
  const asked: string[] = [];
  const quick: Rpc = { label: 'a', request: (a) => { asked.push(String((a.params as any[])[0])); return asked.length === 1 ? Promise.reject(new Error('rate limit exceeded')) : c.rpc.request(a); } };
  const r = await indexAll({ rpc: c.rpc, quick, chainId: 8453, registry: REGISTRY, lens: LENS, read: s.read, write: s.write, log: () => {} });
  assert.equal(r.failed, 0);
  assert.deepEqual(asked, [hex(1001), hex(1002)]);
  assert.deepEqual(s.file(PATH).times, { 1002: 2004 });
});

// ---------------------------------------------------------------- stats.json
const STATS = 'sharing/8453/stats.json';
const statsOf = (s: ReturnType<typeof store>) => JSON.parse(Buffer.from(s.files.get(STATS)!).toString('utf8'));
const A = '0x' + 'a1'.repeat(20), B = '0x' + 'b2'.repeat(20), C = '0x' + 'c3'.repeat(20);
const ZERO = '0x' + '00'.repeat(20), DEAD = '0x' + '00'.repeat(18) + 'dead';
const TOKEN2 = '0x' + '77'.repeat(20), CURVE2 = '0x' + '88'.repeat(20), HOOK = '0x' + '44'.repeat(20);
const at = (a: string): string => '0x' + w(a);
/** A signed amount as the word that carries it. */
const signed = (n: bigint): bigint => BigInt.asUintN(256, n);
function ev(address: string, topics: string[], data: (bigint | string)[], block: number, index: number, tx = block * 1000 + index): IndexLog {
  return { address, topics, data: '0x' + data.map((x) => w(x)).join(''), blockNumber: hex(block), logIndex: hex(index), transactionHash: '0x' + w(BigInt(tx)) };
}
const buy = (curve: string, who: string, block: number, index: number, q: bigint[]) => ev(curve, [TOPIC.curveBuy, at(who), at(who)], q, block, index);
const xfer = (token: string, from: string, to: string, amount: bigint, block: number, index: number, tx?: number) => ev(token, [TOPIC.transfer, at(from), at(to)], [amount], block, index, tx);
/** Writes as they come, beside the store's. */
function counting(s: ReturnType<typeof store>) {
  const writes: string[] = [];
  return { writes, read: s.read, write: async (p: string, b: Uint8Array) => { writes.push(p); await s.write(p, b); } };
}
const launches2 = (token1State?: string, token2State?: string) =>
  [{ token: TOKEN, curve: CURVE, state: token1State }, { token: TOKEN2, curve: CURVE2, state: token2State }];

test("stats.json counts each launch's trades, traders, volumes and holders from the files the run holds, and adds them up per quote asset", async () => {
  const s = store();
  const c = counting(s);
  const SALE = 1_500_999; // the router sale's transaction: the curve's CurveSell and the router's SoldForEth
  const logs = [
    xfer(TOKEN, ZERO, CURVE, 1_000_000n, 1000, 0),
    buy(CURVE, A, 1001, 0, [1000n, 500n, 10n, 5n]), xfer(TOKEN, CURVE, A, 500n, 1001, 1),
    buy(CURVE, B, 1100, 0, [2000n, 900n, 20n, 10n]), xfer(TOKEN, CURVE, B, 900n, 1100, 1),
    buy(CURVE, A, 1200, 0, [500n, 400n, 5n, 2n]), xfer(TOKEN, CURVE, A, 400n, 1200, 1),
    xfer(TOKEN, A, C, 60n, 1300, 0),
    // A SALE THROUGH THE CURB ROUTER: the curve pays the router; the router names A.
    xfer(TOKEN, A, CURB_ROUTER, 100n, 1500, 0, SALE), xfer(TOKEN, CURB_ROUTER, CURVE, 100n, 1500, 1, SALE),
    ev(CURVE, [TOPIC.curveSell, at(CURB_ROUTER), at(CURB_ROUTER)], [100n, 300n, 3n, 2n], 1500, 2, SALE),
    ev(CURB_ROUTER, [TOPIC.routerSold, at(A), at(TOKEN), at(A)], [REGISTRY, 100n, 300n, 299n, 0n], 1500, 3, SALE),
    ev(CURVE, [TOPIC.curveSell, at(C), at(C)], [50n, 150n, 2n, 1n], 1600, 0), xfer(TOKEN, C, CURVE, 50n, 1600, 1),
    // BURNED IS NOT HELD: to 0x...dEaD and to the zero address.
    xfer(TOKEN, B, DEAD, 100n, 1700, 0), xfer(TOKEN, B, ZERO, 100n, 1800, 0),
    // THE SECOND LAUNCH, on the same quote asset.
    xfer(TOKEN2, ZERO, CURVE2, 1000n, 1000, 5),
    buy(CURVE2, B, 1050, 0, [400n, 100n, 4n, 2n]), xfer(TOKEN2, CURVE2, B, 100n, 1050, 1),
  ];
  const c1 = chain({ safe: 2000, logs, launches: launches2() });
  const r1 = await indexAll({ rpc: c1.rpc, chainId: 8453, registry: REGISTRY, lens: LENS, read: c.read, write: c.write, log: () => {} });
  assert.deepEqual(r1, { launches: 2, written: 2, failed: 0 });
  assert.deepEqual(c.writes.slice(-2), [STATS, CHECKED], 'after the files it counts, and checked.json, which speaks for them all, last');
  assert.equal(c.writes.filter((p) => p === STATS).length, 1, 'once a run');
  assert.equal(c1.calls.filter((x) => x.method === 'eth_call' && x.params[0].to === QUOTE).length, 1, "the quote asset's decimals, read once for both launches");
  const one = {
    curve: CURVE, quote: QUOTE, quoteDecimals: 6, status: 'selling', firstTradeBlock: 1001, lastTradeBlock: 1600,
    curveBuys: 3, curveSells: 2,
    buyers: 2, // A and B
    traders: 3, // A, B, and C; the router's sale is A's
    curveVolume: String(1000 + 2000 + 500 + (300 + 3 + 2) + (150 + 2 + 1)), // buys' quoteIn, sells' quoteOut + fee + tax
    poolSwaps: 0, poolVolume: '0',
    holders: 4, // the curve, A (740), B (700), C (10); not the router (0), 0x...dEaD or the zero address
  };
  const two = {
    curve: CURVE2, quote: QUOTE, quoteDecimals: 6, status: 'selling', firstTradeBlock: 1050, lastTradeBlock: 1050,
    curveBuys: 1, curveSells: 0, buyers: 1, traders: 1, curveVolume: '400', poolSwaps: 0, poolVolume: '0', holders: 2,
  };
  assert.deepEqual(statsOf(s), {
    schema: STATS_SCHEMA, chainId: 8453, generatedAt: { block: 2000, timestamp: 4000 },
    launches: { [TOKEN]: one, [TOKEN2]: two },
    totals: { [QUOTE]: { decimals: 6, launches: 2, graduated: 0, curveBuys: 4, curveSells: 2, curveVolume: '4358', poolSwaps: 0, poolVolume: '0' } },
  });

  // GRADUATED, TWO SWAPS IN ITS POOL: the quote is currency0 here, so its side
  // is amount0, either way. The second launch has nothing new: counted from
  // the file it already has.
  const pool = [w(QUOTE), w(TOKEN), w(0x800000n), w(60n), w(HOOK)];
  logs.push(
    ev(POOL_MANAGER, [TOPIC.swap, '0x' + w(7n), at(A)], [signed(-700n), 3000n, 1n << 96n, 10n ** 18n, 0n, 3000n], 2100, 0),
    ev(POOL_MANAGER, [TOPIC.swap, '0x' + w(7n), at(B)], [250n, signed(-1000n), 1n << 96n, 10n ** 18n, 0n, 3000n], 2200, 0),
  );
  const r2 = await indexAll({ rpc: chain({ safe: 2400, logs, launches: launches2(state(3, CURVE, pool)) }).rpc, chainId: 8453, registry: REGISTRY, lens: LENS, read: c.read, write: c.write, log: () => {} });
  assert.deepEqual(r2, { launches: 2, written: 1, failed: 0 });
  const after = statsOf(s);
  assert.deepEqual(after.generatedAt, { block: 2400, timestamp: 4800 });
  assert.deepEqual(after.launches[TOKEN], { ...one, status: 'graduated', lastTradeBlock: 2200, poolSwaps: 2, poolVolume: '950' });
  assert.deepEqual(after.launches[TOKEN2], two);
  assert.deepEqual(after.totals[QUOTE], { decimals: 6, launches: 2, graduated: 1, curveBuys: 4, curveSells: 2, curveVolume: '4358', poolSwaps: 2, poolVolume: '950' });
});

test("a sale through the CURB router is the seller's that the router's SoldForEth names, in the same transaction, for the same tokens", async () => {
  const s = store();
  const S1 = '0x' + '51'.repeat(20), S2 = '0x' + '52'.repeat(20), S3 = '0x' + '53'.repeat(20), S4 = '0x' + '54'.repeat(20);
  /** Where each sale's ether goes: not its seller. */
  const PAID = '0x' + 'e1'.repeat(20);
  const sale = (block: number, index: number, tokensIn: bigint) =>
    ev(CURVE, [TOPIC.curveSell, at(CURB_ROUTER), at(CURB_ROUTER)], [tokensIn, 300n, 3n, 2n], block, index, block);
  /** SoldForEth: seller, token and recipient in the topics; registry, tokensIn, quoteOut, ethOut, paidAsWeth. */
  const sold = (seller: string, block: number, index: number, tokensIn: bigint) =>
    ev(CURB_ROUTER, [TOPIC.routerSold, at(seller), at(TOKEN), at(PAID)], [REGISTRY, tokensIn, 300n, 299n, 0n], block, index, block);
  const logs = [
    buy(CURVE, A, 1001, 0, [1000n, 500n, 10n, 5n]),
    // THE SAME TOKENS IN TWO TRANSACTIONS: each sale is its own transaction's seller's.
    sale(1500, 0, 100n), sold(S1, 1500, 1, 100n),
    sale(1600, 0, 100n), sold(S2, 1600, 1, 100n),
    // TWO SALES IN ONE TRANSACTION: each is the seller's of its own tokens.
    sale(1700, 0, 70n), sold(S3, 1700, 1, 70n),
    sale(1700, 2, 30n), sold(S4, 1700, 3, 30n),
  ];
  await run(s, 2000, logs);
  const e = statsOf(s).launches[TOKEN];
  assert.equal(e.curveSells, 4);
  assert.equal(e.buyers, 1);
  assert.equal(e.traders, 5, 'A and the four sellers: not the router, not where the ether went, and no seller twice');
});

test("in a pool whose currency0 is the token, the quote side of each swap is amount1", async () => {
  const s = store();
  // TOKEN2 (0x77...) sorts below the quote asset (0x83...): the token is currency0.
  const pool = [w(TOKEN2), w(QUOTE), w(0x800000n), w(60n), w(HOOK)];
  const logs = [
    buy(CURVE2, B, 1050, 0, [400n, 100n, 4n, 2n]),
    // A BUY IN THE POOL (900 tokens out for 300 of the quote in) and a sale (400 in for 120 out).
    ev(POOL_MANAGER, [TOPIC.swap, '0x' + w(7n), at(B)], [900n, signed(-300n), 1n << 96n, 10n ** 18n, 0n, 3000n], 2100, 0),
    ev(POOL_MANAGER, [TOPIC.swap, '0x' + w(7n), at(B)], [signed(-400n), 120n, 1n << 96n, 10n ** 18n, 0n, 3000n], 2200, 0),
  ];
  const c = chain({ safe: 2400, logs, launches: [{ token: TOKEN2, curve: CURVE2, state: state(3, CURVE2, pool) }] });
  await indexAll({ rpc: c.rpc, chainId: 8453, registry: REGISTRY, lens: LENS, read: s.read, write: s.write, log: () => {} });
  assert.deepEqual(statsOf(s).launches[TOKEN2], {
    curve: CURVE2, quote: QUOTE, quoteDecimals: 6, status: 'graduated', firstTradeBlock: 1050, lastTradeBlock: 2200,
    curveBuys: 1, curveSells: 0, buyers: 1, traders: 1, curveVolume: '400',
    poolSwaps: 2, poolVolume: '420', // the quote's 300 and 120, not the token's 900 and 400
    holders: 0,
  });
  assert.equal(statsOf(s).totals[QUOTE].poolVolume, '420');
});

test('a launch the run cannot count keeps the numbers it had; an entry naming another curve is dropped', async () => {
  const s = store();
  const logs = [buy(CURVE, A, 1001, 0, [1000n, 500n, 0n, 0n]), buy(CURVE2, B, 1050, 0, [400n, 100n, 0n, 0n])];
  await indexAll({ rpc: chain({ safe: 2000, logs, launches: launches2() }).rpc, chainId: 8453, registry: REGISTRY, lens: LENS, read: s.read, write: s.write, log: () => {} });
  const was = statsOf(s).launches[TOKEN2];
  assert.equal(was.curveBuys, 1);
  // THE SECOND LAUNCH'S LENS REFUSES THIS RUN: the first is counted on, the
  // second keeps its entry, and the totals still count it.
  logs.push(buy(CURVE, A, 2500, 0, [700n, 300n, 0n, 0n]), buy(CURVE2, B, 2550, 0, [900n, 100n, 0n, 0n]));
  const broken = chain({ safe: 2600, logs, launches: launches2() });
  const lensDown: Rpc = { label: 'a', request: (a) => (a.method === 'eth_call' && (a.params as any[])[0].to === LENS && (a.params as any[])[0].data.endsWith(w(TOKEN2)) ? Promise.reject(new Error('down')) : broken.rpc.request(a)) };
  const r = await run(s, 2600, logs, lensDown);
  assert.equal(r.failed, 1);
  assert.equal(statsOf(s).launches[TOKEN].curveBuys, 2);
  assert.deepEqual(statsOf(s).launches[TOKEN2], was);
  assert.equal(statsOf(s).totals[QUOTE].curveBuys, 3, 'the kept entry is counted in the totals');
  // ITS QUOTE ASSET ANSWERS NO decimals(): its file and checked.json move on,
  // and its numbers stay as they were.
  const quiet = chain({ safe: 2700, logs, launches: launches2() });
  const noDecimals: Rpc = { label: 'a', request: (a) => (a.method === 'eth_call' && (a.params as any[])[0].to === QUOTE ? Promise.resolve('0x') : quiet.rpc.request(a)) };
  const r2 = await run(s, 2700, logs, noDecimals);
  assert.equal(r2.failed, 2, "neither launch's numbers could be counted");
  assert.equal(s.file(`sharing/8453/history/${TOKEN2}.json`).to, 2700, 'the file is still written');
  assert.equal(s.file(`sharing/8453/history/${TOKEN2}.json`).curveLogs.length, 2);
  assert.deepEqual(checkedOf(s).launches[TOKEN2], { curve: CURVE2, file: 2700, to: 2700 });
  assert.deepEqual(statsOf(s).launches[TOKEN2], was);
  // AN ENTRY FOR ANOTHER CURVE AT THIS TOKEN says nothing of this launch: gone,
  // though the launch cannot be counted this run.
  const j = statsOf(s);
  j.launches[TOKEN] = { ...j.launches[TOKEN], curve: '0x' + 'ee'.repeat(20) };
  s.files.set(STATS, new Uint8Array(Buffer.from(JSON.stringify(j))));
  const later = chain({ safe: 2800, logs, launches: launches2() });
  const lensDown1: Rpc = { label: 'a', request: (a) => (a.method === 'eth_call' && (a.params as any[])[0].to === LENS && (a.params as any[])[0].data.endsWith(w(TOKEN)) ? Promise.reject(new Error('down')) : later.rpc.request(a)) };
  await run(s, 2800, logs, lensDown1);
  assert.equal(statsOf(s).launches[TOKEN], undefined);
  assert.equal(statsOf(s).launches[TOKEN2].curveBuys, 2, 'the second launch, counted again');
});

test('stats.json is written only when its numbers change: a later block with nothing new is no change', async () => {
  const s = store();
  const c = counting(s);
  const logs = [buy(CURVE, A, 1001, 0, [1000n, 500n, 0n, 0n])];
  const go = (safe: number) => indexAll({ rpc: chain({ safe, logs }).rpc, chainId: 8453, registry: REGISTRY, lens: LENS, read: c.read, write: c.write, log: () => {} });
  await go(2000);
  assert.deepEqual(c.writes, [PATH, STATS, CHECKED]);
  // NOTHING NEW: checked.json moves on, the numbers do not.
  c.writes.length = 0;
  await go(2300);
  assert.deepEqual(c.writes, [CHECKED]);
  assert.deepEqual(statsOf(s).generatedAt, { block: 2000, timestamp: 4000 }, 'the run that wrote it');
  // THE FILE REWRITTEN FOR ITS AGE, the same logs in it: still no change.
  c.writes.length = 0;
  await go(2000 + Number(REWRITE_AFTER));
  assert.deepEqual(c.writes, [PATH, CHECKED]);
  // A NEW TRADE: written, at the run's block.
  c.writes.length = 0;
  logs.push(buy(CURVE, B, 30000, 0, [10n, 5n, 0n, 0n]));
  await go(30100);
  assert.deepEqual(c.writes, [PATH, STATS, CHECKED]);
  assert.deepEqual(statsOf(s).generatedAt, { block: 30100, timestamp: 60200 });
  assert.equal(statsOf(s).launches[TOKEN].curveBuys, 2);
  // AND WHAT IS READ BACK: only well-formed entries, in the shape they are written.
  const good = statsOf(s).launches[TOKEN];
  const bytes = (j: unknown) => new Uint8Array(Buffer.from(JSON.stringify(j)));
  assert.deepEqual(parseStats(s.files.get(STATS)!, 8453), { [TOKEN]: good });
  assert.deepEqual(parseStats(s.files.get(STATS)!, 1), {}, 'another chain');
  assert.deepEqual(parseStats(bytes({ schema: 'curb.stats/0', chainId: 8453, launches: { [TOKEN]: good } }), 8453), {});
  assert.deepEqual(parseStats(bytes({ schema: STATS_SCHEMA, chainId: 8453, launches: {
    [TOKEN]: good, [TOKEN2]: { ...good, curveVolume: '1.5' }, [A]: { ...good, holders: -1 }, [B]: { ...good, quote: undefined }, ['0x' + 'AB'.repeat(20)]: good,
  } }), 8453), { [TOKEN]: good }, 'an amount that is not whole units, a count below zero, no quote, a token not lower-case');
  assert.deepEqual(parseStats(new Uint8Array(Buffer.from('not json')), 8453), {});
});

// ---------------------------------------------------------------- paid to holders
const DIST = '0x' + 'd1'.repeat(20);

test("a launch that shares carries what its distributor has paid its holders, read from the chain each run; one that does not carries nothing", async () => {
  const s = store();
  const c = counting(s);
  const logs = [buy(CURVE, A, 1001, 0, [1000n, 500n, 0n, 0n]), buy(CURVE2, B, 1050, 0, [400n, 100n, 0n, 0n])];
  // TOKEN SHARES THROUGH DIST (the lens's word 15); TOKEN2 does not.
  const launches = launches2(state(1, CURVE, undefined, DIST));
  const go = (safe: number, paid: [bigint, bigint]) => {
    const ch = chain({ safe, logs, launches, paid: { [DIST]: paid } });
    return { ch, run: indexAll({ rpc: ch.rpc, chainId: 8453, registry: REGISTRY, lens: LENS, read: c.read, write: c.write, log: () => {} }) };
  };
  // NOTHING PAID YET: said as nothing, not left out.
  const first = go(2000, [0n, 0n]);
  assert.deepEqual(await first.run, { launches: 2, written: 2, failed: 0 });
  assert.deepEqual(statsOf(s).launches[TOKEN].holderSharing, { distributor: DIST, paidQuote: '0', paidToken: '0' });
  assert.equal('holderSharing' in statsOf(s).launches[TOKEN2], false, 'a launch that does not share has no such field');
  assert.equal(statsOf(s).totals[QUOTE].curveBuys, 2, 'the totals are as they were');
  assert.deepEqual(first.ch.calls.filter((x) => x.method === 'eth_call' && x.params[0].to === DIST).map((x) => x.params[0].data).sort(),
    [TOTAL_PAID0, TOTAL_PAID1].sort(), 'each of its two totals, read once, and from nothing else');
  // A PAYOUT SINCE, AND NOTHING NEW IN THE LOGS: the files stay, the numbers move.
  c.writes.length = 0;
  const second = go(2300, [1_234_567n, 89n]);
  assert.deepEqual(await second.run, { launches: 2, written: 0, failed: 0 });
  assert.deepEqual(c.writes, [STATS, CHECKED]);
  assert.deepEqual(statsOf(s).launches[TOKEN].holderSharing, { distributor: DIST, paidQuote: '1234567', paidToken: '89' },
    'totalPaid0 in the quote asset, totalPaid1 in the token');
  assert.equal(statsOf(s).launches[TOKEN].quoteDecimals, 6, 'and the decimals that place the point, beside it');
  // THE SAME AGAIN: read back as written, so it is no change and no commit.
  c.writes.length = 0;
  await go(2600, [1_234_567n, 89n]).run;
  assert.deepEqual(c.writes, [CHECKED]);
  const j = statsOf(s);
  assert.deepEqual(parseStats(s.files.get(STATS)!, 8453), j.launches, 'parseStats keeps it, in the shape it is written');
});

test("a distributor that does not answer keeps the launch's numbers as they were; a lens with no word 15 says nothing; a malformed entry is not read back", async () => {
  const s = store();
  const logs = [buy(CURVE, A, 1001, 0, [1000n, 500n, 0n, 0n])];
  const sharing = [{ token: TOKEN, curve: CURVE, state: state(1, CURVE, undefined, DIST) }];
  await run(s, 2000, logs, chain({ safe: 2000, logs, launches: sharing, paid: { [DIST]: [700n, 0n] } }).rpc);
  const was = statsOf(s).launches[TOKEN];
  assert.deepEqual(was.holderSharing, { distributor: DIST, paidQuote: '700', paidToken: '0' });
  // NO CODE AT THE DISTRIBUTOR (an answer of "0x"): the launch's numbers fail,
  // and stay as the last run that could read them left them; its file moves on.
  logs.push(buy(CURVE, B, 2100, 0, [10n, 5n, 0n, 0n]));
  const later = chain({ safe: 2200, logs, launches: sharing });
  const noCode: Rpc = { label: 'a', request: (a) => (a.method === 'eth_call' && (a.params as any[])[0].to === DIST ? Promise.resolve('0x') : later.rpc.request(a)) };
  const r = await run(s, 2200, logs, noCode);
  assert.equal(r.failed, 1);
  assert.equal(s.file(PATH).curveLogs.length, 2, 'the file is still written');
  assert.deepEqual(statsOf(s).launches[TOKEN], was, 'not counted with the new buy, and not without its payouts');
  // A LENS THAT RETURNS FIFTEEN WORDS - one from before word 15 - says nothing
  // of sharing: the launch is counted, with no such field, and nothing is asked
  // of any distributor.
  const old = store();
  const short = chain({ safe: 2000, logs, launches: [{ token: TOKEN, curve: CURVE, state: state(1).slice(0, -64) }] });
  assert.equal((await run(old, 2000, logs, short.rpc)).failed, 0);
  assert.equal('holderSharing' in statsOf(old).launches[TOKEN], false);
  assert.equal(statsOf(old).launches[TOKEN].curveBuys, 1, 'the buy before its block');
  // READ BACK: a holderSharing that is not whole is not an entry.
  const bytes = (x: unknown) => new Uint8Array(Buffer.from(JSON.stringify(x)));
  const base = statsOf(old).launches[TOKEN];
  const good = { ...base, holderSharing: { distributor: DIST, paidQuote: '5', paidToken: '0' } };
  const T3 = '0x' + '33'.repeat(20), T4 = '0x' + '44'.repeat(20), T5 = '0x' + '55'.repeat(20), T6 = '0x' + '66'.repeat(20);
  assert.deepEqual(parseStats(bytes({ schema: STATS_SCHEMA, chainId: 8453, launches: {
    [TOKEN]: good, [TOKEN2]: base,
    [T3]: { ...base, holderSharing: { ...good.holderSharing, distributor: ZERO } },
    [T4]: { ...base, holderSharing: { ...good.holderSharing, paidQuote: '1.5' } },
    [T5]: { ...base, holderSharing: { distributor: DIST, paidQuote: '5' } },
    [T6]: { ...base, holderSharing: null },
  } }), 8453), { [TOKEN]: good, [TOKEN2]: base }, 'the zero address, an amount not in whole units, an amount missing, null');
});

test("each file carries the time of every block its logs are in, from the blocks' own headers; a later run keeps them and asks only for new blocks", async () => {
  const s = store();
  const logs = [
    log(CURVE, TOPIC.curveBuy, 1001, 0), log(TOKEN, TOPIC.transfer, 1001, 1),
    log(CURVE, TOPIC.curveSell, 1500, 0), log(TOKEN, TOPIC.transfer, 1600, 0),
  ];
  // A CLOCK THAT IS NOT THE BLOCK NUMBER, so a time from anything but the header fails.
  const ts = (n: number) => 1_700_000_000 + n * 2 + (n % 7);
  const c = chain({ safe: 2000, logs, ts });
  await indexAll({ rpc: c.rpc, chainId: 8453, registry: REGISTRY, lens: LENS, read: s.read, write: s.write, log: () => {} });
  const f1 = s.file(PATH);
  assert.deepEqual(f1.times, { 1001: ts(1001), 1500: ts(1500), 1600: ts(1600) });
  assert.deepEqual(Object.keys(f1.times!), ['1001', '1500', '1600'], 'in block order');

  // A NEW TRADE: its block is timed; the three already known are not asked again.
  logs.push(log(CURVE, TOPIC.curveBuy, 2100, 0));
  const c2 = chain({ safe: 2200, logs, ts });
  await indexAll({ rpc: c2.rpc, chainId: 8453, registry: REGISTRY, lens: LENS, read: s.read, write: s.write, log: () => {} });
  assert.deepEqual(s.file(PATH).times, { 1001: ts(1001), 1500: ts(1500), 1600: ts(1600), 2100: ts(2100) });
  const headers = c2.calls.filter((x) => x.method === 'eth_getBlockByNumber' && x.params[0] !== 'safe').map((x) => Number(BigInt(x.params[0])));
  assert.ok(headers.includes(2100), 'the new block was timed');
  for (const b of [1001, 1500, 1600]) assert.ok(!headers.includes(b), 'block ' + b + ' was asked again');

  // A HEADER THE ENDPOINT WILL NOT GIVE is left out, and a bad entry in an old file is not kept.
  const old = s.file(PATH);
  (old.times as any)['1500'] = -1;
  s.files.set(PATH, new Uint8Array(Buffer.from(JSON.stringify(old))));
  logs.push(log(CURVE, TOPIC.curveBuy, 2300, 0));
  const c3 = chain({ safe: 2400, logs, ts });
  const real = c3.rpc.request.bind(c3.rpc);
  c3.rpc.request = async (q: any) => {
    if (q.method === 'eth_getBlockByNumber' && q.params[0] === hex(2300)) throw new Error('header refused');
    return real(q);
  };
  await indexAll({ rpc: c3.rpc, chainId: 8453, registry: REGISTRY, lens: LENS, read: s.read, write: s.write, log: () => {} });
  assert.deepEqual(s.file(PATH).times, { 1001: ts(1001), 1500: ts(1500), 1600: ts(1600), 2100: ts(2100) });
  assert.equal(parseFile(new Uint8Array(Buffer.from(JSON.stringify({ ...old, times: { 5: 'x', '-1': 3, 7: 9 } }))), 8453, TOKEN, CURVE)!.times!['7'], 9);
});
