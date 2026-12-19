// A LAUNCH'S FIGURES FOR ITS CREATOR (creator.js) AND ITS HOLDERS
// (portfolio.js), counted from Curb's history index - the file
// services/sharer/scripts/index-history.ts writes for every launch at
// sharing/<chain>/history/<token>.json: every log of its curve, its token, the
// CURB router and its pool, as the chain returned them, nothing computed. The
// same logs a token's page reads (token.js historyIndex). Pure: no page, no
// endpoint - the caller fetches the file and passes the launch's record.
//
// WHAT IS COUNTED, AND HOW (each figure is a definition, not a guess):
//   trades      the curve's CurveBuy and CurveSell, and once graduated the
//               pool's Swap. A curve trade names its trader (the buy's
//               recipient; a sale through the CURB router by the seller its
//               SoldForEth names, as stats.json counts it). A pool swap names
//               only the router that made it, so its trader is the address
//               whose balance of the token the swap's transaction moved the
//               most the swap's way - the router hops in between net to zero.
//   volume      a buy's quoteIn, a sale's quoteOut + fee + tax, a swap's quote
//               side: what crossed, before fees - stats.json's curveVolume and
//               poolVolume, in the asset's raw units.
//   earned      the creator's line of every fee: a sweep's creator part
//               (FeesSwept w2, FeesRescued w1) and the pool hook's (FeeCharged
//               w2) - only those before the launch turned holder sharing on
//               (`cut`), after which the line is the holders'.
//   holders     addresses the transfers leave above zero - NOT the zero and
//               dead addresses (burned), the curve (what it holds is for
//               sale), the PoolManager (the pool's reserves), the CURB router
//               (in transit) or the launch's distributor (the holders' own
//               payouts). An address is one holder however it came to hold.
//   new buyers  per UTC day, the addresses whose FIRST buy, on the curve or
//               in the pool, was that day.
//   returning   traders who traded on two or more different UTC days.
//   hours       every trade by UTC weekday and hour.
// The days and hours need each block's time: the index file carries them
// (`times`, block -> unix seconds); a block it does not time is returned in
// `untimed` for the caller to read from the chain and pass back in `times`.
(function () {
"use strict";

const TOPIC = {
  curveBuy: "0xec36bf571f136799e8dc0b0b8bea4b04d8bd3d43de838aab0d5fc21d4cbfc455",
  curveSell: "0x8113d738abdcb6b38357e9d53a54a7157861a09031b453651f0fe7fe151f59df",
  feesSwept: "0x9f4cd7c4ed99d08a797804560c9c5d71d2cf7e101f2e3b5e7d1ca8a24c370e4f",
  feesRescued: "0x6460dc5c867a0678a8bcc5e64f629fae539901c53a4a8b42fe21d7a6c5e6437d",
  transfer: "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
  swap: "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f",
  feeCharged: "0xf92314a1f8e9453576e124ebe975cf9fb796976db520b6fb4cc0db24d355c437",
  routerSold: "0x8fbdb0cdd7f50bf234b9808142bd6db5882631e54a9dcfb1916b1ac083017df6",
};
const SCHEMA = "curb.history/1";
const ZERO = "0x0000000000000000000000000000000000000000";
const DEAD = "0x000000000000000000000000000000000000dead";
const POOL_MANAGER = "0x498581ff718922c3f8e6a244956af099b2652b2b";
const CURB_ROUTER = "0xea20c3266229a01cd0f45d9c7921a45d5b359561";
const DAY = 86400;

const low = (a) => String(a || "").toLowerCase();
const isAddr = (a) => /^0x[0-9a-f]{40}$/.test(low(a));
const isPoolId = (x) => /^0x[0-9a-f]{64}$/.test(low(x));
const hexOk = (s) => typeof s === "string" && /^0x[0-9a-fA-F]*$/.test(s);
const wordsIn = (data) => Math.floor(String(data || "0x").replace(/^0x/, "").length / 64);
const num = (data, i) => BigInt("0x" + (String(data).replace(/^0x/, "").slice(64 * i, 64 * (i + 1)) || "0"));
const topicAddr = (t) => "0x" + low(t).slice(-40);
const blockOf = (l) => parseInt(l.blockNumber, 16);
const indexOf = (l) => parseInt(l.logIndex, 16);

/// THE FILE, IF IT IS THIS LAUNCH'S AND WELL FORMED: its schema and chain, the
/// token and the curve it names, its range, five arrays of logs each of which
/// carries what is read below. Anything else is no file (null), never part of one.
function readFile(j, { chainId, token, curve }) {
  if (!j || typeof j !== "object" || j.schema !== SCHEMA || j.chainId !== chainId) return null;
  if (low(j.token) !== low(token) || low(j.curve) !== low(curve)) return null;
  if (!Number.isInteger(j.from) || !Number.isInteger(j.to) || j.to < j.from - 1) return null;
  // EACH LIST FROM THE CONTRACT IT IS OF: the curve, the token, the CURB
  // router, the PoolManager (the hook's fee lines are matched to the pool by
  // their pool id in figures).
  const from = { curveLogs: low(curve), transfers: low(token), routerSold: CURB_ROUTER, swaps: POOL_MANAGER, fees: null };
  for (const k of ["curveLogs", "transfers", "routerSold", "swaps", "fees"]) {
    if (!Array.isArray(j[k])) return null;
    for (const l of j[k]) {
      if (!l || (from[k] && low(l.address) !== from[k])) return null;
      if (!Array.isArray(l.topics) || !l.topics.length || !l.topics.every((t) => hexOk(t) && t.length === 66)) return null;
      if (!hexOk(l.data) || !hexOk(l.blockNumber) || !hexOk(l.logIndex) || !hexOk(l.transactionHash)) return null;
      const b = blockOf(l);
      if (!(b >= j.from && b <= j.to)) return null;
    }
  }
  return j;
}

/// THE FILE'S BLOCK TIMES, those well formed: block -> unix seconds.
function timesOf(j) {
  const out = new Map();
  const t = j && j.times;
  if (!t || typeof t !== "object" || Array.isArray(t)) return out;
  for (const [k, v] of Object.entries(t)) {
    if (/^(0|[1-9][0-9]*)$/.test(k) && Number.isSafeInteger(v) && v > 0) out.set(Number(k), v);
  }
  return out;
}

const dayOf = (ts) => Math.floor(ts / DAY);
/// The UTC weekday (0 Monday .. 6 Sunday) and hour of a unix time.
function slotOf(ts) {
  const d = new Date(ts * 1000);
  return { weekday: (d.getUTCDay() + 6) % 7, hour: d.getUTCHours() };
}

/// EVERY FIGURE OF ONE LAUNCH. `rec`: { token, curve, status, currency0,
/// distributor }; `opts`: { cut: { block, index } | null - where holder
/// sharing began, times: Map, router, poolManager }.
function figures(file, rec, opts = {}) {
  const token = low(rec.token), curve = low(rec.curve);
  const router = low(opts.router || CURB_ROUTER), pm = low(opts.poolManager || POOL_MANAGER);
  const times = opts.times instanceof Map ? opts.times : new Map();
  const cut = opts.cut && Number.isInteger(opts.cut.block) ? opts.cut : null;
  const creators = (b, i) => !cut || b < cut.block || (b === cut.block && i < cut.index);
  const notHolder = new Set([ZERO, DEAD, curve, pm, router]);
  if (isAddr(rec.distributor) && low(rec.distributor) !== ZERO) notHolder.add(low(rec.distributor));

  // THE TOKEN'S MOVES, per transaction: whose balance each one changed.
  const flows = new Map();
  for (const l of file.transfers) {
    if (l.topics[0] !== TOPIC.transfer || l.topics.length < 3 || wordsIn(l.data) < 1) continue;
    const tx = low(l.transactionHash);
    const m = flows.get(tx) || new Map();
    const from = topicAddr(l.topics[1]), to = topicAddr(l.topics[2]), amount = num(l.data, 0);
    m.set(from, (m.get(from) || 0n) - amount);
    m.set(to, (m.get(to) || 0n) + amount);
    flows.set(tx, m);
  }
  /// The address a pool swap was made for: the most moved its way, past the
  /// addresses that only carry tokens through.
  const swapper = (tx, buy) => {
    const m = flows.get(tx);
    if (!m) return "";
    let best = "", most = 0n;
    for (const [a, d] of m) {
      if (notHolder.has(a)) continue;
      const v = buy ? d : -d;
      if (v > most) { most = v; best = a; }
    }
    return best;
  };

  const trades = [];
  let earned = 0n, curveVolume = 0n, poolVolume = 0n, sweeps = 0, poolFees = 0;
  for (const l of file.curveLogs) {
    const t0 = l.topics[0], b = blockOf(l), i = indexOf(l), tx = low(l.transactionHash);
    if ((t0 === TOPIC.curveBuy || t0 === TOPIC.curveSell) && l.topics.length >= 3 && wordsIn(l.data) >= 4) {
      let who = topicAddr(l.topics[2]);
      if (t0 === TOPIC.curveBuy) {
        const q = num(l.data, 0);
        curveVolume += q;
        trades.push({ block: b, index: i, tx, side: "buy", who, quote: q, tokens: num(l.data, 1), pool: false });
      } else {
        const tokens = num(l.data, 0);
        const q = num(l.data, 1) + num(l.data, 2) + num(l.data, 3);
        curveVolume += q;
        if (who === router) {
          const ev = file.routerSold.find((r) => low(r.transactionHash) === tx && r.topics[0] === TOPIC.routerSold &&
            r.topics.length > 2 && wordsIn(r.data) >= 2 && num(r.data, 1) === tokens);
          if (ev) who = topicAddr(ev.topics[1]);
        }
        trades.push({ block: b, index: i, tx, side: "sell", who, quote: q, tokens, pool: false });
      }
    } else if (t0 === TOPIC.feesSwept && wordsIn(l.data) >= 3) {
      if (creators(b, i)) { earned += num(l.data, 2); sweeps++; }
    } else if (t0 === TOPIC.feesRescued && wordsIn(l.data) >= 2) {
      if (creators(b, i)) { earned += num(l.data, 1); sweeps++; }
    }
  }
  if (isAddr(rec.currency0)) {
    const tokenIsC0 = low(rec.currency0) === token;
    // ONLY THIS LAUNCH'S POOL, by its id, where the caller knows it.
    const pool = isPoolId(rec.poolId) ? low(rec.poolId) : null;
    for (const l of file.swaps) {
      if (l.topics[0] !== TOPIC.swap || wordsIn(l.data) < 2) continue;
      if (pool && low(l.topics[1]) !== pool) continue;
      const a0 = BigInt.asIntN(128, num(l.data, 0)), a1 = BigInt.asIntN(128, num(l.data, 1));
      const tok = tokenIsC0 ? a0 : a1, q = tokenIsC0 ? a1 : a0;
      const buy = tok > 0n, tx = low(l.transactionHash);
      const abs = (x) => (x < 0n ? -x : x);
      poolVolume += abs(q);
      trades.push({ block: blockOf(l), index: indexOf(l), tx, side: buy ? "buy" : "sell", who: swapper(tx, buy),
        quote: abs(q), tokens: abs(tok), pool: true });
    }
    for (const l of file.fees) {
      if (l.topics[0] !== TOPIC.feeCharged || wordsIn(l.data) < 3) continue;
      if (pool && low(l.topics[1]) !== pool) continue;
      if (creators(blockOf(l), indexOf(l))) { earned += num(l.data, 2); poolFees++; }
    }
  }
  trades.sort((a, b) => a.block - b.block || a.index - b.index);

  // THE BLOCKS NO TIME IS KNOWN FOR, for the caller to read.
  const untimed = new Set();
  const timeOf = (b) => { const t = times.get(b); if (t === undefined) untimed.add(b); return t; };

  // HOLDERS, transfer by transfer, and how many there were at each day's end.
  const bal = new Map();
  let holders = 0;
  const holdersByDay = new Map();
  const transfers = file.transfers.filter((l) => l.topics[0] === TOPIC.transfer && l.topics.length >= 3 && wordsIn(l.data) >= 1)
    .sort((a, b) => blockOf(a) - blockOf(b) || indexOf(a) - indexOf(b));
  const move = (a, d) => {
    if (notHolder.has(a)) return;
    const before = bal.get(a) || 0n, after = before + d;
    bal.set(a, after);
    if (before <= 0n && after > 0n) holders++;
    else if (before > 0n && after <= 0n) holders--;
  };
  for (const l of transfers) {
    const amount = num(l.data, 0);
    move(topicAddr(l.topics[1]), -amount);
    move(topicAddr(l.topics[2]), amount);
    const t = timeOf(blockOf(l));
    if (t !== undefined) holdersByDay.set(dayOf(t), holders);
  }

  // TRADERS: their trades and the days they traded on; new buyers by day; hours.
  const seen = new Map();
  const newBuyers = new Map();
  const hours = Array.from({ length: 7 }, () => new Array(24).fill(0));
  const tradesByDay = new Map();
  for (const tr of trades) {
    const t = timeOf(tr.block);
    tr.t = t === undefined ? null : t;
    if (t !== undefined) {
      const s = slotOf(t);
      hours[s.weekday][s.hour]++;
      tradesByDay.set(dayOf(t), (tradesByDay.get(dayOf(t)) || 0) + 1);
    }
    if (!tr.who) continue;
    const me = seen.get(tr.who) || { trades: 0, days: new Set(), bought: false };
    me.trades++;
    if (t !== undefined) me.days.add(dayOf(t));
    if (tr.side === "buy" && !me.bought) {
      me.bought = true;
      if (t !== undefined) newBuyers.set(dayOf(t), (newBuyers.get(dayOf(t)) || 0) + 1);
    }
    seen.set(tr.who, me);
  }
  let buyers = 0, returning = 0;
  for (const me of seen.values()) {
    if (me.bought) buyers++;
    if (me.days.size >= 2) returning++;
  }
  return {
    to: file.to,
    trades,
    volume: { curve: curveVolume, pool: poolVolume, total: curveVolume + poolVolume },
    counts: { trades: trades.length, curve: trades.filter((x) => !x.pool).length, pool: trades.filter((x) => x.pool).length },
    earned, sweeps, poolFees,
    holders, holdersByDay,
    traders: seen.size, buyers, returning,
    newBuyers, tradesByDay, hours,
    untimed,
  };
}

/// A SERIES OF `days` UTC DAYS ENDING ON `lastDay`: [{ day, value }], a day
/// with no entry taking `carry` of the last one (holders) or 0 (counts).
function series(map, lastDay, days, carry = false) {
  const first = lastDay - days + 1;
  let prev = 0;
  if (carry) {
    let best = -Infinity;
    for (const [d, v] of map) if (d < first && d > best) { best = d; prev = v; }
  }
  const out = [];
  for (let d = first; d <= lastDay; d++) {
    if (map.has(d)) { prev = map.get(d); out.push({ day: d, value: prev }); }
    else out.push({ day: d, value: carry ? prev : 0 });
  }
  return out;
}

const api = { TOPIC, SCHEMA, readFile, timesOf, figures, series, slotOf, dayOf, DAY, POOL_MANAGER, CURB_ROUTER };
if (typeof window !== "undefined") window.CurbCreatorStats = api;
if (typeof globalThis !== "undefined") globalThis.CurbCreatorStats = api;
})();
