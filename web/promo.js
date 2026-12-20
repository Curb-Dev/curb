// A LAUNCH'S PICTURES, DRAWN IN THE BROWSER: a logo from its ticker, and a
// 1200 x 675 promotional image for X and Telegram.
//
// NOTHING LEAVES THE PAGE. Both are drawn on a canvas here; the logo goes into
// the launch form's own image field and through its own checks (app.js
// shrinkToDataUri), the promotional image is saved by the person or not at all.
//
// TEXT ONLY FOR THE PAIRED ASSET. A stock's or a coin's logo belongs to its
// issuer, so the image names the asset by its ticker and draws no mark of
// theirs; the only mark drawn is Curb's own.
//
// THE WORDS DRAWN ARE RETURNED WITH THE PICTURE (banner's `lines`), so a test
// can hold what the image says against what the launch is.
(function () {
"use strict";

const FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/// THE LOGO COLOURS OFFERED: Base's blue first, then seven that stay legible
/// under white letters.
const COLOURS = ["#0052ff", "#7c3aed", "#059669", "#d97706", "#e11d48", "#0891b2", "#334155", "#ea580c"];

/// The letters a logo can hold: up to four of the ticker's letters and digits,
/// the first three of a longer one.
function monogram(ticker) {
  const t = String(ticker || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!t) return "?";
  return t.length <= 4 ? t : t.slice(0, 3);
}

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (s) => Math.max(0, Math.min(255, Math.round(((n >> s) & 255) * f)));
  return "rgb(" + ch(16) + "," + ch(8) + "," + ch(0) + ")";
}

/// THE LARGEST SIZE AT WHICH `text` FITS IN `width`, from `max` down.
function fit(ctx, text, weight, max, width) {
  let size = max;
  for (; size > 8; size -= 2) {
    ctx.font = weight + " " + size + "px " + FONT;
    if (ctx.measureText(text).width <= width) break;
  }
  return size;
}

/// A SQUARE LOGO: the ticker's letters on the colour, lit from the top left.
/// Drawn at `px` (512 by default) and left to the form to shrink.
function logo({ ticker, colour, px = 512 }) {
  const c = COLOURS.includes(colour) ? colour : COLOURS[0];
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = px;
  const ctx = canvas.getContext("2d");
  const g = ctx.createRadialGradient(px * 0.3, px * 0.22, px * 0.05, px * 0.5, px * 0.5, px * 0.78);
  g.addColorStop(0, shade(c, 1.35));
  g.addColorStop(0.55, c);
  g.addColorStop(1, shade(c, 0.62));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, px, px);
  // A RING INSIDE THE EDGE, so the round crop every page shows it in has a rim.
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.lineWidth = px * 0.025;
  ctx.beginPath();
  ctx.arc(px / 2, px / 2, px * 0.44, 0, Math.PI * 2);
  ctx.stroke();
  const text = monogram(ticker);
  const size = fit(ctx, text, "800", Math.round(px * (text.length <= 2 ? 0.42 : 0.34)), px * 0.68);
  ctx.font = "800 " + size + "px " + FONT;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(0,0,0,0.22)";
  ctx.fillText(text, px / 2 + px * 0.008, px / 2 + px * 0.02);
  ctx.fillStyle = "#ffffff";
  ctx.fillText(text, px / 2, px / 2 + px * 0.012);
  return { canvas, text, colour: c };
}

/// CURB'S MARK (topbar.js MARK), at (x, y) in a box `s` wide.
function mark(ctx, x, y, s, ink) {
  const k = s / 400;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.lineWidth = 52;
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  ctx.strokeStyle = ink;
  ctx.beginPath(); ctx.moveTo(90, 260); ctx.lineTo(200, 260); ctx.lineTo(200, 148); ctx.lineTo(300, 148); ctx.stroke();
  ctx.strokeStyle = "#F5A524";
  ctx.beginPath(); ctx.moveTo(174, 148); ctx.lineTo(300, 148); ctx.stroke();
  ctx.restore();
}

function pill(ctx, x, y, text, { fill, stroke, ink, size = 26 }) {
  ctx.font = "650 " + size + "px " + FONT;
  const w = ctx.measureText(text).width + size * 1.3;
  const h = size * 1.9;
  const r = h / 2;
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  ctx.fillStyle = fill; ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke(); }
  ctx.fillStyle = ink;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(text, x + size * 0.65, y + h / 2 + 1);
  return w;
}

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/// THE PROMOTIONAL IMAGE, 1200 x 675 (X's large card at 16:9).
///   ticker, name    the launch's
///   paired          the paired asset's ticker, as the site prints it (ETH for WETH)
///   stock           true when the paired asset is a tokenized stock: the image
///                   then says that a launch token is no claim on a share;
///                   null when the asset's kind could not be read: it then says
///                   so of any asset, share or company - never nothing
///   taxBps          the launch's whole trade fee, in basis points
///   holders         true when its creator share goes to its holders
///   image           its logo as a data: URI, or "" - anything else is not drawn
///                   (a picture from another site would taint the canvas)
///   live            true once launched, false before
///   official        true only on Curb's own deployment on Base, as the caller
///                   checked it (studio.js officialDeployment): only then does
///                   the image say "Live on Base" or "Launching on Base". A
///                   fork's or another deployment's launch says "Test
///                   deployment" (Codex, Sprint 2 review)
///   graduated       true once its liquidity is in its locked pool
/// WHAT THE PILLS CLAIM IS WHAT IS TRUE AT THE TIME: holders receive the
/// creator's share of the fee, not the whole fee (the platform keeps its
/// part); and the liquidity is locked when the launch graduates, not before.
/// @return Promise<{ canvas, lines }> - lines, every text drawn, in order.
async function banner({ ticker, name, paired, stock = false, taxBps, holders = false, image = "", live = false,
  official = false, graduated = false, site = "curbfun.xyz" }) {
  const W = 1200, H = 675;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  const lines = [];
  const say = (t) => { lines.push(t); return t; };

  // THE GROUND: the site's near-black, a glow of Base blue behind the right side.
  ctx.fillStyle = "#0a0b0d";
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W * 0.86, H * 0.28, 20, W * 0.86, H * 0.28, W * 0.62);
  glow.addColorStop(0, "rgba(255,174,41,0.42)");
  glow.addColorStop(0.45, "rgba(255,174,41,0.12)");
  glow.addColorStop(1, "rgba(8,11,17,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(148,160,176,0.07)";
  ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 60) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += 60) { ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); ctx.stroke(); }
  // A RISING LINE, the launch's curve, faint behind the words.
  ctx.strokeStyle = "rgba(255,207,128,0.28)";
  ctx.lineWidth = 4;
  ctx.setLineDash([18, 12]);
  ctx.beginPath();
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    const x = 560 + t * 600, y = 560 - Math.pow(t, 2.2) * 380;
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // CURB, TOP LEFT.
  mark(ctx, 52, 34, 84, "#eef2f7");
  ctx.fillStyle = "#eef2f7";
  ctx.font = "750 38px " + FONT;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(say("Curb"), 136, 78);
  ctx.textAlign = "right";
  ctx.fillStyle = official && live ? "#3ddc97" : "#94a0b0";
  ctx.font = "650 26px " + FONT;
  ctx.fillText(say(!official ? "Test deployment" : live ? "Live on Base" : "Launching on Base"), W - 56, 78);

  // THE LOGO AND THE TICKER.
  const lx = 64, ly = 190, ls = 168;
  ctx.save();
  ctx.beginPath();
  ctx.arc(lx + ls / 2, ly + ls / 2, ls / 2, 0, Math.PI * 2);
  ctx.clip();
  const pic = /^data:image\/(png|jpeg|webp|gif);base64,/.test(String(image || "")) ? await loadImage(image) : null;
  if (pic) ctx.drawImage(pic, lx, ly, ls, ls);
  else ctx.drawImage(logo({ ticker, colour: COLOURS[0], px: ls }).canvas, lx, ly, ls, ls);
  ctx.restore();
  ctx.strokeStyle = "rgba(255,255,255,0.16)";
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(lx + ls / 2, ly + ls / 2, ls / 2, 0, Math.PI * 2); ctx.stroke();

  const tx = lx + ls + 40;
  const tick = "$" + String(ticker || "").toUpperCase();
  const tsize = fit(ctx, tick, "800", 112, W - tx - 60);
  ctx.font = "800 " + tsize + "px " + FONT;
  ctx.fillStyle = "#eef2f7";
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(say(tick), tx, ly + 96);
  if (name) {
    const nm = String(name);
    const nsize = fit(ctx, nm, "600", 40, W - tx - 60);
    ctx.font = "600 " + nsize + "px " + FONT;
    ctx.fillStyle = "#94a0b0";
    ctx.fillText(say(nm), tx, ly + 152);
  }

  // WHAT IT IS, AS PILLS - a second row when the three do not fit in one, so a
  // long asset name and the longer sharing words never run off the image.
  let px = 64;
  let py = 432;
  const pct = (bps) => { const n = Number(bps) / 100; return (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, "")) + "%"; };
  const pills = [["Paired with " + paired, { fill: "rgba(255,174,41,0.22)", stroke: "rgba(255,174,41,0.7)", ink: "#eef2f7" }]];
  if (taxBps !== null && taxBps !== undefined) pills.push([pct(taxBps) + " trade fee", { fill: "#191a1d", stroke: "#37383e", ink: "#eef2f7" }]);
  pills.push([holders ? "Holders receive the creator share" : graduated ? "Liquidity locked for good" : "Liquidity locks at graduation",
    { fill: holders ? "rgba(61,220,151,0.16)" : "#191a1d", stroke: holders ? "rgba(61,220,151,0.6)" : "#37383e", ink: holders ? "#3ddc97" : "#eef2f7" }]);
  for (const [text, look] of pills) {
    ctx.font = "650 26px " + FONT;
    const w = ctx.measureText(text).width + 26 * 1.3;
    if (px > 64 && px + w > W - 56) { px = 64; py += 62; }
    px += pill(ctx, px, py, say(text), look) + 14;
  }

  // THE FOOT: the address to go to, and for a stock what it is not.
  ctx.fillStyle = "#eef2f7";
  ctx.font = "750 40px " + FONT;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(say(site), 64, 600);
  if (stock === true || stock === null || stock === undefined) {
    ctx.fillStyle = "#7a8698";
    ctx.font = "500 19px " + FONT;
    ctx.fillText(say(stock === true ? paired + " is a tokenized stock issued by others. A launch token gives no claim on any share."
      : "A launch token gives no claim on any asset, share or company."), 64, 640);
  }
  return { canvas, lines };
}

/// A CREATOR'S STATS AS AN IMAGE (S3.3), 1200 x 675 as the banner: the
/// creator's address, then up to four figures, each the very text the
/// dashboard shows (creator.js passes its tiles' own strings - nothing here
/// computes a number), and the launch that traded most. Returns { canvas,
/// lines }, lines being every text drawn, in order, for the page to compare.
function statsCard({ who, figures, top = "", official = false, site = "curbfun.xyz" }) {
  const W = 1200, H = 675;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  const lines = [];
  const say = (t) => { lines.push(t); return t; };
  ctx.fillStyle = "#0a0b0d";
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W * 0.14, H * 0.9, 20, W * 0.14, H * 0.9, W * 0.7);
  glow.addColorStop(0, "rgba(255,174,41,0.38)");
  glow.addColorStop(0.5, "rgba(255,174,41,0.1)");
  glow.addColorStop(1, "rgba(8,11,17,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(148,160,176,0.07)";
  ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 60) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += 60) { ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); ctx.stroke(); }

  mark(ctx, 52, 34, 84, "#eef2f7");
  ctx.fillStyle = "#eef2f7";
  ctx.font = "750 38px " + FONT;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(say("Curb"), 136, 78);
  ctx.textAlign = "right";
  ctx.fillStyle = "#94a0b0";
  ctx.font = "650 26px " + FONT;
  ctx.fillText(say(official ? "Creator stats" : "Test deployment"), W - 56, 78);

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#eef2f7";
  ctx.font = "800 " + fit(ctx, String(who), "800", 64, W - 128) + "px " + FONT;
  ctx.fillText(say(String(who)), 64, 210);

  // THE FIGURES, two by two: the label small and dim, the figure large.
  const cells = figures.slice(0, 4);
  const colW = (W - 128) / 2;
  cells.forEach(([label, value], i) => {
    const x = 64 + (i % 2) * colW, y = 300 + Math.floor(i / 2) * 140;
    ctx.fillStyle = "#94a0b0";
    ctx.font = "600 24px " + FONT;
    ctx.fillText(say(String(label)), x, y);
    ctx.fillStyle = "#eef2f7";
    ctx.font = "800 " + fit(ctx, String(value), "800", 60, colW - 32) + "px " + FONT;
    ctx.fillText(say(String(value)), x, y + 66);
  });
  if (top) {
    ctx.fillStyle = "#3ddc97";
    ctx.font = "650 26px " + FONT;
    ctx.fillText(say(String(top)), 64, 590);
  }
  ctx.fillStyle = "#eef2f7";
  ctx.font = "750 34px " + FONT;
  ctx.textAlign = "right";
  ctx.fillText(say(site), W - 56, 640);
  return { canvas, lines };
}

/// The canvas as a PNG file the person saves - by their own click.
function download(canvas, filename) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      if (!blob) { resolve(false); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      resolve(true);
    }, "image/png");
  });
}

/// Where a post about it goes: X's and Telegram's own share pages, with the
/// words and the link filled in. The image is attached by the person.
function shareLinks(text, url) {
  return {
    x: "https://x.com/intent/post?" + new URLSearchParams({ text, url }).toString(),
    telegram: "https://t.me/share/url?" + new URLSearchParams({ url, text }).toString(),
  };
}

window.CurbPromo = { COLOURS, monogram, logo, banner, statsCard, download, shareLinks };

})();
