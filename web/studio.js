// THE LAUNCH STUDIO: what the launch form adds before anything is signed.
//
//   the logo maker        a logo from the symbol, drawn here (promo.js logo) and
//                         put through the form's own image field and checks
//   the comparison        every offered asset: what a launch on it starts at and
//                         raises before it graduates, in dollars, and how many
//                         launches it has; a row picks the asset
//   the estimate          what the tax could earn a day and a month on a volume
//                         the creator types - none is filled in, and it says it
//                         is hypothetical
//   the sample trades     a first buy of $100, $1,000 and $10,000 on the new
//                         curve and selling it straight back, priced with the
//                         dev buy's arithmetic (app.js devBuyQuote, quoteSell)
//   the preview           the token's page as it will open, and its promotional
//                         image (promo.js banner) to download and post
//
// EVERYTHING HERE READS; NOTHING IS SENT. The form, its checks and its one send
// stay app.js's. A dollar figure needs the asset's own Chainlink feed (prices.js
// usdPerQuote); without one it is "—", never a guess, and an unread number is
// never shown as zero.
(function () {
"use strict";

const App = window.CurbApp;
const P = window.CurbPrices;
const Promo = window.CurbPromo;
const K = window.CurbKeccak;
if (!App || !P || !Promo || !K) return;

const $ = (id) => document.getElementById(id);
const TOKEN_VIEW = /\/token\/0x[0-9a-fA-F]{40}\/?$/.test(location.pathname);
const utf8Hex = (s) => Array.from(new TextEncoder().encode(s)).map((b) => b.toString(16).padStart(2, "0")).join("");
const sig = (s) => K.keccak256("0x" + utf8Hex(s)).slice(0, 10);
const SEL = {
  phantomQuote: sig("phantomQuote()"),
  graduationThreshold: sig("graduationThreshold()"),
  registry: sig("registry()"),
  launchCount: sig("launchCount()"),
  feeBps: sig("feeBps()"),
  creatorTaxBps: sig("creatorTaxBps()"),
  l1FeeUpperBound: sig("getL1FeeUpperBound(uint256)"),
};
/// WHAT A TRADE PAYS THE NETWORK, AT MOST ABOUT: a buy or a sale made straight
/// on the curve with the asset itself - measured at 172,991 gas for a buy on the
/// e2e fork, and held under TRADE_GAS by studio.spec for a real buy and sale -
/// at the endpoint's gas price now, plus Base's L1 data fee for a transaction
/// of TRADE_TX_BYTES, an upper bound from Base's own GasPriceOracle predeploy
/// (getL1FeeUpperBound takes the unsigned transaction's size). Such a call is
/// 100 bytes and the builder code 29 more, and the rest of a type-2
/// transaction at most 116: studio.spec holds a real one under this size. AN
/// APPROVAL, WRAPPING ETHER OR THE ROUTER'S ROUTE IS NOT IN IT - each is a
/// transaction of its own, and a two-hop route is longer than this - and the
/// note under the table says so.
const TRADE_GAS = 300000n;
const TRADE_TX_BYTES = 400n;
const GAS_ORACLE = "0x420000000000000000000000000000000000000F";
const WETH = "0x4200000000000000000000000000000000000006";
const SIZES = [100, 1000, 10000];
const COLOUR_NAMES = ["Blue", "Violet", "Green", "Amber", "Rose", "Cyan", "Slate", "Orange"];
const STATS_SCHEMA = "curb.stats/1";
const SITE_URL = "https://curbfun.xyz";

// ------------------------------------------------------------------ transport

let rpcId = 0;
const rpcHeaders = (url) => (window.CurbMulti && window.CurbMulti.headers ? window.CurbMulti.headers(url)
  : { "content-type": "application/json" });
async function rpcSend(url, method, params) {
  const res = await fetch(url, { method: "POST", headers: rpcHeaders(url),
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
  const body = await res.json();
  if (body && body.error) throw Object.assign(new Error(body.error.message || "error"), { code: body.error.code });
  if (!body || !("result" in body)) throw new Error("no result");
  return body.result;
}
/// A read through the endpoint the form reads (app.js chainCfg.rpc), gathered
/// with the page's other reads on the site's own endpoint (multicall.js).
function call(to, data) {
  const url = endpoint();
  const M = window.CurbMulti;
  if (!M || !M.on(url)) return rpcSend(url, "eth_call", [{ to, data }, "latest"]);
  return M.call(url, to, data, () => rpcSend(url, "eth_call", [{ to, data }, "latest"])).then((r) => {
    if (r.ok) return r.data;
    throw Object.assign(new Error("execution reverted"), { code: 3, data: r.data });
  });
}
const endpoint = () => ((App.state.chainCfg && App.state.chainCfg.rpc) || "").trim();
const word0 = (raw) => { const h = String(raw || "0x").replace(/^0x/, ""); return h.length >= 64 ? BigInt("0x" + h.slice(0, 64)) : null; };

// --------------------------------------------------------------------- format

const toFloat = P.toFloat;
/// Dollars to the cent from a dollar up, to three figures below it.
function money(x) {
  if (x === null || x === undefined || !isFinite(x)) return "—";
  if (x === 0) return "$0.00";
  const a = Math.abs(x);
  if (a >= 1) return (x < 0 ? "−$" : "$") + a.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (x < 0 ? "−$" : "$") + Number(a.toPrecision(3)).toString();
}
/// A per-token price: as many places as it takes to show three figures.
function unitPrice(x) {
  if (!isFinite(x) || x <= 0) return "—";
  if (x >= 1) return money(x);
  return "$" + x.toFixed(Math.min(20, Math.max(2, 2 - Math.floor(Math.log10(x))))).replace(/0+$/, "");
}
const signedPct = (f) => (f >= 0 ? "+" : "−") + Math.abs(f * 100).toFixed(2) + "%";
function tokens(raw) {
  const x = toFloat(raw, 18);
  if (x >= 1e9) return (x / 1e9).toFixed(2) + "B";
  if (x >= 1e6) return (x / 1e6).toFixed(2) + "M";
  if (x >= 1e3) return (x / 1e3).toFixed(1) + "K";
  return x.toLocaleString("en-US", { maximumFractionDigits: 2 });
}
/// A whole-unit amount to six significant figures, as typed: "0.0641239".
function sixFigures(x) {
  if (!(x > 0) || !isFinite(x)) return "";
  const d = Math.max(0, 5 - Math.floor(Math.log10(x)));
  return x.toFixed(Math.min(18, d)).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}
const display = (sym) => (App.displaySymbol ? App.displaySymbol(sym) : sym);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function table(head, rows) {
  const t = document.createElement("table");
  const th = document.createElement("thead");
  const hr = document.createElement("tr");
  for (const h of head) hr.append(el("th", "", h));
  th.append(hr);
  const tb = document.createElement("tbody");
  // EACH CELL NAMES ITS COLUMN, so a phone can stack a row as a card of
  // labelled figures (app.html, under 620px) instead of scrolling a table.
  for (const r of rows) {
    [...r.cells].forEach((c, i) => { if (head[i]) c.dataset.label = head[i]; });
    tb.append(r);
  }
  t.append(th, tb);
  return t;
}
function cell(main, sub, cls) {
  const td = el("td", cls || "", main);
  if (sub) td.append(el("small", "", sub));
  return td;
}

// --------------------------------------------------------- dollars per asset

/// DOLLARS PER WHOLE UNIT OF `quote`, kept a minute per endpoint and asset;
/// null while unread or when the asset has no feed that names itself. A read
/// that lands draws the studio again. A read that FAILED (usdPerQuote's
/// `failed`: a refused call, or a feed that answered nothing it can price) is
/// not an answer: no dollar figure is drawn from it, and it is asked again in
/// a few seconds, so a good answer puts the figures back without a reload.
const USD_FRESH_MS = 60_000;
const USD_RETRY_MS = 5_000;
const usd = new Map();
function usdPer(quote, decimals) {
  if (!quote) return null;
  const key = endpoint() + "|" + String(quote).toLowerCase();
  const hit = usd.get(key);
  if (hit && (hit.asking || Date.now() < hit.next)) return hit.per;
  const entry = { per: hit ? hit.per : null, next: Infinity, asking: true, src: hit ? hit.src : "", failed: false, first: !hit };
  usd.set(key, entry);
  P.usdPerQuote({ call, quote, decimals })
    .then((r) => {
      entry.per = r && r.per > 0 ? r.per : null;
      entry.src = entry.per === null ? "" : (r && r.src) || "";
      entry.failed = !!(r && r.failed);
    })
    .catch(() => { entry.per = null; entry.src = ""; entry.failed = true; })
    .finally(() => {
      entry.asking = false;
      entry.next = Date.now() + (entry.failed ? USD_RETRY_MS : USD_FRESH_MS);
      if (entry.failed) setTimeout(render, USD_RETRY_MS + 50);
      render();
    });
  return entry.per;
}

/// WHETHER THIS ASSET'S FIRST PRICE IS STILL ON ITS WAY: "…", where "—" says
/// there is none. One asked again after a failure stays "—" until it answers.
function usdWaiting(quote) {
  const e = usd.get(endpoint() + "|" + String(quote).toLowerCase());
  return !!e && e.asking && e.first;
}

/// THE NETWORK'S SHARE OF ONE TRADE, in wei: kept a minute per endpoint; null
/// while unread or when either read failed. A read that lands draws again.
const gasKept = new Map();
function gasPerTrade() {
  const url = endpoint();
  const hit = gasKept.get(url);
  if (hit && (hit.asking || Date.now() - hit.at < 60_000)) return hit.wei;
  const entry = { wei: hit ? hit.wei : null, at: Date.now(), asking: true };
  gasKept.set(url, entry);
  Promise.all([rpcSend(url, "eth_gasPrice", []), call(GAS_ORACLE, SEL.l1FeeUpperBound + TRADE_TX_BYTES.toString(16).padStart(64, "0"))])
    .then(([price, l1]) => {
      const p = BigInt(price), f = word0(l1);
      entry.wei = p > 0n && f !== null ? p * TRADE_GAS + f : null;
    })
    .catch(() => { entry.wei = null; })
    .finally(() => { entry.asking = false; entry.at = Date.now(); renderTrades(); });
  return entry.wei;
}

// --------------------------------------------------------------- the logo maker

function initLogo() {
  const box = $("logoSwatches");
  if (!box || !$("nImageFile")) return;
  box.replaceChildren(...Promo.COLOURS.map((c, i) => {
    const b = el("button");
    b.type = "button";
    b.style.background = c;
    b.dataset.colour = c;
    b.setAttribute("aria-pressed", "false");
    b.setAttribute("aria-label", COLOUR_NAMES[i] + " logo from the symbol");
    b.title = COLOUR_NAMES[i];
    b.addEventListener("click", () => makeLogo(c, b));
    return b;
  }));
  $("logoGen").hidden = false;
}
/// THE LOGO, THROUGH THE FIELD A CHOSEN FILE GOES THROUGH: a PNG file is put in
/// the image input and its change event fired, so app.js shrinks and checks it
/// exactly as it would a file from disk.
function makeLogo(colour, btn) {
  const ticker = ($("nSymbol").value || "").trim() || ($("nName").value || "").trim();
  const note = $("nImageNote");
  if (!ticker) { if (note) note.textContent = "Type a symbol first: the logo is made from it."; return; }
  const { canvas } = Promo.logo({ ticker, colour });
  canvas.toBlob((blob) => {
    if (!blob) { if (note) note.textContent = "This browser could not draw the logo."; return; }
    const file = new File([blob], "logo-" + Promo.monogram(ticker).toLowerCase() + ".png", { type: "image/png" });
    try {
      const dt = new DataTransfer();
      dt.items.add(file);
      $("nImageFile").files = dt.files;
    } catch {
      if (note) note.textContent = "This browser cannot hand a drawn logo to the form; choose a file instead.";
      return;
    }
    $("nImageFile").dispatchEvent(new Event("change", { bubbles: true }));
    for (const o of document.querySelectorAll("#logoSwatches button")) o.setAttribute("aria-pressed", String(o === btn));
  }, "image/png");
}

// ------------------------------------------------------------- the estimate

function taxNow() {
  try { return App.parseTax($("nTax").value); } catch { return null; }
}
function renderRevenue() {
  const out = $("simOut"), note = $("simNote"), input = $("simVolume");
  if (!out || !input) return;
  const text = (input.value || "").trim().replace(/^\$/, "");
  if (!text) { out.hidden = true; note.textContent = ""; return; }
  if (!/^\d{1,13}(\.\d{1,2})?$/.test(text) || !(Number(text) > 0)) {
    out.hidden = true;
    note.textContent = "Type a number of dollars, like 25000 - no commas.";
    return;
  }
  const vol = Number(text);
  const bps = taxNow();
  const platform = App.platformShareBps();
  if (bps === null || platform === null) {
    out.hidden = true;
    note.textContent = bps === null ? "The estimate appears once the creator tax is valid."
      : "The platform's share is read from the asset's factory; the estimate appears once it is.";
    return;
  }
  const sharing = App.shareWanted();
  const day = (b) => (vol * Number(b)) / 10000;
  const fmtBps = App.fmtBps;
  const row = (label, b, key) => {
    const tr = document.createElement("tr");
    tr.dataset.k = key;
    tr.append(cell(label + " · " + fmtBps(b)), cell(money(day(b))), cell(money(day(b) * 30)));
    return tr;
  };
  out.replaceChildren(table(["On $" + vol.toLocaleString("en-US") + " a day", "A day", "30 days"], [
    row("The trade fee", bps, "fee"),
    row("Platform", platform, "platform"),
    row(sharing ? "Your holders" : "You", bps - platform, "creator"),
  ]));
  out.hidden = false;
  note.textContent = "Hypothetical. " + (sharing
    ? "Holders are paid their share about hourly; at most 2% of each payout covers its gas. "
    : "You claim your share from the token's page. ") +
    "The same split applies on the curve and, after graduation, in its pool; the pool's own LP fee is separate " +
    "and not counted.";
}

// ---------------------------------------------------------- the sample trades

/// THE CURVE THE FIRST PUBLIC BUY MEETS: the new curve's reserves (phantomQuote
/// against the whole supply), after the creator's own first buy when the form
/// has one - priced by app.js devBuyQuote, with the form's tax and the
/// platform's share as read. null when something it needs is not known.
///   { r, sellable, fees, dev }   dev: the dev buy's quote, or null
function firstCurve(c) {
  const base = App.devBuyQuote(0n);
  if (!base) return null;
  const reserved = (c.supply * c.phantomQuote) / (c.phantomQuote + c.threshold);
  let r = { quote: c.phantomQuote, token: c.supply };
  let sellable = c.supply - reserved;
  const text = (($("nDevBuy") && $("nDevBuy").value) || "").trim();
  let dev = null;
  if (text) {
    let raw;
    try { raw = App.parseUnits(text, c.quoteDecimals); } catch { return { error: "dev" }; }
    if (raw > 0n) {
      dev = App.devBuyQuote(raw);
      if (!dev) return null;
      r = { quote: r.quote + dev.net, token: r.token - dev.out };
      sellable -= dev.out;
    }
  }
  return { r, sellable, fees: base.fees, dev };
}
/// ONE SIZE: a buy of `raw` of the asset on that curve (app.js quoteBuy, the
/// curve contract's own arithmetic) and, unless it filled the curve, the
/// tokens sold straight back on the reserves the buy left (quoteSell).
///
/// A BUY THAT TAKES THE LAST SELLABLE TOKEN FILLS THE CURVE, CLAMPED OR NOT.
/// It was "full" only when quoteBuy clamped it, so a buy that came out at
/// exactly what was left was offered a sale back the curve refuses: with
/// nothing left to sell it is readyToGraduate, and sell() reverts
/// CurveGraduated (PonsV2BondingCurve; Codex, Sprint 2 review).
function sampleTrade(at, raw) {
  if (at.sellable <= 0n) return null;
  const q = App.quoteBuy(raw, at.r, at.fees, at.sellable);
  if (!q || q.unpriceable || q.out <= 0n) return null;
  const full = q.clamped || q.out >= at.sellable;
  const after = { quote: at.r.quote + q.net, token: at.r.token - q.out };
  const back = full ? null : App.quoteSell(q.out, after, at.fees);
  return { ...q, full, back, after };
}
/// The gas a buy or a sale straight on the curve is priced at, in words.
const GAS_WORDS = "300,000 gas at the gas price now, plus Base's L1 data fee for a " + TRADE_TX_BYTES + "-byte transaction";
function renderTrades() {
  const out = $("tradesOut"), note = $("tradesNote");
  if (!out) return;
  const c = App.state.ctx;
  const say = (t) => { out.hidden = true; out.replaceChildren(); note.textContent = t; };
  if (!c || !c.supply || !c.phantomQuote || !c.threshold) { say("Priced from the paired asset's factory once one is read."); return; }
  if (taxNow() === null) { say("Priced once the creator tax is valid."); return; }
  if (!c.platformKnown) { say("Priced once the platform's share is read from the factory."); return; }
  const per = usdPer(c.quote, c.quoteDecimals);
  const sym = display(c.quoteSym);
  if (per === null) {
    const e = usd.get(endpoint() + "|" + String(c.quote).toLowerCase());
    say(e && e.asking ? "Reading " + sym + "'s dollar price…"
      : e && e.failed ? sym + "'s dollar price could not be read just now; asking again in a few seconds."
        : "No dollar price of " + sym + " could be read, so the sizes cannot be set in dollars.");
    return;
  }
  const at = firstCurve(c);
  if (!at) { say("Priced once the curve's terms are read."); return; }
  if (at.error) { say("Priced once the first-buy amount is a valid number."); return; }
  const ticker = ($("nSymbol").value || "").trim() || "tokens";
  const buys = [], sells = [];
  const dollars = (raw) => money(toFloat(raw, c.quoteDecimals) * per);
  for (const size of SIZES) {
    const text = sixFigures(size / per);
    let raw;
    try { raw = App.parseUnits(text, c.quoteDecimals); } catch { raw = 0n; }
    const t = raw > 0n ? sampleTrade(at, raw) : null;
    const tr = document.createElement("tr");
    tr.dataset.size = String(size);
    const sr = document.createElement("tr");
    sr.dataset.sellSize = String(size);
    const label = "$" + size.toLocaleString("en-US");
    if (!t) {
      tr.append(cell(label, text + " " + sym), cell("—"), cell("—"), cell("—"), cell("—"));
      sr.append(cell("—", "the " + label + " buy"), cell("—"), cell("—"), cell("—"), cell("—"), cell("—"));
      buys.push(tr); sells.push(sr);
      continue;
    }
    tr.dataset.quoteRaw = raw.toString();
    tr.dataset.spentRaw = t.spent.toString();
    tr.dataset.tokensRaw = t.out.toString();
    if (t.full) tr.dataset.full = "true";
    if (t.back) tr.dataset.backRaw = t.back.out.toString();
    const spentUsd = toFloat(t.spent, c.quoteDecimals) * per;
    // THE SWAP CARD'S IMPACT (app.js curveImpact): the tokens the net amount
    // would buy at the curve's price now, against what it pays out.
    const imp = App.curveImpact({ side: "buy", q: t, reserves: at.r });
    const shareOf = Number((t.out * 1000000n) / c.supply) / 10000;
    tr.append(
      cell(label, text + " " + sym),
      cell(tokens(t.out) + " $" + ticker, t.full
        ? "fills the curve: spends " + sixFigures(toFloat(t.spent, c.quoteDecimals)) + " " + sym + ", refunds the rest"
        : shareOf.toFixed(2) + "% of supply"),
      cell(unitPrice(spentUsd / toFloat(t.out, 18))),
      cell(imp && imp.bps !== null ? App.impactText(imp.bps) : "—",
        imp && imp.after >= 1.5 ? "price then " + (imp.after >= 10 ? Math.round(imp.after) : imp.after.toFixed(1)) + "×" : ""),
      cell(dollars(t.fee + t.tax)),
    );
    // THE SALE OF WHAT IT BOUGHT, ON THE RESERVES THE BUY LEFT: what it pays,
    // per token, its own impact (the tokens at the curve's price then, against
    // what the sale grosses) and its own fee - the same four a buy shows.
    if (t.back) {
      const simp = App.curveImpact({ side: "sell", q: t.back, amount: t.out, reserves: t.after });
      sr.append(
        cell(tokens(t.out) + " $" + ticker, "the " + label + " buy"),
        cell(dollars(t.back.out), sixFigures(toFloat(t.back.out, c.quoteDecimals)) + " " + sym),
        cell(unitPrice((toFloat(t.back.out, c.quoteDecimals) * per) / toFloat(t.out, 18))),
        cell(simp && simp.bps !== null ? App.impactText(simp.bps) : "—"),
        cell(dollars(t.back.fee + t.back.tax)),
        cell(signedPct(Number((t.back.out * 1000000n) / t.spent) / 1000000 - 1), "", "bad"),
      );
    } else {
      sr.append(cell(tokens(t.out) + " $" + ticker, "the " + label + " buy"), cell("—", "the curve is closed"),
        cell("—"), cell("—"), cell("—"), cell("—"));
    }
    buys.push(tr); sells.push(sr);
  }
  const buyTable = table(["Buy", "You get", "Avg. price", "Price impact", "Fee paid"], buys);
  buyTable.dataset.k = "buys";
  const sellTable = table(["Sell it straight back", "You get", "Avg. price", "Price impact", "Fee paid", "Round trip"], sells);
  sellTable.dataset.k = "sells";
  out.replaceChildren(buyTable, sellTable);
  out.hidden = false;
  const s = usd.get(endpoint() + "|" + String(c.quote).toLowerCase());
  const gasWei = gasPerTrade();
  const perEth = usdPer(WETH, 18);
  const gasUsd = gasWei !== null && perEth !== null ? toFloat(gasWei, 18) * perEth : null;
  out.dataset.gasWei = gasWei === null ? "" : gasWei.toString();
  // WHAT THE GAS FIGURE COVERS, SAID: one buy or one sale made straight on
  // the curve with the asset itself. Not an approval before it, not wrapping
  // ether, not the router's route through another asset - each of those is a
  // transaction of its own size, and a two-hop route alone is longer than the
  // size priced here (Codex, Sprint 2 review).
  note.textContent = (at.dev ? "After your own first buy. " : "") +
    "In dollars by " + ((s && s.src) || sym + "'s price") + ". The fee is the launch's trade fee, taken on the " +
    "way in and again on the way out; each price impact is the curve's. A curve others have bought on already costs more " +
    "per token. " + (gasUsd !== null
      ? "Network gas is on top: up to about " + money(gasUsd) + " a trade for a buy or a sale made straight on the curve with " +
        sym + " itself (" + GAS_WORDS + "). An approval, wrapping ETH or a trade routed through another asset costs more."
      : "Network gas is on top and not counted here.") + (buys.some((r) => r.dataset.full)
    ? " A buy that fills the curve cannot be sold back on it: the curve closes and the launch graduates into its pool." : "");
}

// ------------------------------------------------------------- the comparison

const cmp = { assets: null, terms: new Map(), stats: undefined, count: null, view: "cards" };
/// THE OFFERED ASSETS: deployment.json's, held to the factories config.js
/// offers and does not hide - the asset strip's list (browse.js readAssets).
/// Read once; [] when the file cannot be read or is another chain's.
let assetsAsked = null;
function loadAssets() {
  if (!assetsAsked) assetsAsked = (async () => {
    try {
      const site = window.CURB_SITE || {};
      const res = await fetch("/agents/deployment.json", { signal: AbortSignal.timeout(10000) });
      const d = res.ok ? await res.json() : null;
      const listed = (site.factories || []).map((f) => String(f).toLowerCase());
      const hidden = (site.hiddenFactories || []).map((f) => String(f).toLowerCase());
      const addr = (s) => typeof s === "string" && /^0x[0-9a-fA-F]{40}$/.test(s);
      return !d || d.chainId !== site.chainId || !Array.isArray(d.assets) ? [] : d.assets.filter((a) => a &&
        typeof a.symbol === "string" && /^[A-Za-z0-9]{1,12}$/.test(a.symbol) && (a.kind === "coin" || a.kind === "stock") &&
        addr(a.token) && addr(a.factory) && Number.isInteger(a.decimals) && a.hidden !== true &&
        listed.includes(a.factory.toLowerCase()) && !hidden.includes(a.factory.toLowerCase()))
        .map((a) => ({ symbol: a.symbol, kind: a.kind, token: a.token.toLowerCase(), factory: a.factory.toLowerCase(), decimals: a.decimals }));
    } catch { return []; }
  })();
  return assetsAsked;
}
async function readCompare() {
  if (cmp.assets) return;
  cmp.assets = await loadAssets();
  if (!cmp.assets.length) return;
  $("quoteView").hidden = false;
  // EACH FACTORY'S TERMS, read from the factory itself, as app.js reads them.
  for (const a of cmp.assets) {
    Promise.all([call(a.factory, SEL.phantomQuote), call(a.factory, SEL.graduationThreshold)])
      .then(([p, t]) => cmp.terms.set(a.factory, { phantom: word0(p), threshold: word0(t) }))
      .catch(() => cmp.terms.set(a.factory, { error: true }))
      .finally(renderCompare);
  }
  readCounts();
}
/// HOW MANY LAUNCHES EACH ASSET HAS, from stats.json, with the registry's count
/// to hold the file to (countOf).
async function readCounts() {
  const site = window.CURB_SITE || {};
  const own = typeof site.rpc === "string" ? site.rpc.trim() : "";
  if (!own || endpoint() !== own || !Number.isSafeInteger(site.chainId)) { cmp.stats = null; renderCompare(); return; }
  try {
    const [res, reg] = await Promise.all([
      fetch("/sharing/" + site.chainId + "/stats.json", { signal: AbortSignal.timeout(10000) }),
      call(cmp.assets[0].factory, SEL.registry),
    ]);
    const j = res.ok ? await res.json() : null;
    cmp.stats = j && j.schema === STATS_SCHEMA && j.chainId === site.chainId && j.launches && typeof j.launches === "object" &&
      j.totals && typeof j.totals === "object" ? j : null;
    const registry = "0x" + String(reg).replace(/^0x/, "").slice(24);
    const n = word0(await call(registry, SEL.launchCount));
    cmp.count = n === null ? null : Number(n);
  } catch { cmp.stats = cmp.stats || null; }
  renderCompare();
}
/// AN ASSET'S LAUNCHES, ONLY FROM A FILE THAT HOLDS EVERY LAUNCH: its totals
/// summing to its entries, and those to the registry's count. A file short of
/// one cannot say which asset it is short on, so a count it still names may be
/// stale - every count is "—" until the index catches up (Codex, Sprint 2
/// review). An asset the whole file leaves out has none.
function countOf(a) {
  const j = cmp.stats;
  if (!j) return null;
  const entries = Object.keys(j.launches).length;
  let sum = 0;
  for (const x of Object.values(j.totals)) { if (!x || !Number.isSafeInteger(x.launches) || x.launches < 0) return null; sum += x.launches; }
  if (sum !== entries || cmp.count !== entries) return null;
  return Object.prototype.hasOwnProperty.call(j.totals, a.token) ? j.totals[a.token].launches : 0;
}
function renderCompare() {
  const box = $("quoteCompare"), tbl = $("cmpTable");
  if (!box || !tbl || !cmp.assets || !cmp.assets.length) return;
  for (const b of document.querySelectorAll("#quoteView [data-view]")) b.setAttribute("aria-pressed", String(b.dataset.view === cmp.view));
  const compare = cmp.view === "compare";
  box.hidden = !compare;
  if ($("quoteTabs")) $("quoteTabs").hidden = compare;
  if ($("quoteGrid")) $("quoteGrid").hidden = compare;
  if (!compare) return;
  const chosen = String((App.state.chainCfg && App.state.chainCfg.factory) || "").toLowerCase();
  const offered = new Set([...document.querySelectorAll("#quotePick option")].map((o) => o.value.toLowerCase()).filter(Boolean));
  const rows = cmp.assets.map((a) => {
    const tr = document.createElement("tr");
    tr.dataset.asset = a.symbol;
    tr.dataset.factory = a.factory;
    tr.tabIndex = offered.has(a.factory) ? 0 : -1;
    tr.setAttribute("aria-selected", String(a.factory === chosen));
    const per = usdPer(a.token, a.decimals);
    const t = cmp.terms.get(a.factory);
    const inUsd = (raw) => (t && !t.error && raw !== null && per !== null ? money(toFloat(raw, a.decimals) * per) : "—");
    const figure = (raw) => (!t || (!t.error && raw !== null && usdWaiting(a.token)) ? "…" : inUsd(raw));
    const units = (raw) => (t && !t.error && raw !== null ? sixFigures(toFloat(raw, a.decimals)) + " " + display(a.symbol) : "");
    const name = el("span", "cmpAsset");
    const logo = App.assetLogo ? App.assetLogo(a.symbol) : "";
    if (logo) {
      const img = el("img");
      img.alt = "";
      img.addEventListener("error", () => img.remove());
      img.src = logo;
      name.append(img);
    }
    name.append(document.createTextNode(display(a.symbol)));
    const first = el("td");
    first.append(name);
    const n = countOf(a);
    const start = cell(figure(t && t.phantom));
    start.dataset.k = "start";
    start.title = t ? units(t.phantom) : "";
    const raise = cell(figure(t && t.threshold));
    raise.dataset.k = "raise";
    raise.title = t ? units(t.threshold) : "";
    const count = cell(cmp.stats === undefined ? "…" : n === null ? "—" : n.toLocaleString("en-US"));
    count.dataset.k = "launches";
    tr.append(first, cell(a.kind === "stock" ? "Tokenized stock" : "Coin", "", "cmpKind"), start, raise, count);
    const pick = () => {
      if (!offered.has(a.factory)) return;
      const sel = $("quotePick");
      const opt = [...sel.options].find((o) => o.value.toLowerCase() === a.factory);
      if (!opt) return;
      sel.value = opt.value;
      sel.dispatchEvent(new Event("change"));
      renderCompare();
    };
    tr.addEventListener("click", pick);
    tr.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } });
    return tr;
  });
  tbl.replaceChildren(...table(["Asset", "Kind", "Starting market cap", "Raise to graduate", "Launches"], rows).childNodes);
  $("cmpNote").textContent = "Each asset's factory sets what a launch on it starts at and raises before it graduates; " +
    "both in dollars by the asset's Chainlink feed, \"—\" where there is none. Launches as Curb's index last counted " +
    "them. A tokenized stock is issued by others: a launch token gives no claim on any share or company.";
}

// ------------------------------------------------------------- the preview

/// WHETHER THIS IS CURB'S OWN DEPLOYMENT ON BASE: the site's config names Base
/// and a lens, the page reads that lens, and the endpoint answers Base's chain
/// id. Only then does the promotional image say "on Base", and only then are a
/// post to X and to Telegram offered - a fork's launch, or another
/// deployment's, was drawn "Live on Base" (Codex, Sprint 2 review). The chain
/// id is asked once per endpoint and lens; a failed ask is asked again.
const officialAsked = new Map();
function officialDeployment() {
  const site = window.CURB_SITE || {};
  const cfg = App.state.chainCfg || {};
  const lens = String(cfg.lens || "").trim().toLowerCase();
  const url = endpoint();
  if (site.chainId !== 8453 || typeof site.lens !== "string" || !lens || lens !== site.lens.trim().toLowerCase() || !url) {
    return Promise.resolve(false);
  }
  const key = url + "|" + lens;
  if (!officialAsked.has(key)) {
    officialAsked.set(key, rpcSend(url, "eth_chainId", []).then((id) => parseInt(id, 16) === 8453)
      .catch(() => { officialAsked.delete(key); return false; }));
  }
  return officialAsked.get(key);
}

/// What the promotional image says about the launch in the form.
function formFacts() {
  const c = App.state.ctx;
  const bps = taxNow();
  const kind = c ? cmpKind(c.quote) : "";
  return {
    ticker: ($("nSymbol").value || "").trim(),
    name: ($("nName").value || "").trim(),
    paired: c && c.quoteSym ? display(c.quoteSym) : "",
    quote: c ? String(c.quote || "").toLowerCase() : "",
    // THE ASSET'S KIND AS deployment.json SAYS IT - null while that list is
    // unread, and the image then says what a launch token is not, of any
    // asset. It was false, and a stock pair's image lost its warning.
    stock: kind === "stock" ? true : kind === "coin" ? false : null,
    taxBps: bps === null ? null : Number(bps),
    holders: App.shareWanted(),
    image: App.image || "",
  };
}
function cmpKind(quote) {
  const a = (cmp.assets || []).find((x) => x.token === String(quote || "").toLowerCase());
  return a ? a.kind : "";
}

/// THE PAGE AS IT WILL OPEN, which is after the creator's first buy when the
/// form has one: the launch makes it in its own transaction
/// (CurbLaunchFactory.launch), so the token's page never shows the curve
/// without it. It showed the opening reserves, 0% and no trades whatever the
/// first buy was (Codex, Sprint 2 review). The reserves are firstCurve's - the
/// sample trades' starting point - and the raise is the buy's net, what the
/// curve's real reserve holds after its fee and tax.
///   { quote, token, real, trades, dev } in raw units, or null when the
///   curve's terms are not read; { error } when the first buy is not a number.
function openingState(c) {
  if (!c || !c.supply || !c.phantomQuote || !c.threshold) return null;
  const at = firstCurve(c);
  if (!at) return null;
  if (at.error) return { error: at.error };
  return { quote: at.r.quote, token: at.r.token, real: at.dev ? at.dev.net : 0n, trades: at.dev ? 1 : 0, dev: at.dev };
}
function previewBody(f) {
  const c = App.state.ctx;
  const body = $("pvBody");
  body.replaceChildren();
  body.append(el("span", "pvTag", "Preview · not launched"));
  const card = el("div", "tvCard");
  const head = el("div", "tvHead");
  const img = el("span", "tvImg");
  if (f.image) {
    const i = el("img");
    i.alt = "";
    i.src = f.image;
    img.append(i);
  } else {
    img.append(el("i", "", (Array.from(f.ticker || f.name || "?")[0] || "?").toUpperCase()));
  }
  const who = el("div", "tvWho");
  who.append(el("div", "tvName", f.name || "Your token"));
  const symRow = el("div", "tvSymRow");
  symRow.append(el("span", "", f.ticker ? "$" + f.ticker : "ticker"));
  if (f.paired) symRow.append(el("span", "tvPair", f.paired));
  who.append(symRow);
  head.append(img, who, el("span", "tvStatus", "Bonding"));
  card.append(head);
  const desc = ($("nDesc") ? $("nDesc").value || "" : "").trim();
  card.append(el("p", "tvDesc", desc || "No description."));
  const links = el("div", "tvLinks");
  for (const [id, label] of [["nSite", "Website"], ["nX", "X"], ["nTg", "Telegram"]]) {
    const v = ($(id) && $(id).value || "").trim();
    if (v) links.append(el("span", "pvLinkChip tvAsset", label));
  }
  if (links.childNodes.length) { links.style.marginTop = "12px"; card.append(links); }
  const per = c ? usdPer(c.quote, c.quoteDecimals) : null;
  const open = openingState(c);
  const known = open && !open.error;
  if (known) {
    card.dataset.quoteReserve = open.quote.toString();
    card.dataset.tokenReserve = open.token.toString();
    card.dataset.real = open.real.toString();
  }
  // A WHOLE TOKEN'S PRICE IN THE ASSET, then in dollars; the market cap is the
  // whole supply at it, as the token page reckons one.
  const unit = known ? toFloat(open.quote, c.quoteDecimals) / toFloat(open.token, 18) : null;
  const priceUsd = unit !== null && per !== null ? unit * per : null;
  const mcapUsd = priceUsd !== null ? priceUsd * toFloat(c.supply, 18) : null;
  const stats = el("div", "tvStats");
  stats.style.marginTop = "14px";
  const stat = (label, v, k) => { const d = el("div"); d.append(el("span", "", label)); const b = el("b", "", v); if (k) b.dataset.k = k; d.append(b); stats.append(d); };
  stat("Price", unitPrice(priceUsd), "price");
  stat("Market cap", mcapUsd !== null ? money(mcapUsd) : "—", "mcap");
  stat("To graduation", known ? (Number((open.real * 10000n) / c.threshold) / 100).toFixed(1) + "%" : "—", "progress");
  stat("Trades", known ? String(open.trades) : "—", "trades");
  card.append(stats);
  if (open && open.error) card.append(el("p", "tvDesc", "The first-buy amount is not a number yet, so the figures wait for it."));
  if (known && open.dev) {
    const sym = display(c.quoteSym);
    card.append(el("p", "tvDesc", "After your own first buy: " + sixFigures(toFloat(open.dev.spent, c.quoteDecimals)) + " " + sym +
      " for " + (Number(open.dev.shareBps) / 100).toFixed(2) + "% of the supply, made in the launch's own transaction."));
  }
  const platform = App.platformShareBps();
  const line = f.taxBps === null || platform === null ? "" : "Trade fee " + App.fmtBps(f.taxBps) + " · " +
    App.fmtBps(f.taxBps - Number(platform)) + (f.holders ? " paid to holders" : " to the creator");
  if (line) card.append(el("p", "tvDesc", line));
  if (f.holders) card.append(el("p", "pvShare", "Holders receive the creator share, paid about hourly."));
  body.append(card);
}

let promoNow = null;
/// NOTHING OLD STAYS OFFERED WHILE A NEW IMAGE IS DRAWN: the download, the X
/// link and the Telegram link go until it is done, so neither the last image
/// nor the last post's words can be taken for the new one (Codex, Sprint 2
/// review). Returns the drawing's number; a newer one makes an older one stop.
function promoReset() {
  promoNow = null;
  drawPromo.seq = (drawPromo.seq || 0) + 1;
  $("pvCanvas").replaceChildren(el("p", "fhint", "Drawing…"));
  if ($("pvDownload")) $("pvDownload").disabled = true;
  for (const id of ["pvX", "pvTg"]) {
    const a = $(id);
    if (a) { a.hidden = true; a.removeAttribute("href"); }
  }
  return drawPromo.seq;
}
/// A TICKER AS A POST MAY CARRY IT: letters and digits only, as token.js
/// shareSymbol allows - anything else is left out of the words, not put in.
const plain = (s) => (typeof s === "string" && /^[A-Za-z0-9]{1,20}$/.test(s) ? s : "");
async function drawPromo(f, live, url, mine, links = true) {
  const official = await officialDeployment();
  if (mine !== drawPromo.seq) return;
  const { canvas, lines } = await Promo.banner({ ticker: f.ticker || "TICKER", name: f.name, paired: f.paired || "—", stock: f.stock,
    taxBps: f.taxBps, holders: f.holders, image: f.image, live, official, graduated: !!f.graduated });
  if (mine !== drawPromo.seq) return;
  canvas.dataset.lines = JSON.stringify(lines);
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", lines.join(" · "));
  $("pvCanvas").replaceChildren(canvas);
  promoNow = { canvas, ticker: f.ticker || "token" };
  if ($("pvDownload")) $("pvDownload").disabled = false;
  // A POST ONLY FROM CURB'S OWN DEPLOYMENT ON BASE, in words the image agrees with.
  if (!official || !links) return;
  const t = plain(f.ticker), pair = plain(f.paired);
  const text = (live ? (t ? "$" + t + " is live on Curb" : "Live on Curb") : (t ? "Launching $" + t + " on Curb" : "Launching on Curb")) +
    (pair ? ", paired with " + pair : "") + (f.holders ? ". Holders receive the creator share." : ".");
  const s = Promo.shareLinks(text, url);
  $("pvX").href = s.x;
  $("pvTg").href = s.telegram;
  $("pvX").hidden = $("pvTg").hidden = false;
}

function openPreview() {
  const d = $("pvDialog");
  if (!d) return;
  const f = formFacts();
  $("pvTitle").textContent = "Preview";
  $("pvSub").textContent = "Not launched yet: this is how its page will open.";
  $("pvBody").hidden = false;
  previewBody(f);
  // BEFORE A LAUNCH THE POST LINKS TO THE SITE, NOT TO THE DRAFT: a draft link
  // posted in public lets anyone launch the name first.
  drawPromo(f, false, SITE_URL, promoReset());
  if (!d.open) d.showModal();
}

/// THE PROMOTIONAL IMAGE FOR A LAUNCHED TOKEN, from its own page (token.js):
/// the same dialog with the image alone, linking to the page. "Live on Base"
/// and the X and Telegram links only on Curb's own deployment on Base
/// (officialDeployment): a fork's launch has no page at curbfun.xyz to link to.
/// @param o  { token, ticker, name, paired, quote, curve, holders, image, onBase, graduated }
async function promoForToken(o) {
  const d = $("pvDialog");
  if (!d) return;
  $("pvTitle").textContent = "Promo image";
  $("pvSub").textContent = "$" + o.ticker + " on Curb";
  $("pvBody").hidden = true;
  const mine = promoReset();
  if (!d.open) d.showModal();
  // THE TAX FROM THE CURVE ITSELF, which keeps it after graduation; the pool's
  // hook charges the same rate (FeeHook, written once from the registry).
  let taxBps = null;
  try {
    const [fee, tax] = await Promise.all([call(o.curve, SEL.feeBps), call(o.curve, SEL.creatorTaxBps)]);
    if (word0(fee) !== null && word0(tax) !== null) taxBps = Number(word0(fee) + word0(tax));
  } catch { taxBps = null; }
  const assets = await loadAssets();
  if (mine !== drawPromo.seq) return;
  const a = assets.find((x) => x.token === String(o.quote || "").toLowerCase());
  drawPromo({ ...o, stock: a ? a.kind === "stock" : null, taxBps, graduated: !!o.graduated }, true,
    SITE_URL + "/token/" + String(o.token).toLowerCase(), mine, !!o.onBase);
}

// ---------------------------------------------------------------------- start

function render() {
  if (TOKEN_VIEW) return;
  renderRevenue();
  renderTrades();
  renderCompare();
}

function init() {
  const d = $("pvDialog");
  if (d) {
    $("pvClose").addEventListener("click", () => d.close());
    d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
    $("pvDownload").addEventListener("click", () => {
      if (promoNow) Promo.download(promoNow.canvas, "curb-" + Promo.monogram(promoNow.ticker).toLowerCase() + ".png");
    });
  }
  if (TOKEN_VIEW) return;
  initLogo();
  if ($("simVolume")) $("simVolume").addEventListener("input", renderRevenue);
  // THE FIRST BUY'S FIELDS: app.js may hold the amount at its ceiling after
  // its own listener ran, so the trades are priced once that has settled.
  for (const id of ["nDevBuy", "nDevPct"]) {
    if ($(id)) $(id).addEventListener("input", () => setTimeout(renderTrades, 0));
  }
  if ($("previewBtn")) $("previewBtn").addEventListener("click", openPreview);
  for (const b of document.querySelectorAll("#quoteView [data-view]")) {
    b.addEventListener("click", () => { cmp.view = b.dataset.view; renderCompare(); });
  }
  readCompare();
  render();
}

window.CurbStudio = { render, openPreview, promoForToken, firstCurve, sampleTrade, openingState, officialDeployment,
  get compare() { return cmp; } };
init();

})();
