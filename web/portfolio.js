// /portfolio (portfolio.html): WHAT AN ADDRESS HOLDS AMONG CURB'S LAUNCHES.
//
// Whose: ?a= when it is an address, else the connected wallet. What:
//   - tokens held: balanceOf for EVERY launch (one gathering), each at its
//     price now - the curve's, or its pool's once graduated - and in dollars
//     by its asset's feed;
//   - holder fees: the readers of the Holder fees page (sharing-page.js
//     lineFor), the same figures, claimed there;
//   - launched: the launches the registry names it the beneficiary of, with
//     its creator's dashboard a link away;
//   - watching: this browser's list (personal.js), drawn from the same reads -
//     nothing is read for it alone, so no request says what is on it.
// Nothing here signs or sends.
(function () {
"use strict";
const P = window.CurbPersonal, Sh = window.CurbSharing, SP = window.CurbSharingPage;
if (!P || !Sh || !window.CurbBar) return;
const $ = (id) => document.getElementById(id);
function say(t, err = false) { const m = $("msg"); m.textContent = t; m.hidden = !t; m.className = err ? "err" : ""; }
function el(tag, attrs = {}, kids = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined) continue;
    if (k === "text") e.textContent = v; else if (k === "class") e.className = v; else e.setAttribute(k, v);
  }
  for (const k of [].concat(kids)) if (k !== null && k !== undefined) e.append(k);
  return e;
}
const linked = () => { const a = new URLSearchParams(location.search).get("a"); return P.isAddr(a) ? a.toLowerCase() : null; };

/// THE PICTURE BESIDE A TOKEN: its image, else its letters on a colour.
function pic(token, sym, image) {
  if (image) {
    const im = el("img", { src: window.CurbMeta.displayUrl(image), alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
    im.addEventListener("error", () => im.replaceWith(mono(token, sym)));
    return im;
  }
  return mono(token, sym);
}
function mono(token, sym) {
  const m = el("span", { class: "mono", text: window.CurbPromo ? window.CurbPromo.monogram(sym) : "?" });
  const C = window.CurbPromo ? window.CurbPromo.COLOURS : ["#334155"];
  m.style.background = C[parseInt(String(token).slice(-2), 16) % C.length];
  return m;
}
function tokenCell(r, extra = null, remote = true) {
  return el("div", { class: "pTok" }, [remote ? pic(r.x.token, r.sym, r.image) : mono(r.x.token, r.sym), el("div", {}, [
    el("a", { href: window.CurbBar.withConfig("token/" + r.x.token), text: "$" + (r.sym || P.shortAddr(r.x.token)) }), extra,
    el("small", { text: r.name || r.x.token })])]);
}

// ------------------------------------------------------------------ reading
/// EVERY LAUNCH, as the pages read them: the list, names, pictures, prices,
/// dollars - for every launch alike.
async function readMarket(r, lens) {
  const { launches, hidden } = await P.readLaunches(r, lens);
  const [meta, pools] = await Promise.all([P.readMeta(r, launches), P.readPools(r, launches)]);
  await P.readUsd(r, meta.assets);
  const rows = launches.map((x) => {
    const m = meta.tokens.get(x.token) || {};
    const a = meta.assets.get(x.quote) || null;
    const price = a ? P.priceOf(x, a.decimals, pools.get(x.token)) : NaN;
    return { x, sym: m.sym || "", name: m.name || "", image: m.image || "", asset: a, price,
      usd: isFinite(price) && a && a.per ? price * a.per : NaN };
  });
  return { rows, hidden, assets: meta.assets };
}

async function load(who) {
  const cfg = window.CurbBar.config();
  const r = Sh.reader(cfg.rpc);
  const [chainHex, head] = await Promise.all([r.rpc("eth_chainId", []), r.head()]);
  const chainId = parseInt(chainHex, 16);
  const market = await readMarket(r, cfg.lens);
  const bal = who ? await P.readBalances(r, who, market.rows.map((m) => m.x)) : new Map();
  // HOLDER FEES, as the Holder fees page reads them: every launch that shares.
  let fees = [], feesFailed = 0;
  if (who && SP && SP.lineFor) {
    const graduator = "0x" + String(await r.call(cfg.lens, P.SEL.graduator)).slice(-40);
    const sharing = await SP.sharingLaunches(r, cfg.lens, graduator);
    for (let i = 0; i < sharing.length; i += 6) {
      const got = await Promise.all(sharing.slice(i, i + 6).map((x) => SP.lineFor(r, x, who, head, chainId).catch(() => { feesFailed++; return null; })));
      for (const l of got) if (l) fees.push(l);
    }
  }
  return { who, chainId, head, market, bal, fees, feesFailed };
}

// ------------------------------------------------------------------ drawing
const S = { data: null, run: 0 };

/// HOW MANY OF THE LAUNCHES' BALANCES DID NOT ANSWER (Codex, final review 02):
/// a balance unread is not a balance of 0. An unread one is never in the list
/// or its total, and the page says how many there were - all of them unread
/// is "could not be read", never "$0" and "No Curb tokens held".
function unreadBalances() {
  const d = S.data;
  const rows = d.market.rows;
  return { of: rows.length, unread: rows.filter((m) => { const b = d.bal.get(m.x.token); return b === null || b === undefined; }).length };
}

function heldRows() {
  const d = S.data;
  return d.market.rows.map((m) => {
    const b = d.bal.get(m.x.token);
    const n = b === null || b === undefined ? null : P.toFloat(b, 18);
    return { ...m, balance: b, amount: n, value: n !== null && isFinite(m.usd) ? n * m.usd : NaN };
  }).filter((m) => m.balance !== null && m.balance !== undefined && m.balance > 0n)
    .sort((a, b) => (isFinite(b.value) ? b.value : -1) - (isFinite(a.value) ? a.value : -1));
}

function drawTiles(held, made) {
  const d = S.data;
  const total = held.reduce((t, h) => t + (isFinite(h.value) ? h.value : 0), 0);
  const unpriced = held.filter((h) => !isFinite(h.value)).length;
  const { of, unread } = unreadBalances();
  const none = of > 0 && unread === of;
  // EACH WARNING ITS OWN: balances not read, then tokens not priced in dollars.
  const holdSub = [unread ? (none ? "balances could not be read" : unread + " balance" + (unread === 1 ? "" : "s") + " not read") : "",
    unpriced ? unpriced + " not priced in dollars" : ""].filter(Boolean).join(" · ") || "at prices now";
  // A FEE LINE NOT READ - a token that did not answer, or a figure or a price
  // missing from one - is counted as not read, not as $0.
  const sum = (k) => {
    let t = 0, any = false, missing = d.feesFailed || 0;
    for (const l of d.fees) {
      if (l.per !== null && l[k] !== null) { t += P.toFloat(l[k], l.qd) * l.per; any = true; } else missing++;
    }
    return { value: any ? P.usd(t) : missing ? "—" : "$0", missing };
  };
  const feeSub = (said, f) => f.missing ? said + " · " + f.missing + " not read" : said;
  const earned = sum("earned0"), claim = sum("claim0");
  const tiles = [
    ["value", "Holdings", none ? "—" : P.usd(total), holdSub],
    ["held", "Tokens held", none ? "—" : P.count(held.length), unread && !none ? unread + " balance" + (unread === 1 ? "" : "s") + " not read" : ""],
    ["earned", "Holder fees earned", earned.value, feeSub("from tokens that share fees", earned)],
    ["claimable", "Claimable fees", claim.value, feeSub("claim on Holder fees", claim)],
    ["made", "Launched", P.count(made.length), made.length ? "see the creator dashboard" : ""],
    ["watching", "Watching", P.count(P.watchList().length), "in this browser"],
  ];
  $("pTiles").replaceChildren(...tiles.map(([k, label, value, sub]) =>
    el("div", { class: "pTile" + (k === "earned" || k === "claimable" ? " good" : ""), "data-k": k }, [
      el("span", { class: "k", text: label }), el("b", { class: "v", text: value }), sub ? el("span", { class: "s", text: sub }) : null])));
}

function priceText(r) {
  if (!isFinite(r.price)) return "—";
  if (isFinite(r.usd)) return P.usd(r.usd);
  return r.asset ? P.amount(r.price) + " " + r.asset.sym : "—";
}

function drawHeld(held) {
  const { of, unread } = unreadBalances();
  const unreadNote = unread ? el("p", { class: "pNote", "data-k": "unread", text: unread === of
    ? "None of the " + of + " balances could be read just now. Try again in a moment."
    : unread + " of the " + of + " balances could not be read just now; those tokens are not in this list or its total." }) : null;
  if (!held.length) {
    $("pHold").replaceChildren(unread === of && of > 0 ? unreadNote
      : el("p", { class: "pEmpty", text: unread ? "No Curb tokens held among the balances read." : "No Curb tokens held." }),
      unread && unread < of ? unreadNote : "");
    return;
  }
  const head = el("tr", {}, ["Token", "Balance", "Price", "Value", ""].map((t) => el("th", { text: t })));
  const body = held.map((h) => el("tr", { "data-token": h.x.token, "data-balance": h.balance.toString() }, [
    el("td", {}, tokenCell(h, h.x.status === 3 ? el("span", { class: "pChip grad", text: "Graduated" }) : null)),
    el("td", { "data-label": "Balance", "data-k": "balance", text: P.amount(h.amount) }),
    el("td", { "data-label": "Price", "data-k": "price", text: priceText(h) }),
    el("td", { "data-label": "Value", "data-k": "value", text: isFinite(h.value) ? P.usd(h.value) : "—" }),
    el("td", { "data-label": "Watch" }, P.starButton(h.x.token, h.sym)),
  ]));
  $("pHold").replaceChildren(el("table", { class: "pList" }, [el("thead", {}, head), el("tbody", {}, body)]), unreadNote || "");
}

function drawFees() {
  const d = S.data;
  const box = $("pFees");
  if (!d.fees.length) {
    box.replaceChildren(el("p", { class: "pEmpty", text: d.feesFailed ? "Holder fees could not all be read just now." : "No holder fees earned yet." }));
    return;
  }
  const fig = (v, l) => (v === null ? "—" : P.amount(P.toFloat(v, l.qd)) + " " + l.qSym + (l.per !== null ? " · " + P.usd(P.toFloat(v, l.qd) * l.per) : ""));
  const head = el("tr", {}, ["Token", "Earned", "Paid", "Claimable"].map((t) => el("th", { text: t })));
  const body = d.fees.map((l) => el("tr", { "data-token": l.token.toLowerCase() }, [
    el("td", {}, el("div", { class: "pTok" }, [pic(l.token, l.sym, l.image), el("a", { href: window.CurbBar.withConfig("token/" + l.token), text: "$" + l.sym })])),
    el("td", { "data-label": "Earned", "data-k": "earned", text: fig(l.earned0, l) }),
    el("td", { "data-label": "Paid", "data-k": "paid", text: fig(l.paid0, l) }),
    el("td", { "data-label": "Claimable", "data-k": "claimable", text: fig(l.claim0, l) }),
  ]));
  box.replaceChildren(el("table", { class: "pList" }, [el("thead", {}, head), el("tbody", {}, body)]),
    el("p", { class: "pNote" }, ["Claim them on ", el("a", { href: window.CurbBar.withConfig("/sharing"), text: "Holder fees" }), "."]),
    d.feesFailed ? el("p", { class: "pNote", text: d.feesFailed + " token(s) could not be read just now." }) : "");
}

function drawMade(made) {
  const d = S.data;
  const q = new URLSearchParams(location.search);
  if (linked()) q.set("a", d.who); else q.delete("a");
  const dash = window.CurbBar.withConfig("/creator" + (q.toString() ? "?" + q.toString() : ""));
  $("pMadeLink").replaceChildren(made.length ? el("a", { href: dash, id: "pCreatorLink", text: "Creator dashboard →" }) : "");
  if (!made.length) { $("pMade").replaceChildren(el("p", { class: "pEmpty", text: "No tokens launched." })); return; }
  const head = el("tr", {}, ["Token", "Price", ""].map((t) => el("th", { text: t })));
  const body = made.map((m) => el("tr", { "data-token": m.x.token }, [
    el("td", {}, tokenCell(m, m.x.status === 3 ? el("span", { class: "pChip grad", text: "Graduated" }) : el("span", { class: "pChip", text: "On its curve" }))),
    el("td", { "data-label": "Price", "data-k": "price", text: priceText(m) }),
    el("td", { "data-label": "Watch" }, P.starButton(m.x.token, m.sym)),
  ]));
  $("pMade").replaceChildren(el("table", { class: "pList" }, [el("thead", {}, head), el("tbody", {}, body)]));
}

// --------------------------------------------------------------- watching
/// THIS BROWSER'S LIST: drawn from the market read above - or, before it has
/// come, from what the list itself stores - with each token's "Notify me".
function drawWatch() {
  const list = P.watchList();
  const rows = S.data ? S.data.market.rows : [];
  const N = window.CurbNotify;
  const note = $("pNotify");
  const perm = N && N.supported() ? window.Notification.permission : "unsupported";
  const anyOn = list.some((e) => e.notify);
  note.replaceChildren();
  if (list.length) {
    if (perm === "unsupported") note.append(el("p", { class: "pNote", text: "This browser does not show notifications." }));
    else if (perm === "denied") note.append(el("p", { class: "pNote", text: "Notifications are blocked for this site in your browser's settings." }));
    else if (perm === "default" && anyOn) {
      const b = el("button", { type: "button", class: "btn", id: "pAllow", text: "Allow notifications" });
      b.addEventListener("click", async () => { await N.enable(); drawWatch(); });
      note.append(el("div", { class: "pActs" }, b));
    }
    note.append(el("p", { class: "pNote", text: "Notifications come while a Curb tab is open: when a token you chose graduates, nears graduating, or moves by the share you pick. Nothing is sent anywhere; this browser reads the chain itself." }));
  }
  if (!list.length) {
    $("pWatch").replaceChildren(el("p", { class: "pEmpty", text: "Nothing watched yet. Press ☆ beside a token to watch it." }));
    return;
  }
  const head = el("tr", {}, ["Token", "Price", "Notify me", ""].map((t) => el("th", { text: t })));
  const body = list.map((e) => {
    const r = rows.find((m) => m.x.token === e.token);
    const row = r || { x: { token: e.token, status: 0 }, sym: e.sym, name: "", image: "", price: NaN, usd: NaN, asset: null };
    const box = el("input", { type: "checkbox", "aria-label": "Notify me about $" + (row.sym || P.shortAddr(e.token)) });
    box.checked = e.notify;
    box.addEventListener("change", async () => {
      P.setRule(e.token, { notify: box.checked });
      if (box.checked && N && N.supported() && window.Notification.permission === "default") await N.enable();
      drawWatch();
    });
    const move = el("select", { "aria-label": "Price move to notify at" }, P.MOVES.map((m) => {
      const o = el("option", { value: String(m), text: "±" + m + "%" });
      if (m === e.move) o.selected = true;
      return o;
    }));
    move.disabled = !e.notify;
    move.addEventListener("change", () => P.setRule(e.token, { move: Number(move.value) }));
    const status = row.x.status === 3 ? el("span", { class: "pChip grad", text: "Graduated" }) : row.x.status ? el("span", { class: "pChip", text: "On its curve" }) : null;
    return el("tr", { "data-token": e.token, "data-notify": e.notify ? "true" : "false" }, [
      // NO PICTURE FROM ANYWHERE ELSE: an image's host would learn what is watched.
      el("td", {}, tokenCell(row, status, false)),
      el("td", { "data-label": "Price", "data-k": "price", text: priceText(row) }),
      el("td", { "data-label": "Notify me" }, el("label", { class: "pRule" }, [box, " ", move])),
      el("td", { "data-label": "Watch" }, P.starButton(e.token, row.sym)),
    ]);
  });
  $("pWatch").replaceChildren(el("table", { class: "pList" }, [el("thead", {}, head), el("tbody", {}, body)]));
}
window.addEventListener("curb:watch", () => { drawWatch(); if (S.data) drawTiles(heldRows(), made()); });

const made = () => (S.data ? S.data.market.rows.filter((m) => S.data.who && P.same(m.x.beneficiary, S.data.who)) : []);

function draw() {
  const d = S.data;
  const acc = window.CurbBar.account();
  const you = !!acc && !!d.who && P.same(acc, d.who);
  if (!d.who) { drawWatch(); return; }
  $("pFor").hidden = false;
  $("pFor").replaceChildren("Held by ", el("b", { text: d.who, title: d.who }), you ? " (you)" : "");
  $("pBody").hidden = false;
  say("");
  const held = heldRows();
  drawTiles(held, made());
  drawHeld(held);
  drawFees();
  drawMade(made());
  drawWatch();
  $("pAsOf").textContent = "Balances and prices are read from the chain now (block " + d.head.number.toLocaleString("en-US") +
    "). Dollar figures use each asset's own price feed; a token whose asset has none is shown in that asset.";
}

async function main() {
  const seq = ++S.run;
  const cfg = window.CurbBar.config();
  drawWatch();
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
    say("Connect a wallet to see your tokens, or look up any address above.");
  } else {
    say("Reading…");
  }
  try {
    // THE WATCH LIST IS DRAWN FROM THE SAME READ, connected or not.
    const d = await load(who);
    if (seq !== S.run) return;
    S.data = d;
    draw();
    $("portfolioPage").dataset.ready = "true";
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

window.CurbPortfolio = { state: () => S, heldRows: () => (S.data ? heldRows() : []) };
})();
