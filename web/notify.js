// IN-BROWSER NOTIFICATIONS FOR THE TOKENS A PERSON CHOSE (S3.6, decision K3).
//
// Only tokens watched with "Notify me" on (personal.js watchList) - no other.
// Only while a Curb tab is open, and only once the person allowed this
// browser's notifications by their own press (enable). Nothing is subscribed
// anywhere and no server is told: the tab reads the chain itself every minute.
//
// WHAT IT READS DOES NOT SAY WHAT IS WATCHED: every launch the registry holds
// (the lens's launchPage) and every graduated launch's pool price, the same
// reads whatever the list holds - so an endpoint learns nothing of the list.
//
// What it says, each once:
//   - a launch has reached its graduation target, and has graduated;
//   - a launch on its curve has reached NEAR of the way to graduating;
//   - the price has moved by the person's chosen percentage since the last
//     time it was said (or since watching began) - then that price is the
//     new mark.
(function () {
"use strict";
const P = window.CurbPersonal;
if (!P || !window.CurbBar) return;
const POLL_MS = 60 * 1000;
const NEAR = 90;                       // percent of the way to graduating
const MARKS_KEY = "curb.notify/1";     // the last price, status and progress said, per token

const supported = () => typeof window.Notification === "function";
const granted = () => supported() && window.Notification.permission === "granted";

function marks() {
  try { const j = JSON.parse(localStorage.getItem(MARKS_KEY) || "{}"); return j && typeof j === "object" && !Array.isArray(j) ? j : {}; } catch { return {}; }
}
function saveMarks(m) { try { localStorage.setItem(MARKS_KEY, JSON.stringify(m)); } catch { /* kept for the visit only */ } }
/// MARKS ONLY FOR WHAT IS NOTIFIED OF NOW (Codex, final review 10): a token
/// whose notifications are turned off - the last one too - keeps no mark, so
/// turned on again it starts from the price then, and a move made while it
/// was off is not said as a move.
function prune() {
  const on = new Set(granted() ? P.watchList().filter((e) => e.notify).map((e) => e.token) : []);
  const m = marks();
  let cut = false;
  for (const k of Object.keys(m)) if (!on.has(k)) { delete m[k]; cut = true; }
  if (cut) saveMarks(m);
}

// ------------------------------------------------------------------ reading
let rpcId = 0;
async function send(url, method, params) {
  const headers = window.CurbMulti && window.CurbMulti.headers ? window.CurbMulti.headers(url) : { "content-type": "application/json" };
  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
  const body = await res.json();
  if (!body || body.error || !("result" in body)) throw new Error((body && body.error && body.error.message) || "no answer");
  return body.result;
}
function call(url, to, data) {
  const M = window.CurbMulti;
  if (!M || !M.on(url)) return send(url, "eth_call", [{ to, data }, "latest"]);
  return M.call(url, to, data, () => send(url, "eth_call", [{ to, data }, "latest"])).then((r) => {
    if (r.ok) return r.data;
    throw new Error("execution reverted");
  });
}
const big = (x) => BigInt("0x" + (String(x || "0x").replace(/^0x/, "").slice(0, 64) || "0"));

/// EVERY LAUNCH, and each graduated one's pool price: Map token -> { x, raw }
/// where raw is the price in base units of the asset per base unit of the
/// token - only ever compared with itself, so no decimals are needed.
async function readAll() {
  const cfg = window.CurbBar.config();
  if (!P.isAddr(cfg.lens) || !cfg.rpc) return null;
  const c = (to, data) => call(cfg.rpc, to, data);
  const registry = "0x" + String(await c(cfg.lens, P.SEL.registry)).slice(-40);
  const total = Number(big(await c(registry, P.SEL.launchCount)));
  const pad = (n) => BigInt(n).toString(16).padStart(64, "0");
  const pages = [];
  for (let i = 0; i < total; i += 50) pages.push(c(cfg.lens, P.SEL.launchPage + pad(i) + pad(Math.min(50, total - i))));
  const all = (await Promise.all(pages)).flatMap(P.decodePage);
  const grad = all.filter((x) => x.status === 3);
  const slots = await Promise.all(grad.map((x) => c(P.STATE_VIEW, P.SEL.getSlot0 + x.poolId.slice(2)).then(big, () => 0n)));
  const sqrt = new Map(grad.map((x, i) => [x.token, slots[i]]));
  const out = new Map();
  for (const x of all) {
    let raw = NaN;
    if ((x.status === 1 || x.status === 2) && x.tokenReserve > 0n) raw = Number(x.quoteReserve) / Number(x.tokenReserve);
    else if (x.status === 3 && sqrt.get(x.token) > 0n) {
      const q = Number(sqrt.get(x.token)) / 2 ** 96;
      raw = P.same(x.currency0, x.token) ? q * q : 1 / (q * q);
    }
    const pct = x.threshold > 0n ? Number((x.realQuoteReserve * 10000n) / x.threshold) / 100 : NaN;
    out.set(x.token, { x, raw, pct });
  }
  return out;
}

// ------------------------------------------------------------------ saying
const said = [];   // every notification made this visit, for the page's tests
function say(token, kind, title, body) {
  said.push({ token, kind, title, body });
  try {
    const n = new window.Notification(title, { body, tag: "curb-" + token + "-" + kind, icon: "/curb-mark.svg" });
    n.onclick = () => { window.focus(); location.href = window.CurbBar.withConfig("/token/" + token); };
  } catch { /* a browser that refuses one now says nothing */ }
}

/// ONE ROUND: each chosen token's state against its mark.
let checking = null;
async function check() {
  if (checking) return checking;
  checking = (async () => {
    const rules = P.watchList().filter((e) => e.notify);
    if (!rules.length || !granted()) { prune(); return 0; }
    const now = await readAll();
    if (!now) return 0;
    const m = marks();
    let n = 0;
    for (const e of rules) {
      const s = now.get(e.token);
      if (!s) continue;
      const sym = "$" + (e.sym || P.shortAddr(e.token));
      const last = m[e.token];
      const mark = { p: isFinite(s.raw) ? s.raw : null, status: s.x.status, pct: isFinite(s.pct) ? s.pct : null };
      if (!last) { m[e.token] = mark; continue; }   // FIRST SIGHT: the mark, nothing said.
      if (last.status !== 3 && s.x.status === 3) {
        say(e.token, "graduated", sym + " graduated", sym + " now trades in its Uniswap pool, its liquidity locked for good.");
        n++;
        m[e.token] = mark;                            // A NEW PRICE SOURCE: a new mark.
        continue;
      }
      if (last.status === 1 && s.x.status === 2) {
        say(e.token, "ready", sym + " reached its graduation target", "Its curve has taken in what it needs; it moves into its Uniswap pool next.");
        n++;
        m[e.token] = mark;
        continue;
      }
      if (s.x.status === 1 && mark.pct !== null && mark.pct >= NEAR && (last.pct === null || last.pct < NEAR)) {
        say(e.token, "near", sym + " is " + Math.floor(mark.pct) + "% of the way to graduating", "It graduates once its curve takes in what it needs.");
        n++;
      }
      let p = last.p;
      if (mark.p !== null && last.p > 0) {
        const move = (mark.p / last.p - 1) * 100;
        if (Math.abs(move) >= e.move) {
          say(e.token, "price", sym + (move > 0 ? " is up " : " is down ") + Math.abs(move).toFixed(1) + "%",
            "Since " + (last.at ? new Date(last.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "you began watching it") + ".");
          n++;
          p = mark.p;
        }
      } else if (mark.p !== null) {
        p = mark.p;
      }
      m[e.token] = { p, status: mark.status, pct: mark.pct, at: p === last.p ? last.at : Date.now() };
    }
    // A TOKEN NO LONGER CHOSEN keeps no mark.
    for (const k of Object.keys(m)) if (!rules.some((e) => e.token === k)) delete m[k];
    saveMarks(m);
    return n;
  })().catch(() => 0).finally(() => { checking = null; });
  return checking;
}

/// THE PERSON'S PRESS: the browser asks them; nothing is asked without it.
async function enable() {
  if (!supported()) return "unsupported";
  if (window.Notification.permission === "default") {
    try { await window.Notification.requestPermission(); } catch { /* an old browser's callback form */ }
  }
  start();
  return window.Notification.permission;
}

let timer = 0;
function start() {
  prune();
  const want = granted() && P.watchList().some((e) => e.notify);
  if (want && !timer) {
    timer = setInterval(check, POLL_MS);
    setTimeout(check, 2000);
  } else if (!want && timer) {
    clearInterval(timer);
    timer = 0;
  }
}
window.addEventListener("curb:watch", start);
start();

window.CurbNotify = { check, enable, start, supported, granted, said, POLL_MS, NEAR, MARKS_KEY, marks };
})();
