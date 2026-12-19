// DOLLARS PER WHOLE UNIT OF A QUOTE ASSET, shared by a launch's own page
// (token.js) and the launches page (browse.js).
//
// It lived inside token.js. The launches page now shows every market cap in
// dollars too, and two copies of a feed map are two maps that drift: a feed
// corrected in one would leave the other page quoting a different number for
// the same launch. Both pages load this file and use window.CurbPrices.
//
// EVERYTHING HERE IS A READ, and the caller supplies the transport: `call(to,
// data)` is the page's own eth_call against the endpoint it already reads
// from, so this file adds no host and no second idea of which chain is meant.
(function () {
"use strict";

const WETH = "0x4200000000000000000000000000000000000006";

// CHAINLINK'S OWN DOLLAR PRICE FOR EACH QUOTE ASSET, on Base: [feed, what its
// description() must say]. Taken from Chainlink's feed directory for Base and
// read back on chain on 2026-09-28 - each answered its description, and the
// equities agreed with their own Uniswap markets to about a per cent. A feed is
// used only after it names itself on chain as the one listed here; otherwise
// the asset is priced through WETH (usdPerQuote, when the caller can price that
// leg), and failing that no dollar figure is shown at all. The equity feeds
// follow US market hours, so over a weekend their answer is Friday's close.
//
// USDC, VIRTUAL AND AERO JOINED ON 2026-10-15 (the owner's list of fourteen).
// Each feed was read back on live Base that day before it was written here:
// description() "USDC / USD", "VIRTUAL / USD" and "AERO / USD", decimals() 8
// for all three, answering $0.9999, $0.674 and $0.886. USDC's matters most: it
// is the feed the conversion check (app.js withConversion) holds an ETH ->
// USDC swap against, and without it every ETH trade on the USDC pair would be
// refused as unchecked.
const USD_FEEDS = {
  [WETH]: ["0x71041dddad3595f9ced3dccfbe3d1f4b0a16bb70", "ETH / USD"],
  "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913": ["0x7e860098f58bbfc8648a4311b374b1d669a2bc6b", "USDC / USD"],
  "0x0b3e328455c4059eeb9e3f84b5543f74e24e7e1b": ["0xeaf310161c9ef7c813a14f8fef6fb271434019f7", "VIRTUAL / USD"],
  "0x940181a94a35a4569e4529a3cdfb74e38fd98631": ["0x4ec5970fc728c5f65ba413992cd5ff6fd70fcff0", "AERO / USD"],
  "0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf": ["0x07da0e54543a844a80abe69c8a12f22b3aa59f9d", "cbBTC / USD"],
  "0xcb585250f852c6c6bf90434ab21a00f02833a4af": ["0xeee1a9d5a0c36d99972c057cb959267e88ab9160", "CBXRP / USD"],
  "0xb2000000000000000000008501b13360000cb2ec": ["0x69e5bc4988a9af30ec827c5609c0d41028446ec0", "ZEC / USD"],
  "0xb20000000000000000000078ee7ce2fe4908108c": ["0x04689a41629776563e6822f76f2e57d148d28513", "Coinbase NVDA"],
  "0xb2000000000000000000002d0ba3164cc74f58b7": ["0x5bf49e0ffa937ce2fff033c739ad7c634c4d34f2", "Coinbase GOOGL"],
  "0xb2000000000000000000007b9fcbd005511acbd5": ["0x6a634b235903c4ad6376892180d6ff8612e3fa68", "Coinbase SPCX"],
  "0xb200000000000000000000d9192b6b456483c2e8": ["0x06a8e4b3abb3b7543d8396fb2b763d22820cb295", "Coinbase AMZN"],
  "0xb200000000000000000000ab99cfa739e253872b": ["0xeb10a6c9aa7e537aed766c08c35dae35b321b18c", "Coinbase MSFT"],
  "0xb200000000000000000000c2e324d24d7eecd1fb": ["0x787f13dea48db0897cbcdd985de77809d837f988", "Coinbase AAPL"],
  "0xb2000000000000000000008bc8786b856e61707c": ["0x6526ae6797a76123638b863aee4dd27ba4e4b27d", "Coinbase META"],
  // LISTED SINCE 29 OCTOBER 2026, added after launch: the same three feeds
  // this table held ahead of any listing, read back on live Base that night
  // (description() as written, decimals() 8, answering $143.41, $1,369.99 and
  // $401.65; read again at the re-pricing of 5 November, answering $129.35,
  // $810.42 and $343.54) and named again in
  // services/sharer/deploy/sharer.example.json.
  "0xb2000000000000000000004884b426556b92883d": ["0xb3ce282cd188b35da0e38d8bc7d58e33173d202a", "Coinbase MSTR"],
  "0xb200000000000000000000397293cb8cda9a10c5": ["0x388b0dc46c0fb05a74bee0994fa5b02c6fcca2ea", "Coinbase SNDK"],
  "0xb2000000000000000000001e800a7f5189430cd0": ["0xfaf869185383a24f8cb00e27bda6b63b9905dcb4", "Coinbase TSLA"],
  // Equities app.js names that no factory lists yet - priced if one ever does.
  "0xb200000000000000000000c85a31389d71f3ecfb": ["0x408e44f504a7371a345f03a73ddc96a4b48e8aa7", "Coinbase COIN"],
  "0xb20000000000000000000019f6e7c675b73c2e4d": ["0x0231cf2635d1e17bb5c2462cc7504ba1fbd61f33", "Coinbase CRCL"],
  "0xb2000000000000000000004aff16039ba04bdfbc": ["0xab657c39bac0d5886250d70849e2e3e008f2eecb", "Coinbase INTC"],
};

// SELECTORS ARE DERIVED, NOT PASTED - the rule app.js states: a mistyped
// constant is a call to a function that does not exist, and here that would
// quietly cost every card its dollars. Both pages load keccak.js first.
const utf8Hex = (s) =>
  Array.from(new TextEncoder().encode(s)).map((b) => b.toString(16).padStart(2, "0")).join("");
const sig = (s) => window.CurbKeccak.keccak256("0x" + utf8Hex(s)).slice(0, 10);
const SEL = {
  latestRoundData: sig("latestRoundData()"),
  getRoundData: sig("getRoundData(uint80)"),
  description: sig("description()"),
  decimals: sig("decimals()"),
};

// Flat words out of a static return - the same reading as abi.js words(), which
// the launches page does not load.
const WORD = 64;
function words(raw) {
  const h = (raw || "").replace(/^0x/, "");
  const out = [];
  for (let i = 0; i + WORD <= h.length; i += WORD) out.push(h.slice(i, i + WORD));
  return out;
}
const wordToBig = (w) => BigInt("0x" + w);

/// A FEED'S decimals() ANSWER: a uint8 in a word of its own - or null when the
/// answer is not one. AN EMPTY OR SHORT ANSWER IS NOT ZERO PLACES. It was read
/// as Number(null), which is 0, and a price of 8 places read at 0 is a hundred
/// million times too high: $2,200 shown as $220,000,000,000 (Codex, Sprint 2
/// review). Chainlink's feeds use 8 and 18; more than MAX_FEED_DECIMALS is not
/// a feed this file can price.
const MAX_FEED_DECIMALS = 36;
function feedDecimals(raw) {
  const w = words(typeof raw === "string" ? raw : "0x");
  if (w.length !== 1) return null;
  const d = wordToBig(w[0]);
  return d <= BigInt(MAX_FEED_DECIMALS) ? Number(d) : null;
}
/// A ROUND AS CHAINLINK RETURNS IT - (roundId, answer, startedAt, updatedAt,
/// answeredInRound), five words - read with its answer as the int256 it is.
/// null when the answer has fewer words than that.
function roundFrom(raw) {
  const w = words(typeof raw === "string" ? raw : "0x");
  if (w.length < 5) return null;
  return { id: wordToBig(w[0]), raw: BigInt.asIntN(256, wordToBig(w[1])), t: Number(wordToBig(w[3])) };
}
/// AN ANSWER THAT NAMES THE FEED BUT CANNOT BE PRICED IS A FAILED READ, not "no
/// feed": its decimals not a uint8, its round short, its time unset or its
/// answer not above zero. Thrown, so a caller asks again rather than keeping
/// the asset unpriced - or worse, priced - as if that were the feed's answer.
function usableFeed(decRaw, roundRaw, feed) {
  const dec = feedDecimals(decRaw);
  const latest = roundFrom(roundRaw);
  if (dec === null) throw new Error("the feed " + feed + " answered decimals() with no uint8");
  if (!latest || !(latest.t > 0) || latest.raw <= 0n) throw new Error("the feed " + feed + " answered no usable round");
  return { dec, latest };
}

/// A whole-unit float from an integer and its decimals, without going through
/// a Number that cannot hold the integer.
function toFloat(big, dec) {
  if (big === null || big === undefined) return NaN;
  const b = BigInt(big);
  const neg = b < 0n;
  const a = neg ? -b : b;
  const base = 10n ** BigInt(dec);
  const whole = Number(a / base);
  const frac = Number(a % base) / Number(base);
  return (neg ? -1 : 1) * (whole + frac);
}

/// THE FEED'S OWN NAME, read as UTF-8 by the site's one decoder (token-meta.js).
/// Without it nothing can be checked, and an unchecked feed is not used.
function decodeString(raw) {
  const Meta = window.CurbMeta || null;
  return Meta && Meta.decodeString ? Meta.decodeString(raw) : "";
}

/// One Chainlink feed's answer in dollars, with when it was given - or null
/// when the feed does not call itself `expect`. A feed that names itself and
/// answers nothing usable throws (usableFeed): that is a read to make again,
/// not an asset without a price.
/// ITS THREE READS ASKED TOGETHER, and the answer used only once the feed has
/// named itself: one after another they were three round trips before any
/// dollar figure, and the page showed the pair's own units meanwhile.
async function feedUsd(call, feed, expect) {
  const [descRaw, decRaw, roundRaw] = await Promise.all([
    call(feed, SEL.description), call(feed, SEL.decimals), call(feed, SEL.latestRoundData)]);
  const d = decodeString(descRaw);
  if (d.trim() !== expect) return null;
  const { dec, latest } = usableFeed(decRaw, roundRaw, feed);
  const value = toFloat(latest.raw, dec);
  if (!(isFinite(value) && value > 0)) throw new Error("the feed " + feed + " answered no usable price");
  return { value, updatedAt: latest.t };
}

/// DOLLARS PER WHOLE UNIT OF `quote`: { per, src, updatedAt, failed }, with per
/// null when nothing answered. `failed` says WHY it is null: true when a read
/// threw (a refused or rate-limited call - worth asking again soon), false when
/// every read answered and there is simply no dollar price (no feed, or a feed
/// that does not name itself - asking again changes nothing). A caller that
/// keeps answers must not keep a failed one as if it were the second kind.
/// The asset's own Chainlink feed first (USD_FEEDS).
/// Where it has none, or its feed does not name itself, and the caller passed
/// `inEth` - one whole unit of the asset in WETH wei, or null (app.js
/// quoteAssetInEth, the v3 legs the ETH route trades through) - the asset is
/// priced in WETH that way and the WETH in dollars by ETH / USD. A page that
/// cannot price that leg passes none, and the asset then has no dollar figure:
/// the page shows its own units rather than a guess.
///
/// ON ANY CHAIN THAT ANSWERS FOR THE FEED. It was Base and one fork's chain id
/// only, so a fork serving another id showed the pair's units (the owner's
/// report, on 84531); the description() check is what decides, not the id.
async function usdPerQuote({ call, quote, decimals, inEth }) {
  const key = String(quote || "").toLowerCase();
  let per = null;
  let src = "";
  let updatedAt = 0;
  let failed = false;
  const threw = () => { failed = true; return null; };
  try {
    const own = USD_FEEDS[key];
    const direct = own ? await feedUsd(call, own[0], own[1]).catch(threw) : null;
    if (direct) {
      per = direct.value;
      src = own[1] + " (Chainlink)";
      updatedAt = direct.updatedAt;
    } else if (key !== WETH && typeof inEth === "function") {
      const eth = await feedUsd(call, ...USD_FEEDS[WETH]).catch(threw);
      const wei = eth ? await Promise.resolve().then(() => inEth(quote, decimals)).catch(threw) : null;
      if (eth && wei) {
        per = toFloat(wei, 18) * eth.value;
        src = "its Uniswap v3 market in WETH, and ETH / USD (Chainlink)";
        updatedAt = eth.updatedAt;
        failed = false;
      }
    }
  } catch { per = null; failed = true; }
  return { per, src, updatedAt, failed: per === null && failed };
}

// ------------------------------------------------------------- the feeds' past
//
// WHAT A FEED SAID BEFORE NOW, READ FROM THE FEED ITSELF. A Chainlink feed keeps
// every answer it gave as a round: getRoundData(id) is that answer and when it
// was given. An id is the phase in its top 16 bits and the round's number within
// the phase below them, counted from 1 and given in time order - so the round in
// force at any moment is found by searching the numbers, and nothing but the
// chain is asked. Only the phase the feed is in now is read: a phase starts its
// numbers again under another aggregator, and a window that reaches back past
// the phase's first round says where its line starts instead (`partial`).
// Measured on live Base, 19 December 2026: every feed USD_FEEDS lists answered
// getRoundData for rounds 1, 10 and 100 back from its latest.
//
// EVERY POINT IS A ROUND AS THE FEED STATES IT - its id, its answer in the
// feed's own integer and its time - so any point on a chart drawn from this can
// be held against getRoundData on chain, digit for digit.
const PHASE_SHIFT = 64n;
const IN_PHASE = (1n << PHASE_SHIFT) - 1n;
const SEARCH_WIDTH = 7;          // rounds read at once per step of the search
const MAX_POINTS = 240;

/// One round: { id, raw, t } - or null when the feed holds no such round, which
/// it says by reverting. ANYTHING ELSE IS NOT AN ANSWER: a refused or rate-
/// limited request, or a reply with no result in it (a public endpoint answers
/// its limit with a body that carries neither), is asked again twice after a
/// pause and then thrown - never taken for a round that does not exist, which
/// would bend a search or drop a point without a word.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isRevertError = (e) => !!e && (e.code === 3 || /execution reverted|revert/i.test(String(e.message || "")));
async function roundOf(call, feed, id) {
  const data = SEL.getRoundData + id.toString(16).padStart(64, "0");
  let last = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(400 * attempt);
    let raw;
    try { raw = await call(feed, data); }
    catch (e) { if (isRevertError(e)) return null; last = e; continue; }
    const r = roundFrom(raw);
    if (!r) { last = new Error("no answer for round " + id); continue; }
    return r.t > 0 ? { id, raw: r.raw, t: r.t } : null;
  }
  throw last || new Error("no answer for round " + id);
}

/// THE FEED FOR `quote`, checked as feedUsd checks it: { feed, name, dec, latest }
/// with the latest round, or null when there is no feed that names itself. A
/// feed that names itself and answers nothing usable throws (usableFeed).
async function feedNow(call, quote) {
  const own = USD_FEEDS[String(quote || "").toLowerCase()];
  if (!own) return null;
  const [descRaw, decRaw, roundRaw] = await Promise.all([
    call(own[0], SEL.description), call(own[0], SEL.decimals), call(own[0], SEL.latestRoundData)]);
  if (decodeString(descRaw).trim() !== own[1]) return null;
  const { dec, latest } = usableFeed(decRaw, roundRaw, own[0]);
  return { feed: own[0], name: own[1], dec, latest };
}

/// THE ROUND IN FORCE AT `at`: the last one given at or before it, within the
/// feed's present phase. { round, partial } - partial when the phase's first
/// round came after `at`, and then round is that first round.
async function roundAtTime(call, f, at) {
  const phase = f.latest.id >> PHASE_SHIFT;
  const idOf = (n) => (phase << PHASE_SHIFT) | n;
  let hiN = f.latest.id & IN_PHASE;
  if (f.latest.t <= at) return { round: f.latest, partial: false };
  const first = await roundOf(call, f.feed, idOf(1n));
  if (!first) throw new Error("the feed's first round could not be read");
  if (first.t > at) return { round: first, partial: true };
  // t(lo) <= at < t(hi), narrowed SEARCH_WIDTH + 1 ways a step.
  let lo = first;
  let loN = 1n;
  while (hiN - loN > 1n) {
    const span = hiN - loN;
    const step = span / BigInt(SEARCH_WIDTH + 1) || 1n;
    const ns = [];
    for (let k = 1n; k <= BigInt(SEARCH_WIDTH); k++) {
      const n = loN + step * k;
      if (n >= hiN) break;
      if (!ns.length || ns[ns.length - 1] !== n) ns.push(n);
    }
    const got = await Promise.all(ns.map((n) => roundOf(call, f.feed, idOf(n))));
    for (let i = 0; i < ns.length; i++) {
      const r = got[i];
      if (!r) throw new Error("round " + ns[i] + " of the feed could not be read");
      if (r.t <= at) { lo = r; loN = ns[i]; }
      else { hiN = ns[i]; break; }
    }
  }
  return { round: lo, partial: false };
}

/// A FEED'S LINE FROM `from` TO NOW: { name, dec, points: [{ id, raw, t, v }],
/// start, partial, now } or null where the asset has no feed that names itself.
/// The first point is the round in force at `from` (its own time may be
/// earlier: it is what the price WAS then); the last is the latest round; the
/// rounds between are spread evenly over the round numbers, at most `points`
/// of them in all. `start` is the round at `from` and `now` the latest, so a
/// change over the window is now.v / start.v - 1 of two real rounds.
async function feedHistory({ call, quote, from, points = 60 }) {
  const f = await feedNow(call, quote);
  if (!f) return null;
  const at = await roundAtTime(call, f, from);
  const phase = f.latest.id >> PHASE_SHIFT;
  const a = at.round.id & IN_PHASE;
  const b = f.latest.id & IN_PHASE;
  const want = Math.max(2, Math.min(MAX_POINTS, points | 0));
  const ns = new Set([a, b]);
  const span = b - a;
  if (span > 1n) {
    const n = BigInt(Math.min(want - 2, Number(span - 1n)));
    for (let k = 1n; k <= n; k++) ns.add(a + (span * k) / (n + 1n));
  }
  const ids = [...ns].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)).map((n) => (phase << PHASE_SHIFT) | n);
  const known = new Map([[at.round.id, at.round], [f.latest.id, f.latest]]);
  const rounds = await Promise.all(ids.map((id) => known.get(id) || roundOf(call, f.feed, id)));
  const pts = rounds.filter(Boolean).map((r) => ({ id: r.id, raw: r.raw, t: r.t, v: toFloat(r.raw, f.dec) }))
    .filter((p) => isFinite(p.v) && p.v > 0);
  if (pts.length < 2) throw new Error("the feed's rounds could not be read");
  return { name: f.name, dec: f.dec, points: pts, start: pts[0], now: pts[pts.length - 1], partial: at.partial, from };
}

/// THE CHANGE OF A FEED OVER THE `seconds` BEFORE `now` (the chain's clock,
/// unix seconds; the browser's when not given): { change, start, now, partial }
/// with change a fraction, 0.05 for +5% - or null with no feed. Two rounds read
/// on chain, nothing estimated: the latest, and the one in force at now - seconds.
async function feedChange({ call, quote, seconds, now }) {
  const f = await feedNow(call, quote);
  if (!f) return null;
  const clock = Number.isFinite(now) && now > 0 ? now : Math.floor(Date.now() / 1000);
  const at = await roundAtTime(call, f, clock - seconds);
  const v0 = toFloat(at.round.raw, f.dec);
  const v1 = toFloat(f.latest.raw, f.dec);
  // A ROUND AT OR BELOW ZERO IS NOT A PRICE TO MEASURE FROM: a failed read, not "no feed".
  if (!(v0 > 0) || !(v1 > 0)) throw new Error("the feed " + f.feed + " answered a round with no usable price");
  return { change: v1 / v0 - 1, start: { ...at.round, v: v0 }, now: { ...f.latest, v: v1 }, partial: at.partial, name: f.name };
}

window.CurbPrices = { USD_FEEDS, WETH, feedUsd, usdPerQuote, toFloat, feedNow, roundAtTime, feedHistory, feedChange,
  feedDecimals, MAX_FEED_DECIMALS };

})();
