// THE MARKETS: /markets and /markets/<symbol>.
//
// Every asset a launch can be paired with, as /agents/deployment.json lists it
// and config.js offers it, and for each: its dollar price and its past from its
// own Chainlink feed (prices.js feedChange, feedHistory), how many launches are
// paired with it and how many graduated, the liquidity they hold, and the volume
// they traded.
//
// WHERE EACH NUMBER COMES FROM, AND WHAT IS SHOWN WHEN IT CANNOT BE READ:
//   price, change, chart  the asset's Chainlink feed, round by round. No feed,
//                         or one that does not name itself: "—".
//   launches, graduated   the registry, read whole through the lens on this
//                         visit - every launch, counted per asset. Exact, so an
//                         asset with none says 0 and "Be the first". A registry
//                         that could not be read whole says "—", never 0.
//   liquidity             the same read: what each bonding curve holds of the
//                         asset (its real reserve, not the phantom), plus the
//                         asset's side of each graduated launch's LOCKED
//                         POSITION at the pool's price - that position's own
//                         liquidity between its own ticks, read off its lock
//                         (lockedPosition). Not the pool's active liquidity:
//                         anyone may add a position to a graduated pool, and a
//                         narrow one multiplied what was counted (Codex,
//                         Sprint 2 review). Others' positions are not counted.
//                         One position unread: "—".
//   volume                stats.json, as the site's index last wrote it: what
//                         crossed every curve and pool in the asset, valued at
//                         the asset's price NOW - not each trade's own - as
//                         the notes say. Shown for an asset only when the file
//                         counts as many of its launches as the registry holds
//                         on this visit; a launch the index has not counted yet
//                         makes it "—", never a stale figure or "$0" (the
//                         lesson of 19 December 2026). An asset with no launch
//                         at all has none: "$0".
//
// ONLY ON THE SITE'S OWN ENDPOINT AND CHAIN, as the launches page reads its
// asset strip: deployment.json describes that deployment and no other. Display
// only - nothing is sent from this page.
(function () {
"use strict";

const $ = (id) => document.getElementById(id);
const P = window.CurbPrices;
const K = window.CurbKeccak;
const Meta = window.CurbMeta || null;
if (!P || !K || !P.feedHistory) return;

const utf8Hex = (s) => Array.from(new TextEncoder().encode(s)).map((b) => b.toString(16).padStart(2, "0")).join("");
const sig = (s) => K.keccak256("0x" + utf8Hex(s)).slice(0, 10);
const SIGS = {
  registry: sig("registry()"),
  launchCount: sig("launchCount()"),
  launchPage: sig("launchPage(uint256,uint256)"),
  symbol: sig("symbol()"),
  name: sig("name()"),
  getSlot0: sig("getSlot0(bytes32)"),
  graduator: sig("graduator()"),
  lockOf: sig("lockOf(address)"),
  tokenId: sig("tokenId()"),
  positionManager: sig("positionManager()"),
  getPositionLiquidity: sig("getPositionLiquidity(uint256)"),
  positionInfo: sig("positionInfo(uint256)"),
};
/// UNISWAP V4'S StateView ON BASE (app.js STATE_VIEW, browse.js STATE_VIEW).
const STATE_VIEW = "0xa3c0c9b65bad0b08107aa264b0f3db444b867a71";
const STATUS = { SELLING: 1, WAITING: 2, GRADUATED: 3 };
const WORD = 64;
const LENS_PAGE = 50;
/// MORE LAUNCHES THAN THIS ARE NOT READ ONE BY ONE ON A VISIT: past it the
/// counts and the liquidity say "—" and why, rather than a part of them.
const MAX_LAUNCHES = 2000;
const LIST_SHOWN = 50;
const DAY = 86400;
const SPARK_POINTS = 28;
const CHART_POINTS = 90;
const STATS_SCHEMA = "curb.stats/1";
const Q96 = 1n << 96n;
const Q192 = 1n << 192n;

// ------------------------------------------------------------------ transport

let rpcId = 0;
const rpcHeaders = (url) => (window.CurbMulti && window.CurbMulti.headers ? window.CurbMulti.headers(url)
  : { "content-type": "application/json" });
async function rpcSend(url, method, params) {
  const res = await fetch(url, { method: "POST", headers: rpcHeaders(url),
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
  let body;
  try { body = await res.json(); } catch { throw new Error("the endpoint answered HTTP " + res.status + " with no JSON"); }
  if (body && body.error) {
    const e = new Error(body.error.message || JSON.stringify(body.error));
    e.code = body.error.code;
    e.data = body.error.data;
    throw e;
  }
  // A BODY WITH NO RESULT IS NOT AN ANSWER (a public endpoint's rate limit).
  if (!body || !("result" in body)) throw new Error("the endpoint answered HTTP " + res.status + " without a result");
  return body.result;
}
async function rpcAt(url, method, params) {
  const M = window.CurbMulti;
  if (method === "eth_chainId" && M && M.chainId) return M.chainId(url, () => rpcSend(url, method, params));
  return rpcSend(url, method, params);
}
/// A read at "latest", gathered with the reads made at the same moment on the
/// site's own endpoint (multicall.js); a revert is thrown as one.
function callAt(url, to, data) {
  const M = window.CurbMulti;
  if (!M || !M.on(url)) return rpcAt(url, "eth_call", [{ to, data }, "latest"]);
  return M.call(url, to, data, () => rpcAt(url, "eth_call", [{ to, data }, "latest"])).then((r) => {
    if (r.ok) return r.data;
    throw Object.assign(new Error("execution reverted"), { code: 3, data: r.data });
  });
}
const call = (to, data) => callAt(S.rpc, to, data);

// ------------------------------------------------------------------- decoding

const wordAt = (hex, i) => hex.slice(i * WORD, (i + 1) * WORD);
const numAt = (hex, i) => BigInt("0x" + (wordAt(hex, i) || "0"));
const addrAt = (hex, i) => "0x" + wordAt(hex, i).slice(24);
const pad = (v) => BigInt(v).toString(16).padStart(WORD, "0");
const MIN_VIEW_WORDS = 14;

/// A lens launchPage answer as records (browse.js decodeLaunchPage reads the
/// same answer the same way; the record's length is read off the answer).
function decodeLaunchPage(raw) {
  const hex = (raw || "0x").replace(/^0x/, "");
  if (hex.length < WORD * 2) return [];
  const tokensAt = Number(numAt(hex, 0)) * 2 / WORD;
  const viewsAt = Number(numAt(hex, 1)) * 2 / WORD;
  const n = Number(numAt(hex, tokensAt));
  const m = Number(numAt(hex, viewsAt));
  if (n !== m) throw new Error("the page returned " + n + " tokens and " + m + " states");
  if (n === 0) return [];
  if (hex.length % WORD !== 0) throw new Error("the page's answer is not a whole number of words");
  const rest = hex.length / WORD - viewsAt - 1;
  if (rest % n !== 0) throw new Error("the page's records do not divide its words evenly");
  const stride = rest / n;
  if (stride < MIN_VIEW_WORDS) throw new Error("the page's records are shorter than a LaunchView");
  const out = [];
  for (let i = 0; i < n; i++) {
    const b = viewsAt + 1 + i * stride;
    out.push({
      token: addrAt(hex, tokensAt + 1 + i).toLowerCase(),
      status: Number(numAt(hex, b)),
      curve: addrAt(hex, b + 1).toLowerCase(),
      quote: addrAt(hex, b + 2).toLowerCase(),
      quoteReserve: numAt(hex, b + 4),
      tokenReserve: numAt(hex, b + 5),
      realQuoteReserve: numAt(hex, b + 6),
      graduationThreshold: numAt(hex, b + 7),
      totalSupply: numAt(hex, b + 8),
      // keccak256(abi.encode(poolKey)): the five static words as they stand.
      poolId: K.keccak256("0x" + hex.slice((b + 9) * WORD, (b + 14) * WORD)),
      currency0: addrAt(hex, b + 9).toLowerCase(),
    });
  }
  return out;
}

// ------------------------------------------------------------------- numbers

const toFloat = P.toFloat;
/// A dollar amount in a few characters: $1.24M, $12.3K, $812.40, $0.0412.
function usd(x) {
  if (x === null || x === undefined || !isFinite(x)) return "—";
  if (x === 0) return "$0";
  const a = Math.abs(x);
  if (a >= 1e9) return "$" + (x / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return "$" + (x / 1e6).toFixed(2) + "M";
  if (a >= 1e4) return "$" + (x / 1e3).toFixed(1) + "K";
  if (a >= 1) return "$" + x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return "$" + Number(x.toPrecision(3)).toString();
}
/// AN ASSET'S PRICE, to the cent above a dollar and to four figures below it.
function priceText(x) {
  if (!isFinite(x) || x <= 0) return "—";
  if (x >= 1) return "$" + x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return "$" + Number(x.toPrecision(4)).toString();
}
const pct = (c) => (c >= 0 ? "+" : "−") + Math.abs(c * 100).toFixed(2) + "%";
const utc = (t) => new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";
const dayText = (t) => new Date(t * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
/// "4m ago", "3h ago", "2d ago" - how long since a round was given.
function ago(s) {
  if (!Number.isFinite(s)) return "";
  if (s < 90) return "just now";
  if (s < 5400) return Math.round(s / 60) + "m ago";
  if (s < 129600) return Math.round(s / 3600) + "h ago";
  return Math.round(s / 86400) + "d ago";
}
const short = (a) => a.slice(0, 6) + "…" + a.slice(-4);
const display = (a) => a.display || (a.symbol === "WETH" ? "ETH" : a.symbol);
const carry = (h) => (window.CurbBar && window.CurbBar.withConfig ? window.CurbBar.withConfig(h) : h);

/// The asset's logo file, as browse.js and app.js name them.
const ASSET_VERSION = "4";
const ASSET_FILE = { cbhype: "cbhype.png", cbmega: "cbmega.png" };
function assetLogo(sym) {
  const k = String(sym || "").toLowerCase();
  if (!/^[a-z0-9]{1,16}$/.test(k)) return "";
  return "/assets/" + (ASSET_FILE[k] || k + ".svg") + "?v=" + ASSET_VERSION;
}
function hueOf(address) {
  let h = 0;
  for (let i = 2; i < address.length; i++) h = (h * 31 + address.charCodeAt(i)) >>> 0;
  return "hsl(" + (h % 360) + " 58% 42%)";
}
function logoEl(box, a) {
  box.replaceChildren();
  box.setAttribute("aria-hidden", "true");
  box.style.background = hueOf(a.token);
  box.textContent = display(a).slice(0, 2).toUpperCase();
  const src = assetLogo(a.symbol);
  if (!src) return;
  const img = document.createElement("img");
  img.alt = "";
  img.addEventListener("error", () => img.remove());
  img.src = src;
  box.appendChild(img);
}
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

// ----------------------------------------------------------------------- state

const S = {
  rpc: "", lens: "", site: null, own: false,
  assets: [],
  kind: "all",
  asset: null,          // the asset on screen in the asset view
  days: 7,
  now: 0,               // the chain's clock: the latest block's timestamp
  chain: null,          // { total, rows } read whole, { error, total } when not; null while reading
  stats: undefined,     // stats.json, null when it could not be read; undefined while reading
  counted: null,        // checked.json's `counted`: how far stats.json's figures hold
  feeds: new Map(),     // token -> feedChange's answer | { error } | null (no feed)
  sparks: new Map(),    // token -> feedHistory's answer | { error } | null
  hist: new Map(),      // token|days -> feedHistory's answer | { error } | null
  chart: null,          // the points the chart on screen was drawn from
  names: new Map(),     // launch token -> { sym, name }
};

// ------------------------------------------------------------------- reading

/// The assets this deployment offers: deployment.json's list, held to what
/// config.js names (browse.js readAssets keeps the same ones).
async function readAssets() {
  const res = await fetch("/agents/deployment.json", { signal: AbortSignal.timeout(10000) });
  const d = res.ok ? await res.json() : null;
  if (!d || d.chainId !== S.site.chainId || !Array.isArray(d.assets) || d.assets.length > 64) return [];
  const addr = (s) => typeof s === "string" && /^0x[0-9a-fA-F]{40}$/.test(s);
  const listed = (S.site.factories || []).map((f) => String(f).toLowerCase());
  const hidden = (S.site.hiddenFactories || []).map((f) => String(f).toLowerCase());
  return d.assets.filter((a) => a && ["symbol", "kind", "token", "factory"].every((k) => typeof a[k] === "string") &&
    /^[A-Za-z0-9]{1,12}$/.test(a.symbol) && (a.kind === "coin" || a.kind === "stock") && addr(a.token) && addr(a.factory) &&
    Number.isInteger(a.decimals) && a.decimals >= 0 && a.decimals <= 36 &&
    a.hidden !== true && listed.includes(a.factory.toLowerCase()) && !hidden.includes(a.factory.toLowerCase()))
    .map((a) => ({
      symbol: a.symbol, kind: a.kind, token: a.token.toLowerCase(), factory: a.factory.toLowerCase(), decimals: a.decimals,
      display: typeof a.display === "string" && /^[A-Za-z0-9]{1,12}$/.test(a.display) ? a.display : "",
      marketHours: !!(a.usdFeed && a.usdFeed.marketHours),
    }));
}

/// EVERY LAUNCH THE REGISTRY HOLDS, through the lens, and each graduated one's
/// pool. { total, rows } - or { error, total } and nothing partial.
async function readChain() {
  try {
    const regRaw = await call(S.lens, SIGS.registry);
    if (!regRaw || regRaw === "0x") throw new Error("no lens answered at " + S.lens);
    const registry = "0x" + regRaw.replace(/^0x/, "").slice(24);
    const total = Number(BigInt(await call(registry, SIGS.launchCount)));
    if (!Number.isSafeInteger(total) || total < 0) throw new Error("the registry's launch count could not be read");
    if (total > MAX_LAUNCHES) {
      return { total, error: "The registry holds " + total.toLocaleString("en-US") + " launches, more than the " +
        MAX_LAUNCHES.toLocaleString("en-US") + " this page reads on one visit." };
    }
    const starts = [];
    for (let s = 0; s < total; s += LENS_PAGE) starts.push(s);
    const pages = await Promise.all(starts.map(async (start) => {
      const count = Math.min(LENS_PAGE, total - start);
      const page = decodeLaunchPage(await call(S.lens, SIGS.launchPage + pad(start) + pad(count)));
      // A SHORT PAGE IS A GAP (browse.js loadPage): nothing is counted from it.
      if (page.length !== count) throw new Error("the lens returned " + page.length + " launches for a page of " + count);
      page.forEach((v, i) => { v.index = start + i; });
      return page;
    }));
    const rows = pages.flat();
    const grads = rows.filter((v) => v.status === STATUS.GRADUATED);
    let graduator = null;
    if (grads.length) graduator = await call(S.lens, SIGS.graduator).then(oneAddress, () => null);
    await Promise.all(grads.map(async (v) => {
      try { v.pool = await lockedPosition(graduator, v); } catch { v.pool = { error: true }; }
    }));
    // WHAT THE SITE NO LONGER SHOWS (config.js hiddenLaunches, hiddenFactories)
    // is counted - it is on chain - and left out of the list.
    const inc = window.CurbBar && window.CurbBar.incident;
    if (inc && inc.any()) {
      const off = await Promise.all(rows.map((v) => inc.launchHidden(S.rpc, { token: v.token, curve: v.curve })));
      rows.forEach((v, i) => { v.hidden = !!off[i]; });
    }
    return { total, rows };
  } catch (e) {
    return { total: null, error: "The launches could not be read just now (" + String((e && e.message) || e).slice(0, 120) + ")." };
  }
}

/// One address out of a one-word answer; throws on anything else.
function oneAddress(raw) {
  const h = String(raw || "").replace(/^0x/, "");
  if (h.length !== WORD || !/^0{24}/.test(h)) throw new Error("not an address");
  return "0x" + h.slice(24).toLowerCase();
}
/// THE GRADUATION POSITION OF ONE GRADUATED LAUNCH, as its lock holds it:
/// { sqrt, liquidity, tickLower, tickUpper } - the pool's price now, and the
/// position's own liquidity and ticks from the position manager. The lock is
/// the graduator's record (lockOf), the token id and the manager the lock's
/// own; the position is held to the launch's pool by the pool id PositionInfo
/// carries. Anything missing or not matching throws, and the asset's
/// liquidity is then "—".
async function lockedPosition(graduator, v) {
  if (!graduator) throw new Error("the lens named no graduator");
  const [lockRaw, slot] = await Promise.all([call(graduator, SIGS.lockOf + pad(v.token)),
    call(STATE_VIEW, SIGS.getSlot0 + v.poolId.slice(2))]);
  const lock = oneAddress(lockRaw);
  if (/^0x0{40}$/.test(lock)) throw new Error("no lock recorded");
  const sh = String(slot || "0x").replace(/^0x/, "");
  if (sh.length < WORD) throw new Error("no pool state");
  const [pmRaw, idRaw] = await Promise.all([call(lock, SIGS.positionManager), call(lock, SIGS.tokenId)]);
  const pm = oneAddress(pmRaw);
  const ih = String(idRaw || "0x").replace(/^0x/, "");
  if (ih.length !== WORD) throw new Error("no token id");
  const id = numAt(ih, 0);
  const [liqRaw, infoRaw] = await Promise.all([call(pm, SIGS.getPositionLiquidity + pad(id)), call(pm, SIGS.positionInfo + pad(id))]);
  const lh = String(liqRaw || "0x").replace(/^0x/, ""), fh = String(infoRaw || "0x").replace(/^0x/, "");
  if (lh.length !== WORD || fh.length !== WORD) throw new Error("no position");
  const info = numAt(fh, 0);
  // PositionInfo: | 200 bits of the pool id | 24 tickUpper | 24 tickLower | 8 |.
  if ((info >> 56n) !== (BigInt(v.poolId) >> 56n)) throw new Error("the lock's position is in another pool");
  return { sqrt: numAt(sh, 0), liquidity: numAt(lh, 0), ...ticksOf(info) };
}

/// HOW FAR stats.json IS COUNTED (checked.json `counted`), or null. stats.json
/// is written only when a number changes, so its own block says when something
/// last happened, not how recently the index looked: checked.json, which moves
/// on every run, says that.
async function readCounted() {
  try {
    const res = await fetch("/sharing/" + S.site.chainId + "/history/checked.json", { signal: AbortSignal.timeout(10000) });
    const j = res.ok ? await res.json() : null;
    const c = j && j.schema === "curb.history-checked/1" && j.chainId === S.site.chainId ? j.counted : null;
    return c && Number.isSafeInteger(c.stats) && Number.isSafeInteger(c.to) ? c : null;
  } catch { return null; }
}
/// The index's words on its own freshness, after VOLUME_WORDS. ONLY FOR THE
/// VERSION OF stats.json THIS PAGE HOLDS (counted.stats): the two are fetched and
/// cached apart, and a newer checked.json says nothing of older figures.
function indexWords() {
  const g = S.stats.generatedAt || {}, c = S.counted;
  if (!Number.isSafeInteger(g.block)) return "";
  const block = (n) => "block " + n.toLocaleString("en-US");
  return " The index's figures last changed at " + block(g.block) + (Number.isSafeInteger(g.timestamp) ? " (" + utc(g.timestamp) + ")" : "") +
    (c && c.stats === g.block && c.to > g.block ? ", and hold up to " + block(c.to) + ", which it last counted to" : "") + ".";
}

async function readStats() {
  try {
    const res = await fetch("/sharing/" + S.site.chainId + "/stats.json", { signal: AbortSignal.timeout(10000) });
    const j = res.ok ? await res.json() : null;
    return j && j.schema === STATS_SCHEMA && j.chainId === S.site.chainId && j.launches && typeof j.launches === "object" &&
      !Array.isArray(j.launches) && j.totals && typeof j.totals === "object" && !Array.isArray(j.totals) ? j : null;
  } catch { return null; }
}

// ----------------------------------------------------------------- per asset

/// What the registry holds for one asset: { count, grad, liq, rows } in raw
/// units of the asset, liq null when a graduated pool could not be read - or
/// null while the registry is read, or when it could not be read whole.
function onChain(a) {
  if (!S.chain || S.chain.error) return null;
  const rows = S.chain.rows.filter((v) => v.quote === a.token);
  let liq = 0n;
  let known = true;
  let grad = 0;
  for (const v of rows) {
    if (v.status === STATUS.GRADUATED) {
      grad++;
      const q = poolQuote(v);
      if (q === null) known = false; else liq += q;
    } else if (v.status === STATUS.SELLING || v.status === STATUS.WAITING) {
      liq += v.realQuoteReserve;
    }
  }
  return { count: rows.length, grad, liq: known ? liq : null, rows };
}

// ------------------------------------------------- Uniswap v4's arithmetic
// sharing.js's, the same lines: TickMath.getSqrtPriceAtTick and what a
// position's liquidity is worth between its ticks, rounded down as a removal
// pays it. studio.spec holds this page's figure against a removal of the
// locked position made on the fork.
const MAX_U256 = (1n << 256n) - 1n;
const TICK_FACTORS = [
  [0x2n, 0xfff97272373d413259a46990580e213an], [0x4n, 0xfff2e50f5f656932ef12357cf3c7fdccn],
  [0x8n, 0xffe5caca7e10e4e61c3624eaa0941cd0n], [0x10n, 0xffcb9843d60f6159c9db58835c926644n],
  [0x20n, 0xff973b41fa98c081472e6896dfb254c0n], [0x40n, 0xff2ea16466c96a3843ec78b326b52861n],
  [0x80n, 0xfe5dee046a99a2a811c461f1969c3053n], [0x100n, 0xfcbe86c7900a88aedcffc83b479aa3a4n],
  [0x200n, 0xf987a7253ac413176f2b074cf7815e54n], [0x400n, 0xf3392b0822b70005940c7a398e4b70f3n],
  [0x800n, 0xe7159475a2c29b7443b29c7fa6e889d9n], [0x1000n, 0xd097f3bdfd2022b8845ad8f792aa5825n],
  [0x2000n, 0xa9f746462d870fdf8a65dc1f90e061e5n], [0x4000n, 0x70d869a156d2a1b890bb3df62baf32f7n],
  [0x8000n, 0x31be135f97d08fd981231505542fcfa6n], [0x10000n, 0x9aa508b5b7a84e1c677de54f3e99bc9n],
  [0x20000n, 0x5d6af8dedb81196699c329225ee604n], [0x40000n, 0x2216e584f5fa1ea926041bedfe98n],
  [0x80000n, 0x48a170391f7dc42444e8fa2n],
];
function sqrtAtTick(tick) {
  const t = BigInt(tick);
  const abs = t < 0n ? -t : t;
  if (abs > 887272n) throw new Error("tick out of range");
  let ratio = (abs & 1n) !== 0n ? 0xfffcb933bd6fad37aa2d162d1a594001n : 0x100000000000000000000000000000000n;
  for (const [bit, f] of TICK_FACTORS) if ((abs & bit) !== 0n) ratio = (ratio * f) >> 128n;
  if (t > 0n) ratio = MAX_U256 / ratio;
  return (ratio >> 32n) + (ratio % (1n << 32n) === 0n ? 0n : 1n);
}
function amountsFor(liquidity, sqrtP, tickLower, tickUpper) {
  let sa = sqrtAtTick(tickLower), sb = sqrtAtTick(tickUpper);
  if (sa > sb) [sa, sb] = [sb, sa];
  const L = BigInt(liquidity);
  const a0 = (lo, hi) => ((L * Q96 * (hi - lo)) / hi) / lo;
  const a1 = (lo, hi) => (L * (hi - lo)) / Q96;
  if (sqrtP <= sa) return { amount0: a0(sa, sb), amount1: 0n };
  if (sqrtP >= sb) return { amount0: 0n, amount1: a1(sa, sb) };
  return { amount0: a0(sqrtP, sb), amount1: a1(sa, sqrtP) };
}
function ticksOf(info) {
  const x = BigInt(info);
  const s24 = (n0) => { const n = n0 & 0xffffffn; return Number(n >= 0x800000n ? n - 0x1000000n : n); };
  return { tickLower: s24(x >> 8n), tickUpper: s24(x >> 32n) };
}

/// THE ASSET'S SIDE OF A GRADUATED LAUNCH'S LOCKED POSITION at the pool's
/// price now, in raw units; null when unread.
function poolQuote(v) {
  if (!v.pool || v.pool.error) return null;
  const { sqrt, liquidity, tickLower, tickUpper } = v.pool;
  if (liquidity === 0n) return 0n;
  if (!(sqrt > 0n)) return null;
  const amt = amountsFor(liquidity, sqrt, tickLower, tickUpper);
  return v.currency0 === v.quote ? amt.amount0 : amt.amount1;
}

/// THE ASSET'S VOLUME, curve and pool, in its raw units - or null where it is
/// not known (see the head of this file): the file must count exactly the
/// launches the registry holds for this asset.
function volumeOf(a) {
  const j = S.stats;
  const c = onChain(a);
  if (!j || !c) return null;
  if (!Object.prototype.hasOwnProperty.call(j.totals, a.token)) return c.count === 0 ? 0n : null;
  const t = j.totals[a.token];
  const whole = (s) => typeof s === "string" && /^(0|[1-9][0-9]*)$/.test(s);
  if (!t || t.decimals !== a.decimals || !whole(t.curveVolume) || !whole(t.poolVolume)) return null;
  if (t.launches !== c.count) return null;
  return BigInt(t.curveVolume) + BigInt(t.poolVolume);
}

const priceOf = (a) => {
  const f = S.feeds.get(a.token);
  return f && !f.error && f.now && f.now.v > 0 ? f.now.v : null;
};
const inUsd = (a, raw) => {
  const p = priceOf(a);
  return raw === null || raw === undefined || p === null ? null : toFloat(raw, a.decimals) * p;
};

// ------------------------------------------------------------------- drawing

function sparkSvg(h) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "mkSpark");
  svg.setAttribute("viewBox", "0 0 100 40");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(NS, "path");
  path.setAttribute("class", "l");
  if (!h || h.error || !h.points || h.points.length < 2) {
    path.setAttribute("d", "M0 20 L100 20");
    path.setAttribute("class", "l flat");
    svg.append(path);
    return svg;
  }
  const pts = h.points;
  const t0 = Math.max(h.from, pts[0].t), t1 = Math.max(pts[pts.length - 1].t, t0 + 1);
  let y0 = Math.min(...pts.map((p) => p.v)), y1 = Math.max(...pts.map((p) => p.v));
  if (y1 === y0) { y1 = y0 * 1.01; y0 = y0 * 0.99; }
  const X = (t) => ((Math.max(t, t0) - t0) / (t1 - t0)) * 100;
  const Y = (v) => 36 - ((v - y0) / (y1 - y0)) * 32;
  path.setAttribute("d", pts.map((p, i) => (i ? "L" : "M") + X(p.t).toFixed(2) + " " + Y(p.v).toFixed(2)).join(" "));
  path.setAttribute("stroke", pts[pts.length - 1].v >= pts[0].v ? "var(--good)" : "var(--bad)");
  svg.append(path);
  return svg;
}

function changeSpan(span, a) {
  const f = S.feeds.get(a.token);
  span.className = "num";
  span.removeAttribute("data-from-round");
  span.removeAttribute("data-to-round");
  if (f === undefined) { span.textContent = "…"; span.title = "Reading the feed."; return; }
  if (!f || f.error) { span.textContent = "—"; span.title = f && f.error ? "The feed could not be read just now; it is asked again shortly." : "No Chainlink feed."; return; }
  // A FEED WHOSE PRESENT PHASE BEGAN WITHIN THE DAY HAS NO 24-HOUR CHANGE: its
  // first round is all there is to measure from, and a change over two and a
  // half hours was labelled "24h" (Codex, Sprint 2 review). The token page
  // hides it the same way.
  if (f.partial) {
    span.textContent = "—";
    span.title = "No 24-hour change: the feed's present phase began " + utc(f.start.t) + ", less than a day ago.";
    span.dataset.partial = "true";
    return;
  }
  delete span.dataset.partial;
  span.textContent = pct(f.change) + " 24h";
  span.classList.add(f.change >= 0 ? "up" : "down");
  span.dataset.fromRound = f.start.id.toString();
  span.dataset.toRound = f.now.id.toString();
  span.title = "From " + priceText(f.start.v) + " (round given " + utc(f.start.t) + ") to " + priceText(f.now.v) +
    " (round given " + utc(f.now.t) + ").";
}

function figure(dl, label, text, title, key) {
  const d = el("div");
  const dt = el("dt", "", label);
  const dd = el("dd", "num", text);
  if (title) dd.title = title;
  if (key) dd.dataset.k = key;
  d.append(dt, dd);
  dl.append(d);
}

function launchLink(a, n) {
  const go = el("a", "mkGo" + (n === 0 ? " mkFirst" : ""), n === 0 ? "Be the first →" : "Launch on " + display(a) + " →");
  go.href = carry("/launchpad?factory=" + a.factory);
  return go;
}

function cardOf(a) {
  const card = el("article", "mkCard");
  card.dataset.asset = a.symbol;
  const top = el("div", "mkTop");
  const logo = el("span", "mkLogo");
  logoEl(logo, a);
  const who = el("div", "mkWho");
  const open = el("a", "mkOpen");
  open.href = carry("/markets/" + a.symbol.toLowerCase());
  open.append(el("b", "", display(a)));
  who.append(open, el("span", "mkKind", (a.kind === "stock" ? "Tokenized stock" : "Coin") + (display(a) !== a.symbol ? " · " + a.symbol : "")));
  const pr = el("div", "mkPrice");
  const p = priceOf(a);
  const f = S.feeds.get(a.token);
  const pb = el("b", "num", f === undefined ? "…" : priceText(p));
  pb.dataset.k = "price";
  if (f && !f.error) pb.title = f.name + " (Chainlink), round given " + utc(f.now.t);
  const ch = el("span");
  ch.dataset.k = "change";
  changeSpan(ch, a);
  pr.append(pb, ch);
  top.append(logo, who, pr);
  card.append(top);
  card.append(sparkSvg(S.sparks.get(a.token)));

  const c = onChain(a);
  const dl = el("dl", "mkFigs");
  const reading = !S.chain;
  figure(dl, "Launches", reading ? "…" : c ? c.count.toLocaleString("en-US") : "—",
    c ? c.grad + " graduated" : S.chain && S.chain.error ? S.chain.error : "", "launches");
  const vol = volumeOf(a);
  const volUsd = inUsd(a, vol);
  figure(dl, "Volume", S.stats === undefined || reading ? "…" : volUsd !== null ? usd(volUsd) : "—",
    vol !== null ? toFloat(vol, a.decimals).toLocaleString("en-US", { maximumFractionDigits: 6 }) + " " + display(a) +
      " since launch, from the index, valued at the price now"
      : S.stats === undefined || reading ? "" : "Not known: the index has not counted every " + display(a) + " launch yet.", "volume");
  const liqUsd = c && c.liq !== null ? inUsd(a, c.liq) : null;
  figure(dl, "Liquidity", reading ? "…" : liqUsd !== null ? usd(liqUsd) : "—",
    c && c.liq !== null ? toFloat(c.liq, a.decimals).toLocaleString("en-US", { maximumFractionDigits: 6 }) + " " + display(a) +
      " in its bonding curves and its graduated launches' locked pool positions" : "", "liquidity");
  card.append(dl);

  const foot = el("div", "mkFoot");
  // HOW OLD THE PRICE IS, by the chain's clock: a stock's feed is quiet outside
  // US market hours, and the card says so rather than look current.
  const age = f && !f.error && S.now ? ago(S.now - f.now.t) : "";
  const when = el("span", "", age ? "Price " + age + (a.marketHours ? " · US market hours" : "") : a.marketHours ? "US market hours" : "");
  when.dataset.k = "age";
  foot.append(when);
  foot.append(launchLink(a, c ? c.count : null));
  card.append(foot);
  return card;
}

/// WHAT THE VOLUME IS, IN WORDS ON THE PAGE: its time and its pricing.
const VOLUME_WORDS = "Volume: what crossed every curve and pool in the asset since launch, from Curb's index, valued at the " +
  "asset's price now rather than each trade's own. \"—\" until the index has counted every launch on the asset.";

function drawIndex() {
  $("mkIndex").hidden = false;
  $("mkAsset").hidden = true;
  document.title = "Markets · Curb — every asset a coin can be paired with";
  for (const b of document.querySelectorAll("#mkIndex [data-kind]")) b.setAttribute("aria-pressed", String(b.dataset.kind === S.kind));
  const shown = S.assets.filter((a) => S.kind === "all" || a.kind === S.kind);
  $("mkGrid").replaceChildren(...shown.map(cardOf));
  const notes = [];
  notes.push("Prices: each asset's own Chainlink feed on Base, as it last answered; the change is from the round in force " +
    "24 hours ago by the chain's clock. Stock feeds follow US market hours, so over a weekend they hold Friday's close.");
  notes.push("Launches and liquidity: read from Curb's registry on this visit. Liquidity is what each bonding curve holds of " +
    "the asset, plus the asset's side of each graduated launch's locked pool position at the pool's price; positions others " +
    "add to those pools are not counted.");
  if (S.stats) {
    notes.push(VOLUME_WORDS + indexWords());
  } else if (S.stats === null) {
    notes.push("Volume: Curb's index could not be read just now, so no volume is shown.");
  }
  if (S.kind !== "coin") {
    notes.push("A tokenized stock here is issued by others, not Curb: its issuer can block an address or pause it. " +
      "A launch token gives no claim on any share or company.");
  }
  if (window.CurbRegion && window.CurbRegion.closed && window.CurbRegion.closed()) notes.push(window.CurbRegion.WORDS);
  $("mkNotes").replaceChildren(...notes.map((t) => el("li", "", t)));
  const msg = [];
  if (S.chain && S.chain.error) msg.push(S.chain.error);
  $("mkMsg").textContent = msg.join(" ");
}

// ------------------------------------------------------------- the asset view

function drawAsset() {
  const a = S.asset;
  $("mkIndex").hidden = true;
  $("mkAsset").hidden = false;
  document.title = display(a) + " · Markets · Curb";
  $("mkBack").href = carry("/markets");
  logoEl($("mkAssetLogo"), a);
  $("mkAssetTitle").textContent = display(a);
  $("mkAssetKind").textContent = (a.kind === "stock" ? "Tokenized stock" : "Coin") + " · " + a.symbol + " · " + short(a.token);
  $("mkAssetKind").title = a.token;
  const f = S.feeds.get(a.token);
  $("mkAssetPrice").textContent = f === undefined ? "…" : priceText(priceOf(a));
  changeSpan($("mkAssetChange"), a);
  $("mkAssetWhen").textContent = f && !f.error ? f.name + " (Chainlink) · round given " + utc(f.now.t) : "";

  const c = onChain(a);
  const reading = !S.chain;
  $("mkAssetLaunches").textContent = reading ? "…" : c ? c.count.toLocaleString("en-US") : "—";
  $("mkAssetGrad").textContent = reading ? "…" : c ? c.grad.toLocaleString("en-US") : "—";
  const vol = volumeOf(a);
  const volUsd = inUsd(a, vol);
  $("mkAssetVolume").textContent = S.stats === undefined || reading ? "…" : volUsd !== null ? usd(volUsd) : "—";
  $("mkAssetVolume").title = vol !== null ? toFloat(vol, a.decimals).toLocaleString("en-US", { maximumFractionDigits: 6 }) + " " + display(a) +
    " since launch, valued at the price now"
    : S.stats === undefined || reading ? "" : "Not known: the index has not counted every " + display(a) + " launch yet.";
  const liqUsd = c && c.liq !== null ? inUsd(a, c.liq) : null;
  $("mkAssetLiq").textContent = reading ? "…" : liqUsd !== null ? usd(liqUsd) : "—";
  $("mkAssetLiq").title = c && c.liq !== null ? toFloat(c.liq, a.decimals).toLocaleString("en-US", { maximumFractionDigits: 6 }) + " " + display(a) : "";

  // THE WAY TO LAUNCH ON IT: "Be the first" only where the registry, read
  // whole, holds none.
  const cta = $("mkCta");
  cta.hidden = reading;
  if (!reading) {
    const n = c ? c.count : null;
    const words = n === 0
      ? "No " + display(a) + " launch yet. Be the first: a coin paired with " + display(a) + " is priced in it, graduates in it and pays its tax in it."
      : "Launch a coin paired with " + display(a) + ": priced in it, graduating in it, its tax paid in it.";
    const closed = window.CurbRegion && window.CurbRegion.closed && window.CurbRegion.closed();
    $("mkCtaText").textContent = words + (closed ? " " + window.CurbRegion.WORDS : "");
    $("mkCtaGo").textContent = n === 0 ? "Be the first →" : "Launch on " + display(a) + " →";
    $("mkCtaGo").href = carry("/launchpad?factory=" + a.factory);
  }
  const stock = $("mkStockNote");
  stock.hidden = a.kind !== "stock";
  stock.textContent = a.kind === "stock" ? display(a) + " is a tokenized stock issued by others, not Curb: its issuer can block an " +
    "address or pause it, and its feed follows US market hours. A launch token gives no claim on any share or company." : "";

  drawRows(a, c);
  drawChart();
  const notes = [];
  notes.push("Launches, graduations and liquidity: read from Curb's registry on this visit. Liquidity is what each bonding curve " +
    "holds of " + display(a) + ", plus its side of each graduated launch's locked pool position at the pool's price; positions " +
    "others add to those pools are not counted.");
  if (S.stats) {
    notes.push(VOLUME_WORDS + indexWords());
  }
  $("mkAssetNotes").replaceChildren(...notes.map((t) => el("li", "", t)));
  const msg = $("mkAssetMsg");
  msg.hidden = !(S.chain && S.chain.error);
  msg.textContent = S.chain && S.chain.error ? S.chain.error : "";
}

function rowName(v) {
  const n = S.names.get(v.token);
  return n || { sym: "", name: "" };
}
function mcapOf(a, v) {
  // THE MARKET CAP IN THE ASSET'S RAW UNITS: the supply at the curve's
  // tradeable ratio while it sells, at the pool's price once graduated.
  let raw = null;
  if (v.status === STATUS.GRADUATED) {
    if (!v.pool || v.pool.error || v.pool.sqrt === 0n) return null;
    const s2 = v.pool.sqrt * v.pool.sqrt;
    raw = v.currency0 === v.token ? (v.totalSupply * s2) / Q192 : (v.totalSupply * Q192) / s2;
  } else if (v.tokenReserve > 0n) {
    raw = (v.quoteReserve * v.totalSupply) / v.tokenReserve;
  }
  return raw === null ? null : inUsd(a, raw);
}
function drawRows(a, c) {
  const box = $("mkRows");
  const more = $("mkMore");
  more.hidden = true;
  if (!S.chain) { box.replaceChildren(el("p", "mkMore", "Reading the launches…")); return; }
  if (!c) { box.replaceChildren(el("p", "mkMore", S.chain.error || "The launches could not be read.")); return; }
  const rows = c.rows.filter((v) => !v.hidden).sort((x, y) => y.index - x.index);
  $("mkListTitle").textContent = "Launches paired with " + display(a);
  if (!rows.length) { box.replaceChildren(el("p", "mkMore", "No launch is paired with " + display(a) + " yet.")); return; }
  const shown = rows.slice(0, LIST_SHOWN);
  box.replaceChildren(...shown.map((v) => {
    const r = el("a", "mkRow");
    r.href = carry("/token/" + v.token);
    r.dataset.token = v.token;
    const nm = rowName(v);
    const logo = el("span", "mkLogo", (Array.from(nm.sym || "?")[0] || "?").toUpperCase());
    logo.setAttribute("aria-hidden", "true");
    logo.style.background = hueOf(v.token);
    const who = el("span");
    who.append(el("b", "", nm.sym ? "$" + nm.sym : short(v.token)), el("span", "sub", nm.name || v.token));
    const pctDone = v.graduationThreshold > 0n ? Number((v.realQuoteReserve * 10000n) / v.graduationThreshold) / 100 : 0;
    const st = el("span", "st" + (v.status === STATUS.GRADUATED ? " grad" : ""),
      v.status === STATUS.GRADUATED ? "Graduated" : v.status === STATUS.WAITING ? "Ready to graduate" : "Bonding " + Math.min(100, pctDone).toFixed(1) + "%");
    const mc = mcapOf(a, v);
    const m = el("span", "mc num", mc !== null ? usd(mc) : "—");
    m.title = "Market cap";
    r.append(logo, who, st, m);
    return r;
  }));
  if (rows.length > shown.length) {
    more.hidden = false;
    more.replaceChildren(document.createTextNode("The newest " + shown.length + " of " + rows.length + ". "));
    const all = el("a", "", "Every " + display(a) + " launch →");
    all.href = carry("/?asset=" + a.symbol);
    more.append(all);
  }
  readNames(shown);
}
async function readNames(rows) {
  const want = rows.filter((v) => !S.names.has(v.token));
  if (!want.length || !Meta || !Meta.decodeString) return;
  for (const v of want) S.names.set(v.token, { sym: "", name: "" });
  await Promise.all(want.map(async (v) => {
    const [s, n] = await Promise.all([call(v.token, SIGS.symbol).catch(() => "0x"), call(v.token, SIGS.name).catch(() => "0x")]);
    const clean = (x, max) => { const t = String(Meta.decodeString(x) || "").replace(/[\u0000-\u001f\u007f]/g, "").trim(); return t.slice(0, max); };
    S.names.set(v.token, { sym: clean(s, 16), name: clean(n, 40) });
  }));
  if (S.asset) drawRows(S.asset, onChain(S.asset));
}

// THE CHART: the feed's rounds through the range, each point one round as the
// feed states it. Hovering one says its time, its price and its round.
function drawChart() {
  const a = S.asset;
  const box = $("mkChart");
  const key = a.token + "|" + S.days;
  const h = S.hist.get(key);
  for (const b of document.querySelectorAll("#mkAsset [data-days]")) b.setAttribute("aria-pressed", String(Number(b.dataset.days) === S.days));
  $("mkChartTitle").textContent = display(a) + " in dollars, " + S.days + " days";
  const note = $("mkChartNote");
  S.chart = null;
  if (h === undefined) { box.replaceChildren(el("div", "empty", "Reading the feed's rounds…")); note.textContent = ""; return; }
  if (!h || h.error) {
    box.replaceChildren(el("div", "empty", h && h.error ? "The feed's rounds could not be read just now." : "No Chainlink feed for " + display(a) + "."));
    note.textContent = "";
    return;
  }
  S.chart = h.points.map((p) => ({ id: p.id.toString(), raw: p.raw.toString(), t: p.t, v: p.v }));
  const pts = h.points;
  const W = Math.max(320, box.clientWidth || 640), H = Math.max(200, box.clientHeight || 300);
  const padL = 10, padR = 74, padT = 14, padB = 26;
  const t0 = h.partial ? pts[0].t : h.from, t1 = Math.max(pts[pts.length - 1].t, t0 + 1);
  let y0 = Math.min(...pts.map((p) => p.v)), y1 = Math.max(...pts.map((p) => p.v));
  if (y1 === y0) { y1 = y0 * 1.01; y0 = y0 * 0.99; }
  const sp = y1 - y0;
  y0 -= sp * 0.08; y1 += sp * 0.08;
  // THE FIRST POINT IS THE ROUND IN FORCE AT THE START, given before it: it is
  // drawn at the start, where it was the price.
  const X = (t) => padL + ((Math.max(t, t0) - t0) / (t1 - t0)) * (W - padL - padR);
  const Y = (v) => padT + (1 - (v - y0) / (y1 - y0)) * (H - padT - padB);
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 " + W + " " + H);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("role", "img");
  const upward = pts[pts.length - 1].v >= pts[0].v;
  const colour = upward ? "#3ddc97" : "#ff6b6b";
  svg.setAttribute("aria-label", display(a) + " from " + priceText(pts[0].v) + " to " + priceText(pts[pts.length - 1].v) + " over " + S.days + " days");
  const defs = document.createElementNS(NS, "defs");
  const grad = document.createElementNS(NS, "linearGradient");
  grad.id = "mkFill"; grad.setAttribute("x1", "0"); grad.setAttribute("y1", "0"); grad.setAttribute("x2", "0"); grad.setAttribute("y2", "1");
  for (const [off, op] of [["0", "0.28"], ["1", "0"]]) {
    const s = document.createElementNS(NS, "stop");
    s.setAttribute("offset", off); s.setAttribute("stop-color", colour); s.setAttribute("stop-opacity", op);
    grad.append(s);
  }
  defs.append(grad);
  svg.append(defs);
  for (let i = 0; i <= 2; i++) {
    const yv = y0 + ((y1 - y0) * (i + 0.5)) / 3;
    const line = document.createElementNS(NS, "line");
    line.setAttribute("x1", padL); line.setAttribute("x2", W - padR); line.setAttribute("y1", Y(yv)); line.setAttribute("y2", Y(yv));
    line.setAttribute("stroke", "var(--line)"); line.setAttribute("stroke-dasharray", "3 4");
    svg.append(line);
    const lab = document.createElementNS(NS, "text");
    lab.setAttribute("x", W - padR + 8); lab.setAttribute("y", Y(yv) + 4);
    lab.setAttribute("fill", "var(--dim)"); lab.setAttribute("font-size", "11");
    lab.textContent = priceText(yv);
    svg.append(lab);
  }
  for (let i = 0; i <= 3; i++) {
    const tv = t0 + ((t1 - t0) * i) / 3;
    const lab = document.createElementNS(NS, "text");
    lab.setAttribute("x", X(tv)); lab.setAttribute("y", H - 8);
    lab.setAttribute("fill", "var(--dimmer)"); lab.setAttribute("font-size", "11");
    lab.setAttribute("text-anchor", i === 0 ? "start" : i === 3 ? "end" : "middle");
    lab.textContent = dayText(tv);
    svg.append(lab);
  }
  const d = pts.map((p, i) => (i ? "L" : "M") + X(p.t).toFixed(1) + " " + Y(p.v).toFixed(1)).join(" ");
  const area = document.createElementNS(NS, "path");
  area.setAttribute("d", d + " L" + X(pts[pts.length - 1].t).toFixed(1) + " " + (H - padB) + " L" + X(pts[0].t).toFixed(1) + " " + (H - padB) + " Z");
  area.setAttribute("fill", "url(#mkFill)");
  svg.append(area);
  const line = document.createElementNS(NS, "path");
  line.setAttribute("d", d);
  line.setAttribute("fill", "none"); line.setAttribute("stroke", colour); line.setAttribute("stroke-width", "2");
  line.setAttribute("vector-effect", "non-scaling-stroke");
  svg.append(line);
  const cross = document.createElementNS(NS, "line");
  cross.setAttribute("y1", padT); cross.setAttribute("y2", H - padB);
  cross.setAttribute("stroke", "var(--dimmer)"); cross.setAttribute("stroke-dasharray", "2 3");
  cross.setAttribute("visibility", "hidden");
  const dot = document.createElementNS(NS, "circle");
  dot.setAttribute("r", "4"); dot.setAttribute("fill", colour); dot.setAttribute("visibility", "hidden");
  svg.append(cross, dot);
  const tip = el("div", "mkTip");
  tip.hidden = true;
  box.replaceChildren(svg, tip);
  // NEAREST POINT TO THE POINTER, by the time on the axis.
  const hover = (clientX) => {
    const r = svg.getBoundingClientRect();
    const x = ((clientX - r.left) / r.width) * W;
    let best = 0;
    for (let i = 1; i < pts.length; i++) if (Math.abs(X(pts[i].t) - x) < Math.abs(X(pts[best].t) - x)) best = i;
    const p = pts[best];
    cross.setAttribute("x1", X(p.t)); cross.setAttribute("x2", X(p.t)); cross.setAttribute("visibility", "visible");
    dot.setAttribute("cx", X(p.t)); dot.setAttribute("cy", Y(p.v)); dot.setAttribute("visibility", "visible");
    tip.replaceChildren(el("b", "num", priceText(p.v)), el("span", "", utc(p.t)), document.createElement("br"),
      el("span", "", "round " + (p.id & ((1n << 64n) - 1n)).toString() + " of phase " + (p.id >> 64n).toString()));
    tip.hidden = false;
    tip.style.left = ((X(p.t) / W) * r.width) + "px";
    tip.style.top = ((Y(p.v) / H) * r.height) + "px";
  };
  svg.addEventListener("pointermove", (e) => hover(e.clientX));
  svg.addEventListener("pointerdown", (e) => hover(e.clientX));
  svg.addEventListener("pointerleave", () => { tip.hidden = true; cross.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); });
  note.textContent = pts.length + " rounds of the " + h.name + " feed, from " + utc(pts[0].t) + " to " + utc(pts[pts.length - 1].t) +
    ". Each point is one round as the feed reports it" + (h.partial ? "; the feed's present phase began " + utc(pts[0].t) + ", so the line starts there" : "") + ".";
}

/// A FEED READ THAT FAILED IS ASKED AGAIN, a few times and further apart: a
/// refused call, or a feed answering nothing it can price (prices.js
/// usableFeed), is not that feed's answer, and a good answer later puts the
/// figure back without a reload. Meanwhile the figure is "—" and says why.
const RETRY_MS = [5000, 15000, 45000];
function asked(read, keep, attempt = 0) {
  read().then((x) => x, () => ({ error: true })).then((x) => {
    keep(x);
    if (x && x.error && attempt < RETRY_MS.length) setTimeout(() => asked(read, keep, attempt + 1), RETRY_MS[attempt]);
  });
}
function loadHistory(a, days) {
  const key = a.token + "|" + days;
  if (S.hist.has(key)) return;
  S.hist.set(key, undefined);
  asked(() => P.feedHistory({ call, quote: a.token, from: S.now - days * DAY, points: CHART_POINTS }),
    (h) => { S.hist.set(key, h); if (S.asset === a && S.days === days) drawChart(); });
}

// ---------------------------------------------------------------------- start

function redraw() { if (S.asset) drawAsset(); else drawIndex(); }

function wantedAsset() {
  const m = /^\/markets\/([A-Za-z0-9]{1,12})\/?$/.exec(location.pathname);
  const q = new URLSearchParams(location.search).get("asset");
  return (m ? m[1] : q || "").toLowerCase();
}

async function boot() {
  const pair = window.CurbBar ? window.CurbBar.config() : { rpc: "", lens: "" };
  S.rpc = (pair.rpc || "").trim();
  S.lens = (pair.lens || "").trim();
  S.site = window.CURB_SITE || {};
  const ownRpc = typeof S.site.rpc === "string" ? S.site.rpc.trim() : "";
  const kind = new URLSearchParams(location.search).get("kind");
  if (kind === "coin" || kind === "stock") S.kind = kind;
  const want = wantedAsset();
  const fail = (text) => {
    if (want) { $("mkAsset").hidden = false; $("mkAssetTitle").textContent = want.toUpperCase(); const m = $("mkAssetMsg"); m.hidden = false; m.textContent = text; }
    else { $("mkIndex").hidden = false; $("mkMsg").textContent = text; }
  };
  if (!S.rpc || !S.lens) { fail("No deployment is configured in this build."); return; }
  if (!ownRpc || S.rpc !== ownRpc || !Number.isSafeInteger(S.site.chainId)) {
    fail("The markets are read from Curb's own deployment, and this page is pointed at another endpoint, so they are not shown.");
    return;
  }
  try {
    if (parseInt(await rpcAt(S.rpc, "eth_chainId", []), 16) !== S.site.chainId) { fail("The endpoint serves another chain than Curb's."); return; }
  } catch { fail("The endpoint could not be read just now. Reload to try again."); return; }
  S.assets = await readAssets().catch(() => []);
  if (!S.assets.length) { fail("The list of assets could not be read just now. Reload to try again."); return; }
  if (want) {
    S.asset = S.assets.find((a) => a.symbol.toLowerCase() === want || display(a).toLowerCase() === want) || null;
    if (!S.asset) {
      fail("No market is called " + want.toUpperCase() + ".");
      const back = el("a", "", " All markets →");
      back.href = carry("/markets");
      $("mkAssetMsg").append(back);
      return;
    }
  }

  for (const b of document.querySelectorAll("#mkIndex [data-kind]")) {
    b.addEventListener("click", () => {
      S.kind = b.dataset.kind;
      const u = new URL(location.href);
      if (S.kind === "all") u.searchParams.delete("kind"); else u.searchParams.set("kind", S.kind);
      history.replaceState(null, "", u.pathname + u.search + u.hash);
      drawIndex();
    });
  }
  for (const b of document.querySelectorAll("#mkAsset [data-days]")) {
    b.addEventListener("click", () => { S.days = Number(b.dataset.days); loadHistory(S.asset, S.days); drawChart(); });
  }
  let resized = 0;
  window.addEventListener("resize", () => { clearTimeout(resized); resized = setTimeout(() => { if (S.asset) drawChart(); }, 150); });

  redraw();
  // THE CHAIN'S CLOCK, so "24 hours" and "7 days" are the chain's - on a fork
  // too, where the browser's clock is weeks ahead of the chain's.
  try {
    const head = await rpcAt(S.rpc, "eth_getBlockByNumber", ["latest", false]);
    S.now = parseInt(head.timestamp, 16);
  } catch { S.now = Math.floor(Date.now() / 1000); }
  if (!(S.now > 0)) S.now = Math.floor(Date.now() / 1000);

  const mine = S.asset ? [S.asset] : S.assets;
  for (const a of mine) {
    asked(() => P.feedChange({ call, quote: a.token, seconds: DAY, now: S.now }), (f) => { S.feeds.set(a.token, f); redraw(); });
    if (!S.asset) {
      asked(() => P.feedHistory({ call, quote: a.token, from: S.now - 7 * DAY, points: SPARK_POINTS }),
        (h) => { S.sparks.set(a.token, h); redraw(); });
    }
  }
  if (S.asset) loadHistory(S.asset, S.days);
  readChain().then((c) => { S.chain = c; redraw(); });
  readStats().then((j) => { S.stats = j; redraw(); });
  readCounted().then((c) => { S.counted = c; if (c) redraw(); });
}

// FOR THE BROWSER TESTS: what the page drew its figures from, so a test can
// hold them against the chain rather than against the page.
window.CurbMarkets = {
  get chart() { return S.chart; },
  get now() { return S.now; },
  get assets() { return S.assets; },
  // EACH LAUNCH AS THIS VISIT READ IT, with a graduated one's locked quote.
  get launches() {
    if (!S.chain || S.chain.error) return null;
    return S.chain.rows.map((v) => {
      const q = v.status === STATUS.GRADUATED ? poolQuote(v) : null;
      return { token: v.token, quote: v.quote, status: v.status, real: v.realQuoteReserve.toString(), locked: q === null ? null : q.toString() };
    });
  },
  liquidityOf: (symbol) => { const a = S.assets.find((x) => x.symbol === symbol); const c = a && onChain(a); return c && c.liq !== null ? c.liq.toString() : null; },
  volumeOf: (symbol) => { const a = S.assets.find((x) => x.symbol === symbol); const v = a ? volumeOf(a) : null; return v === null ? null : v.toString(); },
  poolQuote, decodeLaunchPage, sqrtAtTick, amountsFor,
};

boot().catch((e) => {
  const m = $("mkMsg");
  if (m) { $("mkIndex").hidden = false; m.textContent = "The markets could not be read: " + String((e && e.message) || e); }
});

})();
