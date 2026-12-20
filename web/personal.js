// THE LAUNCHES AS ONE ADDRESS SEES THEM - the ones it created (/creator) and
// the ones it holds (/portfolio) - read in this browser from the chain the
// bar's links point at, and from the site's index files (stats.json and each
// launch's history file, services/sharer/scripts/index-history.ts).
//
// Display only. Nothing here signs or sends; an address is used only inside
// the eth_calls that read it, and the favourites (watch below) never leave
// this browser at all: localStorage, and no request carries them.
(function () {
"use strict";
const { words, wordToAddress, wordToBig, utf8Hex } = window.CurbAbi;
const { keccak256 } = window.CurbKeccak;
const WORD = 64;
const ZERO = "0x0000000000000000000000000000000000000000";
const sig = (s) => keccak256("0x" + utf8Hex(s)).slice(0, 10);
const pad = (a) => String(a).toLowerCase().replace(/^0x/, "").padStart(64, "0");
const padNum = (n) => BigInt(n).toString(16).padStart(64, "0");
const same = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a || ""));

const SEL = {
  registry: sig("registry()"), launchCount: sig("launchCount()"), launchPage: sig("launchPage(uint256,uint256)"),
  graduator: sig("graduator()"), symbol: sig("symbol()"), name: sig("name()"), decimals: sig("decimals()"),
  tokenURI: sig("tokenURI()"), balanceOf: sig("balanceOf(address)"), getSlot0: sig("getSlot0(bytes32)"),
  feeEscrow: sig("feeEscrow()"), escrowBalanceOf: sig("balanceOfToken(address,address)"), owed: sig("owed(address,address)"),
  deployer: sig("deployer()"), protocolFeeRecipient: sig("protocolFeeRecipient()"), creatorTaxBalance: sig("creatorTaxBalance()"),
  quoteFeeBalance: sig("quoteFeeBalance()"), protocolFeeShareBps: sig("protocolFeeShareBps()"),
  sharingSince: sig("sharingSince(address)"), totalPaid0: sig("totalPaid0()"),
};
/// HolderSharingEnabled(address,address,address,address,bool,uint64): the
/// Graduator's log that starts a launch's holder sharing - fee lines after it
/// are the holders', not the creator's (token.js readShareCut).
const HOLDER_SHARING_ENABLED = "0x01f16e68afabf3d2e246789e4eaf4f9623c490fa2ef3bd574b3c0ad8a5f54e37";
/// UNISWAP V4'S StateView ON BASE (browse.js, markets.js STATE_VIEW).
const STATE_VIEW = "0xa3c0c9b65bad0b08107aa264b0f3db444b867a71";
const STATUS = { 0: "Unknown", 1: "Selling", 2: "Ready", 3: "Graduated" };

const big = (x) => { const w = words(x || "0x"); return w.length ? wordToBig(w[0]) : null; };
const addr = (x) => { const w = words(x || "0x"); return w.length ? wordToAddress(w[0]) : null; };
const str = (x) => { try { return window.CurbMeta.decodeString(x || "0x"); } catch { return ""; } };

// ------------------------------------------------------------------ launches
/// ONE PAGE OF THE LENS'S launchPage, every record whole: the fourteen words
/// every lens returns (status, curve, quote, beneficiary, the two tradeable
/// reserves, the real one, the threshold, the supply, the pool key), and
/// launchedAt and the distributor where the record carries them. A page whose
/// halves disagree, or whose records do not divide it, is refused whole.
function decodePage(raw) {
  const hex = String(raw || "0x").replace(/^0x/, "");
  if (hex.length < WORD * 2) return [];
  const at = (i) => hex.slice(i * WORD, (i + 1) * WORD);
  const num = (i) => BigInt("0x" + (at(i) || "0"));
  const ad = (i) => "0x" + at(i).slice(24);
  const tokensAt = Number(num(0)) / 32;
  const viewsAt = Number(num(1)) / 32;
  const n = Number(num(tokensAt));
  if (n !== Number(num(viewsAt))) throw new Error("the lens returned a page whose tokens and records disagree");
  if (!n) return [];
  const rest = hex.length / WORD - viewsAt - 1;
  if (rest % n !== 0) throw new Error("the lens returned a page whose records do not divide it");
  const stride = rest / n;
  if (stride < 14) throw new Error("the lens returned records of " + stride + " words");
  const out = [];
  for (let i = 0; i < n; i++) {
    const b = viewsAt + 1 + i * stride;
    out.push({
      token: ad(tokensAt + 1 + i).toLowerCase(), status: Number(num(b)), curve: ad(b + 1).toLowerCase(),
      quote: ad(b + 2).toLowerCase(), beneficiary: ad(b + 3).toLowerCase(),
      quoteReserve: num(b + 4), tokenReserve: num(b + 5), realQuoteReserve: num(b + 6), threshold: num(b + 7), supply: num(b + 8),
      currency0: ad(b + 9).toLowerCase(), hook: ad(b + 13).toLowerCase(),
      // THE POOL'S ID IS keccak256(abi.encode(poolKey)): the five words as they stand.
      poolId: keccak256("0x" + hex.slice((b + 9) * WORD, (b + 14) * WORD)),
      launchedAt: stride >= 15 ? Number(num(b + 14)) : null,
      distributor: stride >= 16 ? ad(b + 15).toLowerCase() : null,
    });
  }
  return out;
}

/// EVERY LAUNCH THE REGISTRY HOLDS, in its order, less the ones config.js hides
/// (the incident switch): { registry, launches, hidden }.
async function readLaunches(r, lens) {
  const registry = addr(await r.call(lens, SEL.registry));
  const total = Number(big(await r.call(registry, SEL.launchCount)));
  const pages = [];
  for (let i = 0; i < total; i += 50) pages.push(r.call(lens, SEL.launchPage + padNum(i) + padNum(Math.min(50, total - i))));
  const all = (await Promise.all(pages)).flatMap(decodePage);
  if (all.length !== total) throw new Error("the lens returned " + all.length + " of the registry's " + total + " launches");
  const hide = new Set(((window.CurbBar && window.CurbBar.site().hiddenLaunches) || []).map((x) => String(x).toLowerCase()));
  return { registry, launches: all.filter((x) => !hide.has(x.token)), hidden: all.filter((x) => hide.has(x.token)).length };
}

/// THE NAME, SYMBOL AND PICTURE OF EACH TOKEN, and the symbol and decimals of
/// each quote asset, in one gathering. A symbol that cannot be read is left
/// empty for the page to say with the address.
async function readMeta(r, launches) {
  const quotes = [...new Set(launches.map((x) => x.quote))];
  const calls = [];
  for (const x of launches) calls.push({ to: x.token, data: SEL.symbol }, { to: x.token, data: SEL.name }, { to: x.token, data: SEL.tokenURI });
  for (const q of quotes) calls.push({ to: q, data: SEL.symbol }, { to: q, data: SEL.decimals });
  const got = await r.calls(calls);
  const tokens = new Map();
  launches.forEach((x, i) => {
    const meta = window.CurbMeta.parseMeta(str(got[i * 3 + 2]));
    tokens.set(x.token, { sym: window.CurbMeta.cut(str(got[i * 3]), 16), name: window.CurbMeta.cut(str(got[i * 3 + 1]), 40), image: meta.image || "" });
  });
  const assets = new Map();
  quotes.forEach((q, j) => {
    const k = launches.length * 3 + j * 2;
    const s = str(got[k]);
    const d = got[k + 1] ? Number(big(got[k + 1])) : NaN;
    assets.set(q, { sym: s === "WETH" ? "ETH" : s, decimals: Number.isInteger(d) && d >= 0 && d <= 36 ? d : null, per: null });
  });
  return { tokens, assets };
}

/// EACH ASSET'S DOLLARS, by its own Chainlink feed (prices.js usdPerQuote): null
/// where there is none or it could not be read - then figures stay in the
/// asset's own units, never a guess.
async function readUsd(r, assets) {
  await Promise.all([...assets.entries()].map(async ([q, a]) => {
    if (a.decimals === null || !window.CurbPrices) return;
    a.per = await window.CurbPrices.usdPerQuote({ call: (to, data) => r.call(to, data), quote: q, decimals: a.decimals })
      .then((p) => (p && isFinite(p.per) && p.per > 0 ? p.per : null), () => null);
  }));
}

/// EACH GRADUATED LAUNCH'S POOL PRICE, as sqrtPriceX96 from StateView; null
/// where it could not be read.
async function readPools(r, launches) {
  const grad = launches.filter((x) => x.status === 3);
  const got = await r.calls(grad.map((x) => ({ to: STATE_VIEW, data: SEL.getSlot0 + x.poolId.slice(2) })));
  const out = new Map();
  grad.forEach((x, i) => { const s = got[i] ? big(got[i]) : null; out.set(x.token, s && s > 0n ? s : null); });
  return out;
}

/// ONE TOKEN'S PRICE IN ITS ASSET, a float per whole token (both sides' own
/// decimals): the curve's reserves while it sells, its pool's price once
/// graduated. NaN where neither can be said.
function priceOf(x, qd, sqrt) {
  if (!Number.isInteger(qd)) return NaN;
  const scale = 10 ** (18 - qd);
  if (x.status === 1 || x.status === 2) {
    if (!x.tokenReserve || x.tokenReserve === 0n) return NaN;
    return (Number(x.quoteReserve) / Number(x.tokenReserve)) * scale;
  }
  if (x.status === 3 && sqrt) {
    const q = Number(sqrt) / 2 ** 96;
    const raw = q * q;
    if (!(raw > 0)) return NaN;
    return same(x.currency0, x.token) ? raw * scale : scale / raw;
  }
  return NaN;
}

// ------------------------------------------------------------- index files
/// The site's own index, only where the page reads the site's own chain:
/// a link's endpoint for another deployment would be matched against files
/// that are not its launches' (each entry is checked against its curve too).
function onSiteChain(chainId) {
  const site = window.CURB_SITE || {};
  return Number.isInteger(site.chainId) && site.chainId === chainId;
}
async function fetchJson(path) {
  try {
    const res = await fetch(path, { signal: AbortSignal.timeout(10000) });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}
/// stats.json, or null: its schema, its chain, and an object of launches.
async function readStats(chainId) {
  if (!onSiteChain(chainId)) return null;
  const j = await fetchJson("/sharing/" + chainId + "/stats.json");
  return j && j.schema === "curb.stats/1" && j.chainId === chainId && j.launches && typeof j.launches === "object" &&
    !Array.isArray(j.launches) && j.generatedAt && Number.isInteger(j.generatedAt.block) ? j : null;
}
/// One launch's entry in stats.json, only when it names this launch's curve.
function statsOf(stats, x) {
  const e = stats && Object.prototype.hasOwnProperty.call(stats.launches, x.token) ? stats.launches[x.token] : null;
  return e && same(e.curve, x.curve) ? e : null;
}
/// One launch's history file, read whole and checked (creator-stats.js
/// readFile), or null.
async function readHistory(chainId, x) {
  if (!onSiteChain(chainId)) return null;
  const j = await fetchJson("/sharing/" + chainId + "/history/" + x.token + ".json");
  return j ? window.CurbCreatorStats.readFile(j, { chainId, token: x.token, curve: x.curve }) : null;
}

/// WHERE A SHARING LAUNCH'S CREATOR EARNINGS END: { block, index } of the
/// Graduator's HolderSharingEnabled, null for a launch that does not share,
/// and undefined when it shares but the moment could not be read (its earned
/// figure is then not said).
async function readCut(r, graduator, x) {
  if (!x.distributor || same(x.distributor, ZERO)) return null;
  try {
    const since = Number(big(await r.call(graduator, SEL.sharingSince + pad(x.token))));
    if (!since) return undefined;
    const logs = await r.rpc("eth_getLogs", [{ address: graduator, topics: [HOLDER_SHARING_ENABLED, "0x" + pad(x.token)],
      fromBlock: "0x" + since.toString(16), toBlock: "0x" + since.toString(16) }]);
    if (!Array.isArray(logs) || !logs.length) return undefined;
    return { block: since, index: parseInt(logs[0].logIndex, 16) };
  } catch { return undefined; }
}

// ---------------------------------------------------------------- the fees
/// WHAT THE CREATOR CAN CLAIM NOW, PER ASSET. The factory's escrow and the
/// hook hold one balance per recipient and asset, however many launches paid
/// into it - each (escrow, asset) and (hook, asset) is read once and counted
/// once. Only what a curve still holds unswept is per launch, and only while
/// that curve pays this creator (token.js drawFees: once holder sharing is on,
/// its recipient is the distributor). Returns Map asset -> { amount, escrow,
/// hook, unswept, failed }; amount null where nothing could be read.
async function readClaimable(r, creator, launches) {
  const escrows = await r.calls(launches.map((x) => ({ to: x.curve, data: SEL.feeEscrow })));
  const holds = new Map(); // "escrow|asset" or "hook|asset" -> { to, data, asset, kind }
  // AN ESCROW ADDRESS THAT DID NOT ANSWER is a figure not read, not an escrow
  // of nothing (Codex, final review 06): its asset is counted failed below. A
  // curve that answers the zero address has no escrow, and that is read.
  const lookupFailed = [];
  launches.forEach((x, i) => {
    const e = escrows[i] ? addr(escrows[i]) : null;
    if (!e) lookupFailed.push(x.quote);
    if (e && !same(e, ZERO)) holds.set("e|" + e.toLowerCase() + "|" + x.quote, { to: e, data: SEL.escrowBalanceOf + pad(creator) + pad(x.quote), asset: x.quote, kind: "escrow" });
    if (x.hook && !same(x.hook, ZERO)) holds.set("h|" + x.hook + "|" + x.quote, { to: x.hook, data: SEL.owed + pad(creator) + pad(x.quote), asset: x.quote, kind: "hook" });
  });
  const list = [...holds.values()];
  const onCurve = launches.filter((x) => x.status === 1 || x.status === 2);
  const curveCalls = [];
  for (const x of onCurve) {
    curveCalls.push({ to: x.curve, data: SEL.deployer }, { to: x.curve, data: SEL.protocolFeeRecipient }, { to: x.curve, data: SEL.creatorTaxBalance },
      { to: x.curve, data: SEL.quoteFeeBalance }, { to: x.curve, data: SEL.protocolFeeShareBps });
  }
  const [held, curves] = await Promise.all([r.calls(list), r.calls(curveCalls)]);
  const out = new Map();
  const of = (q) => { if (!out.has(q)) out.set(q, { amount: 0n, escrow: 0n, hook: 0n, unswept: 0n, read: 0, failed: 0 }); return out.get(q); };
  for (const x of launches) of(x.quote);
  for (const q of lookupFailed) of(q).failed++;
  list.forEach((h, i) => {
    const o = of(h.asset);
    const v = held[i] ? big(held[i]) : null;
    if (v === null) { o.failed++; return; }
    o.read++;
    o[h.kind] += v;
  });
  onCurve.forEach((x, i) => {
    const o = of(x.quote);
    const [dep, plat, tax, fee, bps] = curves.slice(i * 5, i * 5 + 5);
    if (!dep || tax === null || fee === null || !tax || !fee) { o.failed++; return; }
    const d = addr(dep), p = addr(plat), t = big(tax), f = big(fee), b = bps ? big(bps) : 10000n;
    const protocol = (f * b) / 10000n;
    o.unswept += (same(d, creator) ? t + (f - protocol) : 0n) + (same(d, creator) && same(p, creator) ? protocol : 0n);
  });
  for (const o of out.values()) o.amount = o.read === 0 && o.failed > 0 ? null : o.escrow + o.hook + o.unswept;
  return out;
}

/// WHAT EACH SHARING LAUNCH'S DISTRIBUTOR HAS PAID ITS HOLDERS in the asset,
/// read now: Map token -> bigint, or null where it did not answer.
async function readPaid(r, launches) {
  const sharing = launches.filter((x) => x.distributor && !same(x.distributor, ZERO));
  const got = await r.calls(sharing.map((x) => ({ to: x.distributor, data: SEL.totalPaid0 })));
  const out = new Map();
  sharing.forEach((x, i) => out.set(x.token, got[i] ? big(got[i]) : null));
  return out;
}

/// EACH TOKEN'S BALANCE OF `who`: Map token -> bigint (null where unread).
async function readBalances(r, who, launches) {
  const got = await r.calls(launches.map((x) => ({ to: x.token, data: SEL.balanceOf + pad(who) })));
  const out = new Map();
  launches.forEach((x, i) => out.set(x.token, got[i] ? big(got[i]) : null));
  return out;
}

// ------------------------------------------------------------- formatting
/// A float from base units, by decimals.
const toFloat = (v, d) => (window.CurbPrices ? window.CurbPrices.toFloat(v, d) : Number(v) / 10 ** d);
/// Dollars: whole dollars with K/M/B above ten thousand, cents above one,
/// four significant figures below.
function usd(n) {
  if (n === null || n === undefined || !isFinite(n)) return "—";
  if (n === 0) return "$0";
  const a = Math.abs(n);
  if (a >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
  if (a >= 1e4) return "$" + (n / 1e3).toFixed(1) + "K";
  if (a >= 1) return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return "$" + Number(n.toPrecision(4)).toString();
}
/// An amount of an asset, short: four significant figures under one, else up
/// to four decimals, with K/M above ten thousand.
function amount(n) {
  if (!isFinite(n)) return "—";
  if (n === 0) return "0";
  const a = Math.abs(n);
  if (a >= 1e6) return (n / 1e6).toFixed(2) + "M";
  if (a >= 1e4) return (n / 1e3).toFixed(1) + "K";
  if (a >= 1) return Number(n.toFixed(4)).toString();
  return Number(n.toPrecision(4)).toString();
}
const count = (n) => (Number.isFinite(n) ? n.toLocaleString("en-US") : "—");
const shortAddr = (a) => (isAddr(a) ? a.slice(0, 6) + "…" + a.slice(-4) : String(a || ""));

// ----------------------------------------------------- favourites (S3.5)
/// THE TOKENS THIS BROWSER WATCHES: a list of addresses in localStorage, and
/// nowhere else - no request carries it, no page sends it. Each entry may
/// carry the notification rule chosen for it (notify.js).
const WATCH_KEY = "curb.watch/1";
/// The price moves a watched token can notify at, in percent.
const MOVES = [5, 10, 25, 50];
function watchList() {
  try {
    const j = JSON.parse(localStorage.getItem(WATCH_KEY) || "[]");
    return Array.isArray(j) ? j.filter((e) => e && isAddr(e.token)).map((e) => ({ token: e.token.toLowerCase(),
      sym: typeof e.sym === "string" ? e.sym.slice(0, 16) : "", notify: !!e.notify, move: MOVES.includes(Number(e.move)) ? Number(e.move) : 10 })) : [];
  } catch { return []; }
}
function saveWatch(list) {
  try { localStorage.setItem(WATCH_KEY, JSON.stringify(list)); } catch { /* private mode: kept for the visit only */ }
  window.dispatchEvent(new CustomEvent("curb:watch", { detail: list }));
}
const watching = (token) => watchList().some((e) => same(e.token, token));
function setWatching(token, on, sym = "") {
  const list = watchList().filter((e) => !same(e.token, token));
  if (on) list.push({ token: String(token).toLowerCase(), sym: String(sym || "").slice(0, 16), notify: false, move: 10 });
  saveWatch(list);
  return on;
}
function setRule(token, rule) {
  const list = watchList().map((e) => (same(e.token, token) ? { ...e, ...rule } : e));
  saveWatch(list);
}

/// A STAR BUTTON for a token: pressed while watched. Pages put it beside a
/// token's name; it keeps itself in step with every other star on the page.
function starButton(token, sym) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "cStar";
  b.dataset.token = String(token).toLowerCase();
  const paint = () => {
    const on = watching(token);
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.setAttribute("aria-label", (on ? "Stop watching " : "Watch ") + (sym ? "$" + sym : "this token"));
    b.title = on ? "Watching - kept in this browser only" : "Watch - kept in this browser only";
    b.textContent = on ? "★" : "☆";
  };
  paint();
  b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); setWatching(token, !watching(token), sym); });
  window.addEventListener("curb:watch", paint);
  return b;
}

window.CurbPersonal = {
  SEL, STATUS, STATE_VIEW, HOLDER_SHARING_ENABLED, ZERO, WATCH_KEY, MOVES,
  decodePage, readLaunches, readMeta, readUsd, readPools, priceOf, readStats, statsOf, readHistory, readCut,
  readClaimable, readPaid, readBalances, onSiteChain,
  toFloat, usd, amount, count, shortAddr, same, isAddr,
  watchList, watching, setWatching, setRule, starButton,
};
})();
