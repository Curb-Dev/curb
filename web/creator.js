// /creator (creator.html): A CREATOR'S LAUNCHES AND WHAT THEY DID.
//
// Whose: the address in ?a=, else the connected wallet - any creator can be
// looked up, as everything here is public on the chain. Which launches: every
// one the registry names that address the beneficiary of (lens record word 3),
// less those config.js hides. What of them:
//   - trading (volume, trades, traders, returning traders, new buyers by day,
//     holders by day, busiest hours) from each launch's history file
//     (creator-stats.js figures), as the site's index last wrote it;
//   - earned: the creator's fee lines in that file - the curve's sweeps and
//     the hook's fee lines - and, for a launch whose fees now go to its
//     holders, only those before the moment sharing began;
//   - claimable: read from the chain now, PER ASSET (personal.js
//     readClaimable), never per launch: the escrow and the hook keep one
//     balance per recipient and asset;
//   - paid to holders: each sharing launch's distributor's totalPaid0, now.
// Nothing here signs or sends. Claim is on the token's page.
(function () {
"use strict";
const P = window.CurbPersonal, C = window.CurbCreatorStats, Sh = window.CurbSharing, Ch = window.CurbCharts;
if (!P || !C || !Sh || !Ch || !window.CurbBar) return;
const $ = (id) => document.getElementById(id);
const WINDOW_DAYS = 30;
/// AT MOST THIS MANY BLOCK TIMES are asked of the endpoint for a visit, the
/// newest first, for history files written before the index kept times.
const TIMES_MAX = 300;

function say(t, err = false) {
  const m = $("msg");
  m.textContent = t;
  m.hidden = !t;
  m.className = err ? "err" : "";
}
function el(tag, attrs = {}, kids = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined) continue;
    if (k === "text") e.textContent = v;
    else if (k === "class") e.className = v;
    else e.setAttribute(k, v);
  }
  for (const k of [].concat(kids)) if (k !== null && k !== undefined) e.append(k);
  return e;
}

/// WHOSE PAGE: ?a= when it is an address, else the wallet.
const linked = () => { const a = new URLSearchParams(location.search).get("a"); return P.isAddr(a) ? a.toLowerCase() : null; };

// ----------------------------------------------------------------- money
/// AN AMOUNT PER ASSET AS ONE FIGURE: dollars when every asset in it has a
/// dollar price (each at its price now), else each asset's own amount -
/// never a guessed rate. { text, usd, parts }.
function money(map, assets) {
  const parts = [];
  let usd = 0, priced = true;
  for (const [q, v] of map) {
    if (v === null) return { text: "—", usd: NaN, parts: [] };
    const a = assets.get(q);
    if (!a || a.decimals === null) return { text: "—", usd: NaN, parts: [] };
    const n = P.toFloat(v, a.decimals);
    parts.push(P.amount(n) + " " + a.sym);
    if (a.per) usd += n * a.per; else priced = false;
  }
  if (!parts.length) return { text: "$0", usd: 0, parts };
  return priced ? { text: P.usd(usd), usd, parts } : { text: parts.join(" + "), usd: NaN, parts };
}
const addTo = (map, q, v) => {
  if (!map.has(q)) map.set(q, 0n);
  if (map.get(q) === null || v === null) map.set(q, null);
  else map.set(q, map.get(q) + v);
};

// ------------------------------------------------------------------ reading
/// THE TIMES OF BLOCKS a history file did not carry, from the endpoint: the
/// newest first, eight at a time, at most TIMES_MAX a visit.
async function readTimes(r, blocks) {
  const want = [...blocks].sort((a, b) => b - a).slice(0, TIMES_MAX);
  const got = new Map();
  for (let i = 0; i < want.length; i += 8) {
    const part = want.slice(i, i + 8);
    const res = await Promise.all(part.map((b) => r.rpc("eth_getBlockByNumber", ["0x" + b.toString(16), false]).catch(() => null)));
    part.forEach((b, j) => { const t = res[j] && parseInt(res[j].timestamp, 16); if (t > 0) got.set(b, t); });
  }
  return got;
}

async function load(who) {
  const cfg = window.CurbBar.config();
  const r = Sh.reader(cfg.rpc);
  const [chainHex, head] = await Promise.all([r.rpc("eth_chainId", []), r.head()]);
  const chainId = parseInt(chainHex, 16);
  const graduator = "0x" + String(await r.call(cfg.lens, P.SEL.graduator)).slice(-40);
  const { launches, hidden } = await P.readLaunches(r, cfg.lens);
  const mine = launches.filter((x) => P.same(x.beneficiary, who));
  const out = { who, chainId, head, rows: [], hidden, assets: new Map(), claim: new Map(), stats: null, cfg };
  if (!mine.length) return out;
  const [meta, pools, claim, paid, stats] = await Promise.all([
    P.readMeta(r, mine), P.readPools(r, mine), P.readClaimable(r, who, mine), P.readPaid(r, mine), P.readStats(chainId)]);
  await P.readUsd(r, meta.assets);
  out.assets = meta.assets;
  out.claim = claim;
  out.stats = stats;
  const files = await Promise.all(mine.map((x) => P.readHistory(chainId, x)));
  const cuts = await Promise.all(mine.map((x) => P.readCut(r, graduator, x)));
  // EACH LAUNCH'S FIGURES, first with the times its file carries.
  const times = files.map((f) => (f ? C.timesOf(f) : new Map()));
  const count = (i) => (files[i] ? C.figures(files[i], { token: mine[i].token, curve: mine[i].curve, status: mine[i].status,
    currency0: mine[i].status === 3 ? mine[i].currency0 : null, poolId: mine[i].status === 3 ? mine[i].poolId : null,
    distributor: mine[i].distributor }, { times: times[i], cut: cuts[i] || null }) : null);
  let figs = mine.map((_, i) => count(i));
  // THEN THE BLOCKS NO FILE TIMED, read once and counted again.
  const untimed = new Set();
  for (const f of figs) if (f) for (const b of f.untimed) untimed.add(b);
  if (untimed.size) {
    const got = await readTimes(r, untimed);
    if (got.size) {
      times.forEach((t) => { for (const [b, s] of got) t.set(b, s); });
      figs = mine.map((_, i) => count(i));
    }
  }
  mine.forEach((x, i) => {
    const m = meta.tokens.get(x.token) || {};
    const a = meta.assets.get(x.quote);
    const f = figs[i];
    const st = P.statsOf(stats, x);
    const price = a ? P.priceOf(x, a.decimals, pools.get(x.token)) : NaN;
    const supply = P.toFloat(x.supply, 18);
    out.rows.push({
      x, sym: m.sym || "", name: m.name || "", image: m.image || "", asset: a, quote: x.quote,
      price, mcap: isFinite(price) ? price * supply : NaN,
      // FROM THE FILE when there is one; stats.json's when not (its volume and
      // trade counts are the same index's); holders only from the file, which
      // leaves the curve and the pool's contracts out (stats.json counts them).
      volume: f ? f.volume.total : st ? BigInt(st.curveVolume) + BigInt(st.poolVolume) : null,
      trades: f ? f.counts.trades : st ? st.curveBuys + st.curveSells + st.poolSwaps : null,
      traders: f ? f.traders : st ? st.traders : null,
      returning: f ? f.returning : null,
      holders: f ? f.holders : null,
      earned: f && cuts[i] !== undefined ? f.earned : null,
      paid: paid.has(x.token) ? paid.get(x.token) : 0n,
      sharing: !!(x.distributor && !P.same(x.distributor, P.ZERO)),
      to: f ? f.to : null,
      figures: f,
    });
  });
  out.untimed = figs.reduce((n, f) => n + (f ? f.trades.filter((t) => t.t === null).length : 0), 0);
  return out;
}

// ------------------------------------------------------------------ drawing
const S = { data: null, pick: "all", run: 0 };

function chosen() {
  const rows = S.data.rows;
  return S.pick === "all" ? rows : rows.filter((r) => r.x.token === S.pick);
}

/// THE FIGURES FOR THE CHOSEN LAUNCHES: { tiles, card } - the card's are the
/// very strings the tiles show.
function figuresOf(rows) {
  const vol = new Map(), earned = new Map(), paid = new Map();
  let holders = 0, traders = 0, returning = 0, holdersKnown = rows.length > 0, tradersKnown = rows.length > 0;
  for (const r of rows) {
    addTo(vol, r.quote, r.volume);
    addTo(earned, r.quote, r.earned);
    if (r.sharing) addTo(paid, r.quote, r.paid);
    if (r.holders === null) holdersKnown = false; else holders += r.holders;
    if (r.traders === null || r.returning === null) tradersKnown = false; else { traders += r.traders; returning += r.returning; }
  }
  const assets = S.data.assets;
  const v = money(vol, assets), e = money(earned, assets), p = money(paid, assets);
  const one = rows.length === 1 ? rows[0] : null;
  const sharingAny = rows.some((r) => r.sharing);
  const tiles = [
    one ? ["mcap", "Market cap", isFinite(one.mcap) && one.asset && one.asset.per ? P.usd(one.mcap * one.asset.per)
      : isFinite(one.mcap) && one.asset ? P.amount(one.mcap) + " " + one.asset.sym : "—", one.x.status === 3 ? "at its pool's price now" : "at the curve's price now"]
      : ["launches", "Launches", P.count(rows.length), S.data.hidden ? S.data.hidden + " hidden by the site" : ""],
    ["volume", "Volume", v.text, v.parts.length > 1 && isFinite(v.usd) ? v.parts.join(" + ") : "every buy and sale, curve and pool"],
    ["earned", "Earned", e.text, sharingAny ? "before holder sharing began" : "swept and paid to you"],
    ["holders", "Holders", holdersKnown ? P.count(holders) : "—", rows.length > 1 ? "summed over your launches" : "the curve and pool not counted"],
    ["returning", "Returning traders", tradersKnown ? P.count(returning) : "—", tradersKnown ? "of " + P.count(traders) + " traded on two days or more" : ""],
    ["paid", "Paid to holders", sharingAny ? p.text : "—", sharingAny ? "by holder sharing, read now" : "none of these share fees"],
  ];
  // THE NUMBERS UNDER THE STRINGS, for the page's tests: per asset in base units.
  const perAsset = (m) => JSON.stringify(Object.fromEntries([...m].map(([q, x]) => [q, x === null ? null : x.toString()])));
  const raw = { launches: String(rows.length), volume: perAsset(vol), earned: perAsset(earned), paid: perAsset(paid),
    holders: holdersKnown ? String(holders) : "", returning: tradersKnown ? returning + "/" + traders : "", mcap: one && isFinite(one.mcap) ? String(one.mcap) : "" };
  return { tiles, v, e, raw };
}

function drawTiles(rows) {
  const { tiles, raw } = figuresOf(rows);
  $("pTiles").replaceChildren(...tiles.map(([k, label, value, sub]) =>
    el("div", { class: "pTile" + (k === "earned" || k === "paid" ? " good" : ""), "data-k": k, "data-raw": raw[k] }, [
      el("span", { class: "k", text: label }), el("b", { class: "v", text: value }), sub ? el("span", { class: "s", text: sub }) : null])));
}

function drawClaim() {
  const box = $("pClaim");
  const list = [];
  for (const [q, c] of S.data.claim) {
    const a = S.data.assets.get(q);
    if (!a) continue;
    const row = S.data.rows.find((r) => r.quote === q);
    const n = c.amount === null || a.decimals === null ? null : P.toFloat(c.amount, a.decimals);
    const where = row ? el("a", { href: window.CurbBar.withConfig("token/" + row.x.token), text: "Claim on $" + (row.sym || P.shortAddr(row.x.token)) + "'s page" }) : null;
    list.push(el("div", { class: "pAsset", "data-asset": q, "data-amount": c.amount === null ? "" : c.amount.toString() }, [
      el("div", {}, [el("b", { text: n === null ? "could not be read" : P.amount(n) + " " + a.sym }), " ",
        el("span", { text: n !== null && a.per ? "≈ " + P.usd(n * a.per) : "" })]),
      c.failed && c.amount !== null ? el("span", { text: "part could not be read" }) : null,
      n ? where : null]));
  }
  box.replaceChildren(...(list.length ? list : [el("p", { class: "pEmpty", text: "Nothing to claim." })]));
}

function drawPick() {
  const rows = S.data.rows;
  const nav = $("pPick");
  nav.hidden = rows.length < 2;
  const chip = (key, text) => {
    const b = el("button", { type: "button", "data-pick": key, "aria-pressed": S.pick === key ? "true" : "false", text });
    b.addEventListener("click", () => { S.pick = key; drawPicked(); });
    return b;
  };
  nav.replaceChildren(chip("all", "All launches"), ...rows.map((r) => chip(r.x.token, "$" + (r.sym || P.shortAddr(r.x.token)))));
}

function drawCharts(rows) {
  const today = Math.floor((S.data.head.ts || Date.now() / 1000) / C.DAY);
  const buyers = new Map();
  const holders = new Array(WINDOW_DAYS).fill(0);
  const hours = Array.from({ length: 7 }, () => new Array(24).fill(0));
  let any = false;
  for (const r of rows) {
    const f = r.figures;
    if (!f) continue;
    any = true;
    for (const [d, n] of f.newBuyers) buyers.set(d, (buyers.get(d) || 0) + n);
    C.series(f.holdersByDay, today, WINDOW_DAYS, true).forEach((p, i) => { holders[i] += p.value; });
    f.hours.forEach((row, wd) => row.forEach((n, h) => { hours[wd][h] += n; }));
  }
  const days = C.series(buyers, today, WINDOW_DAYS);
  Ch.daily($("pBuyers"), any ? days : [], { kind: "bars", label: "New buyers per day" });
  Ch.daily($("pHolders"), any ? days.map((p, i) => ({ day: p.day, value: holders[i] })) : [], { kind: "line", colour: "#3ddc97", label: "Holders at each day's end" });
  Ch.heat($("pHeat"), hours);
  if (!any) {
    for (const id of ["pBuyers", "pHolders"]) $(id).replaceChildren(el("p", { class: "pEmpty", text: "Not in the site's index yet." }));
  }
}

function drawList() {
  const rows = S.data.rows;
  const assets = S.data.assets;
  const head = el("tr", {}, ["Launch", "Market cap", "Volume", "Holders", "Traders", "Earned", ""].map((t) => el("th", { text: t })));
  const body = rows.map((r) => {
    const a = r.asset;
    const link = window.CurbBar.withConfig("token/" + r.x.token);
    const pic = r.image ? el("img", { src: r.image, alt: "", loading: "lazy", referrerpolicy: "no-referrer" })
      : el("span", { class: "mono", text: window.CurbPromo ? window.CurbPromo.monogram(r.sym) : "?" });
    if (!r.image) pic.style.background = window.CurbPromo ? window.CurbPromo.COLOURS[parseInt(r.x.token.slice(-2), 16) % window.CurbPromo.COLOURS.length] : "#334155";
    const status = r.x.status === 3 ? el("span", { class: "pChip grad", text: "Graduated" }) : el("span", { class: "pChip", text: "On its curve" });
    const share = r.sharing ? el("span", { class: "pChip share", text: "Holders earn" }) : null;
    const mc = isFinite(r.mcap) && a ? (a.per ? P.usd(r.mcap * a.per) : P.amount(r.mcap) + " " + a.sym) : "—";
    const one = (v) => money(new Map([[r.quote, v]]), assets).text;
    return el("tr", { "data-token": r.x.token }, [
      el("td", {}, el("div", { class: "pTok" }, [pic, el("div", {}, [el("a", { href: link, text: "$" + (r.sym || P.shortAddr(r.x.token)) }), status, share,
        el("small", { text: r.name || r.x.token })])])),
      el("td", { "data-label": "Market cap", "data-k": "mcap", text: mc }),
      el("td", { "data-label": "Volume", "data-k": "volume", text: r.volume === null ? "—" : one(r.volume) }),
      el("td", { "data-label": "Holders", "data-k": "holders", text: r.holders === null ? "—" : P.count(r.holders) }),
      el("td", { "data-label": "Traders", "data-k": "traders", text: r.traders === null ? "—" : P.count(r.traders) }),
      el("td", { "data-label": "Earned", "data-k": "earned", text: r.earned === null ? "—" : one(r.earned) }),
      el("td", { "data-label": "Watch" }, P.starButton(r.x.token, r.sym)),
    ]);
  });
  $("pList").replaceChildren(el("table", { class: "pList" }, [el("thead", {}, head), el("tbody", {}, body)]));
}

/// THE SHARE CARD (S3.3): the "All launches" tiles' own strings, drawn.
let shareCanvas = null;
function drawShare() {
  const d = S.data;
  const { tiles } = figuresOf(d.rows);
  const get = (k) => tiles.find((t) => t[0] === k);
  const site = window.CURB_SITE || {};
  const official = d.chainId === 8453 && site.chainId === 8453 && P.same(d.cfg.lens, site.lens);
  const top = d.rows.slice().sort((a, b) => (b.trades || 0) - (a.trades || 0))[0];
  const card = window.CurbPromo.statsCard({
    who: (d.you ? "My" : P.shortAddr(d.who) + "'s") + " launches on Curb",
    figures: [get("launches"), get("volume"), get("holders"), get("earned")].map((t) => [t[1], t[2]]),
    top: top && top.trades ? "Most traded: $" + (top.sym || P.shortAddr(top.x.token)) : "",
    official,
  });
  shareCanvas = card.canvas;
  const shown = $("pCardImg");
  shown.getContext("2d").drawImage(card.canvas, 0, 0);
  shown.dataset.lines = JSON.stringify(card.lines);
  const x = $("pShareX");
  x.hidden = !official;
  if (official) {
    const text = (d.you ? "My" : "These") + " launches on Curb: " + get("launches")[2] + " launched, " + get("volume")[2] + " volume, " +
      get("holders")[2] + " holders.";
    x.href = window.CurbPromo.shareLinks(text, "https://curbfun.xyz/creator?a=" + d.who).x;
  } else {
    x.removeAttribute("href");
  }
}
$("pDownload").addEventListener("click", () => { if (shareCanvas) window.CurbPromo.download(shareCanvas, "curb-creator-stats.png"); });

function drawAsOf() {
  const d = S.data;
  const tos = d.rows.map((r) => r.to).filter((t) => t !== null);
  const missing = d.rows.filter((r) => r.figures === null).length;
  const parts = [];
  if (tos.length) parts.push("Trading figures are the site's index to block " + Math.min(...tos).toLocaleString("en-US") + ".");
  if (missing) parts.push(missing + (missing === 1 ? " launch is" : " launches are") + " not in the index yet: " + (missing === 1 ? "its" : "their") + " holders and charts show —.");
  if (d.untimed) parts.push(d.untimed + (d.untimed === 1 ? " trade" : " trades") + " whose block time could not be read " + (d.untimed === 1 ? "is" : "are") + " counted but not in the daily charts.");
  parts.push("Claimable and paid to holders are read from the chain now (block " + d.head.number.toLocaleString("en-US") + "). Dollar figures use each asset's price now.");
  $("pAsOf").textContent = parts.join(" ");
}

function drawPicked() {
  for (const b of $("pPick").querySelectorAll("button")) b.setAttribute("aria-pressed", b.dataset.pick === S.pick ? "true" : "false");
  const rows = chosen();
  drawTiles(rows);
  drawCharts(rows);
}

function draw() {
  const d = S.data;
  const acc = window.CurbBar.account();
  d.you = !!acc && P.same(acc, d.who);
  const f = $("pFor");
  f.hidden = false;
  f.replaceChildren("Launches created by ", el("b", { text: d.who, title: d.who }), d.you ? " (you)" : "");
  if (!d.rows.length) {
    $("pBody").hidden = true;
    say(d.you ? "You have not launched a token yet." : "This address has not launched a token.");
    return;
  }
  say("");
  $("pBody").hidden = false;
  if (S.pick !== "all" && !d.rows.some((r) => r.x.token === S.pick)) S.pick = "all";
  drawPick();
  drawPicked();
  drawClaim();
  drawList();
  drawShare();
  drawAsOf();
}

async function main() {
  const seq = ++S.run;
  const cfg = window.CurbBar.config();
  if (!P.isAddr(cfg.lens)) {
    say(cfg.halfLink ? "This link names only half of what the page needs (an endpoint and a lens)." : "No lens is set.", true);
    return;
  }
  if (window.CurbBar.ready) await window.CurbBar.ready;
  const who = linked() || (window.CurbBar.account() ? window.CurbBar.account().toLowerCase() : null);
  $("pAddr").value = linked() || "";
  if (!who) {
    $("pBody").hidden = true;
    $("pFor").hidden = true;
    say("Connect a wallet to see your launches, or look up any creator's address above.");
    return;
  }
  say("Reading…");
  try {
    const d = await load(who);
    if (seq !== S.run) return;
    S.data = d;
    draw();
    document.getElementById("creatorPage").dataset.ready = "true";
  } catch (e) {
    if (seq !== S.run) return;
    say("Could not read: " + ((e && e.message) || e), true);
  }
}

$("pWho").addEventListener("submit", (e) => {
  e.preventDefault();
  const v = $("pAddr").value.trim();
  const q = new URLSearchParams(location.search);
  if (!v) q.delete("a");
  else if (P.isAddr(v)) q.set("a", v.toLowerCase());
  else { say("That is not an address: it should be 0x and 40 letters and digits.", true); return; }
  history.pushState(null, "", location.pathname + (q.toString() ? "?" + q.toString() : ""));
  S.pick = "all";
  main();
});
window.addEventListener("popstate", main);
let last;
// THE FIRST CALL (onAccount answers at once) READS THE PAGE, whoever it is for;
// later a wallet change reads it again only where the page is the wallet's.
window.CurbBar.onAccount((acc) => {
  if (acc === last) return;
  const first = last === undefined;
  last = acc;
  if (first || !linked()) main(); else if (S.data) draw();
});
let resize;
window.addEventListener("resize", () => { clearTimeout(resize); resize = setTimeout(() => { if (S.data && S.data.rows.length) drawCharts(chosen()); }, 150); });

window.CurbCreator = { money, figuresOf: (rows) => figuresOf(rows), state: () => S };
})();
