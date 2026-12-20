// The creator's and the holders' figures (web/creator-stats.js), against a
// history file written out by hand and every figure counted by hand below:
// four curve trades (one sale through the CURB router), a sweep, graduation,
// a pool buy routed through another contract, the hook's fee lines either
// side of the moment holder sharing began, and a transfer to the distributor.
// (The pages around it are covered by web/e2e/personal.spec.js.)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { ROOT } from './helpers.ts';

const WEB = join(ROOT, '..', '..', 'web');
const sandbox: any = { console };
sandbox.globalThis = sandbox;
vm.runInNewContext(readFileSync(join(WEB, 'creator-stats.js'), 'utf8'), sandbox);
const C = sandbox.CurbCreatorStats;
const own = <X>(x: X): X => structuredClone(x);

const T = C.TOPIC;
const TOKEN = '0x' + '7a'.repeat(20), CURVE = '0x' + 'c0'.repeat(20), DIST = '0x' + 'd1'.repeat(20), UR = '0x' + '66'.repeat(20);
const A = '0x' + 'aa'.repeat(20), B = '0x' + 'bb'.repeat(20), D = '0x' + 'dd'.repeat(20);
const PM = C.POOL_MANAGER, R = C.CURB_ROUTER, ZERO = '0x' + '00'.repeat(20);
const w = (x: bigint | string): string => (typeof x === 'bigint' ? BigInt.asUintN(256, x).toString(16) : x.toLowerCase().replace(/^0x/, '')).padStart(64, '0');
const hex = (n: number) => '0x' + n.toString(16);
let n = 0;
const log = (address: string, topics: string[], data: (bigint | string)[], block: number, index: number, tx = block * 100 + index) =>
  ({ address, topics: topics.map((t) => (t.length === 66 ? t : '0x' + w(t))), data: '0x' + data.map(w).join(''), blockNumber: hex(block), logIndex: hex(index), transactionHash: '0x' + w(BigInt(tx)), n: n++ });
const transfer = (from: string, to: string, amount: bigint, block: number, index: number, tx?: number) => log(TOKEN, [T.transfer, from, to], [amount], block, index, tx);

// MONDAY 14 DECEMBER 2026, 00:00 UTC, and the hour each block is in.
const MON = Date.UTC(2026, 11, 14) / 1000;
const at = (day: number, hour: number, min = 0) => MON + day * 86400 + hour * 3600 + min * 60;
const times: Record<string, number> = {
  100: at(0, 10, 15), 200: at(0, 11), 300: at(1, 9), 350: at(1, 12), 400: at(2, 15), 500: at(3, 8),
  600: at(4, 20), 650: at(4, 21), 700: at(5, 7),
};

const file = {
  schema: 'curb.history/1', chainId: 8453, token: TOKEN, curve: CURVE, from: 50, to: 800, times,
  curveLogs: [
    log(CURVE, [T.curveBuy, '0x01', A], [1000n, 500n, 10n, 20n], 100, 0),
    log(CURVE, [T.curveBuy, '0x01', B], [2000n, 900n, 20n, 40n], 200, 0),
    // A SALE THROUGH THE ROUTER: the curve pays the router; the router's SoldForEth names A.
    log(CURVE, [T.curveSell, R, R], [200n, 380n, 4n, 16n], 300, 1, 300),
    log(CURVE, [T.feesSwept], [5n, 6n, 60n], 350, 0),
    log(CURVE, [T.curveBuy, '0x01', A], [500n, 100n, 5n, 10n], 400, 0),
  ],
  routerSold: [log(R, [T.routerSold, A, TOKEN], [0n, 200n, 0n], 300, 3, 300)],
  transfers: [
    transfer(CURVE, A, 500n, 100, 1), transfer(CURVE, B, 900n, 200, 1),
    transfer(A, R, 200n, 300, 0, 300), transfer(R, CURVE, 200n, 300, 2, 300),
    transfer(CURVE, A, 100n, 400, 1),
    // GRADUATION: the pool's side to the PoolManager, the rest burned.
    transfer(CURVE, PM, 1000n, 500, 0), transfer(CURVE, ZERO, 50n, 500, 1),
    // A POOL BUY made through another router: the PoolManager to it, it to D.
    transfer(PM, UR, 300n, 600, 1, 600), transfer(UR, D, 300n, 600, 2, 600),
    // THE DISTRIBUTOR'S PAYOUT TOKENS: not a holder.
    transfer(PM, DIST, 10n, 700, 0),
  ],
  // THE TOKEN IS currency0: amount0 +300 to the swapper is a buy; amount1 -700 the quote it paid.
  swaps: [log(PM, [T.swap, '0x' + 'ee'.repeat(32), UR], [300n, -700n, 1n, 1n, 0n, 0n], 600, 0, 600)],
  fees: [
    log('0x' + '0f'.repeat(20), [T.feeCharged, '0x' + 'ee'.repeat(32), A], [1n, 2n, 7n], 650, 0),
    log('0x' + '0f'.repeat(20), [T.feeCharged, '0x' + 'ee'.repeat(32), A], [1n, 2n, 3n], 700, 2),
    // AFTER SHARING BEGAN at (700, 5): the holders' line, not the creator's.
    log('0x' + '0f'.repeat(20), [T.feeCharged, '0x' + 'ee'.repeat(32), A], [1n, 2n, 11n], 700, 9),
  ],
};
for (const k of ['curveLogs', 'routerSold', 'transfers', 'swaps', 'fees'] as const) for (const l of (file as any)[k]) delete l.n;
const rec = { token: TOKEN, curve: CURVE, status: 3, currency0: TOKEN, distributor: DIST };

test('a file is read only when it is this launch\'s, well formed, and its logs inside its range', () => {
  const ok = C.readFile(own(file), { chainId: 8453, token: TOKEN, curve: CURVE });
  assert.ok(ok);
  assert.equal(C.readFile(own(file), { chainId: 84532, token: TOKEN, curve: CURVE }), null, 'another chain');
  assert.equal(C.readFile(own(file), { chainId: 8453, token: TOKEN, curve: '0x' + '01'.repeat(20) }), null, 'another curve');
  const late = own(file);
  late.transfers[0].blockNumber = hex(900);
  assert.equal(C.readFile(late, { chainId: 8453, token: TOKEN, curve: CURVE }), null, 'a log past its range');
  const bad = own(file);
  (bad.swaps[0] as any).data = 'zz';
  assert.equal(C.readFile(bad, { chainId: 8453, token: TOKEN, curve: CURVE }), null, 'a malformed log');
  const elsewhere = own(file);
  elsewhere.curveLogs[0].address = '0x' + '01'.repeat(20);
  assert.equal(C.readFile(elsewhere, { chainId: 8453, token: TOKEN, curve: CURVE }), null, 'a curve log from another contract');
  const fake = own(file);
  fake.transfers[0].address = CURVE;
  assert.equal(C.readFile(fake, { chainId: 8453, token: TOKEN, curve: CURVE }), null, 'a transfer from another contract');
  assert.deepEqual(own([...C.timesOf({ times: { 5: 9, x: 1, 6: -1, 7: 1.5 } }).entries()]), [[5, 9]]);
});

test('every figure of a launch, counted by hand', () => {
  const f = C.figures(own(file), rec, { times: C.timesOf(file), cut: { block: 700, index: 5 } });
  // VOLUME: buys' quoteIn 1000 + 2000 + 500; the sale's 380 + 4 + 16; the swap's 700.
  assert.equal(f.volume.curve, 3900n);
  assert.equal(f.volume.pool, 700n);
  assert.equal(f.volume.total, 4600n);
  assert.deepEqual(own(f.counts), { trades: 5, curve: 4, pool: 1 });
  // EARNED: the sweep's 60, the hook's 7 and 3 - not the 11 after sharing began.
  assert.equal(f.earned, 70n);
  // THE TRADERS: the sale is A's (the router's SoldForEth), the pool buy D's.
  assert.deepEqual(own(f.trades.map((x: any) => [x.side, x.who, x.pool])), [
    ['buy', A, false], ['buy', B, false], ['sell', A, false], ['buy', A, false], ['buy', D, true]]);
  assert.equal(f.traders, 3);
  assert.equal(f.buyers, 3);
  // RETURNING: A traded Monday, Tuesday and Wednesday; B and D on one day each.
  assert.equal(f.returning, 1);
  // HOLDERS: A 400, B 900, D 300 - not the curve, the PoolManager, the router,
  // the burn or the distributor.
  assert.equal(f.holders, 3);
  const day = (k: number) => Math.floor(MON / 86400) + k;
  assert.deepEqual(own([...f.holdersByDay.entries()]), [[day(0), 2], [day(1), 2], [day(2), 2], [day(3), 2], [day(4), 3], [day(5), 3]]);
  // NEW BUYERS: A and B on Monday, D on Friday; A's second buy is not new.
  assert.deepEqual(own([...f.newBuyers.entries()]), [[day(0), 2], [day(4), 1]]);
  // HOURS: Monday 10:00 and 11:00, Tuesday 09:00, Wednesday 15:00, Friday 20:00 (UTC).
  const cells: [number, number, number][] = [];
  f.hours.forEach((row: number[], wd: number) => row.forEach((c, h) => { if (c) cells.push([wd, h, c]); }));
  assert.deepEqual(cells, [[0, 10, 1], [0, 11, 1], [1, 9, 1], [2, 15, 1], [4, 20, 1]]);
  assert.equal(f.untimed.size, 0);
  // A SERIES OVER THE WEEK: holders carried through a day with no transfer.
  assert.deepEqual(own(C.series(f.holdersByDay, day(6), 7, true)).map((x: any) => x.value), [2, 2, 2, 2, 3, 3, 3]);
  assert.deepEqual(own(C.series(f.newBuyers, day(6), 7)).map((x: any) => x.value), [2, 0, 0, 0, 1, 0, 0]);
});

test('before sharing, every fee line is the creator\'s; a block with no time is named, not guessed', () => {
  const t = C.timesOf(file);
  t.delete(600);
  const f = C.figures(own(file), rec, { times: t, cut: null });
  assert.equal(f.earned, 81n, 'the 11 after the cut counts when there is no cut');
  assert.deepEqual(own([...f.untimed]), [600]);
  // THE UNTIMED POOL BUY: counted as a trade and a buyer, on no day.
  assert.equal(f.buyers, 3);
  assert.deepEqual(own([...f.newBuyers.values()]), [2]);
});

test('only the launch\'s own pool is read: a swap or fee line naming another pool id is not counted', () => {
  const mine = C.figures(own(file), { ...rec, poolId: '0x' + 'ee'.repeat(32) }, { times: C.timesOf(file), cut: { block: 700, index: 5 } });
  assert.equal(mine.volume.pool, 700n);
  assert.equal(mine.earned, 70n);
  const other = C.figures(own(file), { ...rec, poolId: '0x' + 'ab'.repeat(32) }, { times: C.timesOf(file), cut: { block: 700, index: 5 } });
  assert.equal(other.volume.pool, 0n);
  assert.equal(other.earned, 60n, 'only the sweep');
});

test('a launch still on its curve has no pool: swaps in its file are not read without a pool currency', () => {
  const f = C.figures(own(file), { ...rec, status: 1, currency0: undefined }, { times: C.timesOf(file) });
  assert.equal(f.volume.pool, 0n);
  assert.equal(f.counts.pool, 0);
});
