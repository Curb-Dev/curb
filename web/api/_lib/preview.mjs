// WHAT A POSTED TOKEN LINK SHOWS (X, Telegram, Discord...): the launch's name,
// symbol, logo and paired asset, read from the chain when a preview crawler
// asks. api/token-card.mjs answers with the page, api/token-image.mjs with the
// picture; everything they decide is here, and nothing here draws.
//
// EVERY STRING IS A STRANGER'S. Anyone can launch a token with any name, symbol
// and tokenURI. So a name is cleaned (cleanText) and cut before it is used, and
// escaped where it enters the page; the logo is only ever bytes the chain holds
// - a data: URI, never an address to fetch, so a launch cannot make this server
// ask another one for anything; and its type and size are read from the bytes
// themselves before a decoder sees them (rasterOf). The creator's description
// and links are not shown.
//
// NOTHING IS KEPT, AND THERE IS NO SECRET HERE. No key, no cookie, no database:
// two addresses from agents/deployment.json, the hidden list from config.js,
// and public endpoints. What cannot be read, is hidden, or is not a CURB launch
// gets the site's ordinary card - never a guess.

import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const web = (file) => new URL("../../" + file, import.meta.url);
const DEPLOYMENT = JSON.parse(readFileSync(web("agents/deployment.json"), "utf8"));
const REGISTRY = DEPLOYMENT.contracts.registry;
/// Drawn differently, a picture needs a new address: raise this with draw.mjs.
const LOOK = "1";

export const SITE = DEPLOYMENT.site;
export const isAddress = (a) => typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a);
/// What a request asks for: its address, and the rest of its query. THE PATH'S
/// ADDRESS IS THE ONE THE PAGE OPENS, so it is the one shown; only a request
/// that arrives under the function's own name, which vercel.json's rewrite may
/// make of it, is read by its query - and by none of it when it names two. (The
/// rewrites leave out a link with an `address` of its own: a posted
/// /token/A?address=B must never show B's card and open A.)
export function asked(req) {
  const url = new URL(req.url, "http://x");
  const { address: named, ...rest } = { ...Object.fromEntries(url.searchParams), ...req.query };
  const inPath = /^\/token(?:-image)?\/(0x[0-9a-fA-F]{40})(?:\.png)?$/.exec(url.pathname)?.[1];
  const inQuery = [...new Set([...url.searchParams.getAll("address"), ...[named ?? []].flat()])];
  return { address: inPath ?? (inQuery.length === 1 ? inQuery[0] : ""), rest };
}

// ------------------------------------------------------------------- the chain

/// PUBLIC AND KEYLESS, asked in this order: the next one is asked as well when
/// the ones before have not answered within HEDGE_MS, and the first good answer
/// is taken. config.js's own endpoint is not used: its key answers only to the
/// site's pages.
const ENDPOINTS = ["https://base.gateway.tenderly.co", "https://mainnet.base.org", "https://base-rpc.publicnode.com"];
const HEDGE_MS = 900;
/// A crawler waits a few seconds and no longer.
const DEADLINE_MS = 5000;
/// Four answers, the longest a 24 KB logo written out in base64 twice over and
/// then in hex. More than this is not a launch this site made.
const MAX_ANSWER = 1024 * 1024;

const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11";
const word = (n) => BigInt(n).toString(16).padStart(64, "0");
const SEL = { launchOf: "029282d7", name: "06fdde03", symbol: "95d89b41", tokenURI: "3c130d90" };

/// aggregate3((address target, bool allowFailure, bytes callData)[])
function aggregate3(calls) {
  const items = calls.map(([to, data]) => {
    const len = data.length / 2;
    return word(to) + word(1) + word(96) + word(len) + data.padEnd(Math.ceil(data.length / 64) * 64, "0");
  });
  let at = items.length * 32;
  const heads = items.map((i) => { const h = word(at); at += i.length / 2; return h; });
  return "0x82ad56cb" + word(32) + word(items.length) + heads.join("") + items.join("");
}

/// A word of `b` as a number small enough to be a length or an offset, or -1.
function small(b, at) {
  if (at < 0 || at + 32 > b.length) return -1;
  for (let i = at; i < at + 26; i++) if (b[i]) return -1;
  return b.readUIntBE(at + 26, 6);
}
/// The bytes a length word at `at` announces, or null when they are not all there.
function bytesAt(b, at) {
  const len = small(b, at);
  return len < 0 || at + 32 + len > b.length ? null : b.subarray(at + 32, at + 32 + len);
}
/// aggregate3's answer: each call's return data, null for one that reverted;
/// null altogether when it is not the answer to `n` calls.
export function results(hex, n) {
  if (typeof hex !== "string" || !/^0x([0-9a-fA-F]{2})*$/.test(hex)) return null;
  const b = Buffer.from(hex.slice(2), "hex");
  const list = small(b, 0);
  if (list < 0 || small(b, list) !== n) return null;
  const base = list + 32, out = [];
  for (let i = 0; i < n; i++) {
    const off = small(b, base + i * 32);
    const at = base + off, inner = small(b, at + 32);
    if (off < 0 || inner < 0) return null;
    const data = bytesAt(b, at + inner);
    if (!data) return null;
    out.push(small(b, at) === 1 ? data : null);
  }
  return out;
}
/// A string answer as text, or "" when it is no string.
export function text(b) {
  if (!b || small(b, 0) < 0) return "";
  const s = bytesAt(b, small(b, 0));
  return s ? s.toString("utf8") : "";
}
/// The address in word `i`, or "" when the word is not one.
function addressAt(b, i) {
  const w = b.subarray(i * 32, i * 32 + 32);
  return w.length === 32 && w.subarray(0, 12).every((x) => x === 0) ? "0x" + w.subarray(12).toString("hex") : "";
}

async function ask(url, data, signal) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, signal, redirect: "error",
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: MULTICALL3, data }, "latest"] }) });
  if (!res.ok || !res.body) throw new Error("HTTP " + res.status);
  const parts = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_ANSWER) throw new Error("the answer is too long");
    parts.push(chunk);
  }
  const answer = JSON.parse(Buffer.concat(parts).toString("utf8")).result;
  const read = results(answer, 4);
  if (!read) throw new Error("not an answer");
  return read;
}

/// The first good answer, or a rejection once every endpoint failed or the
/// deadline passed. The others are dropped the moment one answers.
function firstAnswer(data) {
  const stop = new AbortController();
  return new Promise((resolve, reject) => {
    let next = 0, open = 0, over = false, timer;
    const deadline = setTimeout(() => done(reject, new Error("no endpoint answered in time")), DEADLINE_MS);
    const done = (how, what) => { over = true; clearTimeout(timer); clearTimeout(deadline); how(what); stop.abort(); };
    const start = () => {
      clearTimeout(timer);
      if (over || next >= ENDPOINTS.length) return;
      open++;
      ask(ENDPOINTS[next++], data, stop.signal).then((r) => done(resolve, r), (e) => {
        open--;
        if (next < ENDPOINTS.length) start();
        else if (!open) done(reject, e);
      });
      timer = setTimeout(start, HEDGE_MS);
    };
    start();
  });
}

// ------------------------------------------------------------- strangers' words

/// EVERY INVISIBLE CHARACTER, as services/sharer/scripts/index-launches.ts has
/// it (site-preview.test.ts holds the two together): controls, bidi and other
/// format characters, private use, unassigned, and the letters that draw blank.
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\u{034f}\u{115f}\u{1160}\u{17b4}\u{17b5}\u{180b}-\u{180f}\u{2800}\u{3164}\u{ffa0}\u{fe00}-\u{fe0f}\u{e0100}-\u{e01ef}]/gu;
export function cleanText(s, max) {
  const t = [...String(s).replace(/\s+/g, " ").replace(INVISIBLE, "").replace(/ {2,}/g, " ").trim()];
  return t.length > max ? t.slice(0, max - 1).join("").trimEnd() + "…" : t.join("");
}
export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");

// ------------------------------------------------------------- strangers' bytes

const MAX_LOGO_BYTES = 48 * 1024;
/// The form stores 128 by 128. A few kilobytes can announce a picture of
/// gigabytes, so what a file says of its size is read before it is decoded.
const MAX_SIDE = 1024;

function webpSize(b) {
  let size = null;
  for (let at = 12; at + 8 <= b.length;) {
    const kind = b.toString("latin1", at, at + 4), len = b.readUInt32LE(at + 4), p = at + 8;
    if (p + len > b.length) return null;
    // Animated: a preview is one still picture, and frames are more to decode.
    if (kind === "VP8X" && (len < 10 || b[p] & 0x02)) return null;
    let one = null;
    if (kind === "VP8X") one = [1 + b.readUIntLE(p + 4, 3), 1 + b.readUIntLE(p + 7, 3)];
    if (kind === "VP8L") { if (len < 5 || b[p] !== 0x2f) return null; const v = b.readUInt32LE(p + 1); one = [1 + (v & 0x3fff), 1 + ((v >>> 14) & 0x3fff)]; }
    if (kind === "VP8 ") { if (len < 10 || b.readUIntBE(p + 3, 3) !== 0x9d012a) return null; one = [b.readUInt16LE(p + 6) & 0x3fff, b.readUInt16LE(p + 8) & 0x3fff]; }
    // The canvas and the picture in it are two claims: the larger one counts.
    if (one) size = size ? [Math.max(size[0], one[0]), Math.max(size[1], one[1])] : one;
    if (kind === "VP8L" || kind === "VP8 ") return size;
    at = p + len + (len & 1);
  }
  return null;
}
function jpegSize(b) {
  for (let at = 2; at + 9 <= b.length;) {
    if (b[at] !== 0xff) return null;
    const m = b[at + 1];
    if (m === 0xff) { at++; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(at + 7), b.readUInt16BE(at + 5)];
    if (m === 0xda || m === 0xd9) return null;
    at += 2 + b.readUInt16BE(at + 2);
  }
  return null;
}

/// A LOGO AS BYTES THAT MAY BE DRAWN, or null. A base64 data: URI of a PNG, a
/// JPEG or a still WebP - by its own first bytes, whatever it calls itself -
/// no longer than MAX_LOGO_BYTES and no larger than MAX_SIDE each way. An
/// https:// or ipfs:// logo is not fetched: the picture shows the token's
/// letter instead.
///
/// NOTHING THAT READS AS TEXT. The renderer looks for "<svg" in any bytes that
/// are valid UTF-8 before it looks for a picture, and a WebP header can be: a
/// 26-byte one in front of an SVG passed for a 1 by 1 picture, and 700 bytes of
/// SVG filters held the function for a minute. No real PNG or JPEG is valid
/// UTF-8 (their first bytes are not), nor any WebP of a picture; the one that
/// would be costs a launch its logo here and nothing else.
export function rasterOf(uri) {
  const m = typeof uri === "string" && uri.length <= 64 * 1024 && /^data:image\/(?:webp|png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(uri);
  if (!m) return null;
  const b = Buffer.from(m[1], "base64");
  if (b.length < 32 || b.length > MAX_LOGO_BYTES || isUtf8(b)) return null;
  let size = null;
  if (b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a && b.toString("latin1", 12, 16) === "IHDR") size = [b.readUInt32BE(16), b.readUInt32BE(20)];
  else if (b[0] === 0xff && b[1] === 0xd8) size = jpegSize(b);
  else if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") size = webpSize(b);
  return size && size.every((n) => n > 0 && n <= MAX_SIDE) ? b : null;
}

/// The image a tokenURI names, or "": the site's own form, base64 JSON in the
/// token itself (token-meta.js parseMeta).
function imageOf(uri) {
  if (!uri.startsWith("data:application/json;base64,")) return "";
  try {
    const j = JSON.parse(Buffer.from(uri.slice(29), "base64").toString("utf8"));
    return j && typeof j.image === "string" ? j.image : "";
  } catch { return ""; }
}

// ------------------------------------------------------------------ the launch

/// config.js's incident switches, read as the page reads them.
function hidden() {
  const box = { window: {} };
  runInNewContext(readFileSync(web("config.js"), "utf8"), box, { timeout: 1000 });
  const list = (l) => [...(l || [])].map((a) => String(a).trim().toLowerCase());
  return { launches: list(box.window.CURB_SITE.hiddenLaunches), factories: list(box.window.CURB_SITE.hiddenFactories) };
}

/// THE LAUNCH AT `token`, or null when it is not one this site shows by name.
/// Throws when the chain could not be read.
async function read(token) {
  const off = hidden();
  if (off.launches.includes(token)) return null;
  const [record, name, symbol, uri] = await firstAnswer(aggregate3([
    [REGISTRY, SEL.launchOf + word(token)], [token, SEL.name], [token, SEL.symbol], [token, SEL.tokenURI]]));
  // THE REGISTRY'S WORD IS WHAT MAKES IT A LAUNCH: launchOf reverts for any
  // other address. Its second word is the paired asset.
  if (!record) return null;
  const quote = addressAt(record, 1);
  const asset = DEPLOYMENT.assets.find((a) => a.token === quote);
  // HIDDEN BY config.js ALONE. The file's own "hidden" also marks an asset only
  // closed to new launches (closedFactories), whose launches the site still shows.
  if (!asset || off.factories.includes(asset.factory)) return null;
  const launch = {
    token,
    name: cleanText(text(name), 48),
    symbol: cleanText(text(symbol), 16).replace(/^\$+/, ""),
    pair: asset.display,
    stock: asset.kind === "stock",
    logo: rasterOf(imageOf(text(uri))),
  };
  if (!launch.symbol) launch.symbol = launch.name || token.slice(0, 6) + "…" + token.slice(-4);
  launch.version = createHash("sha256")
    .update(JSON.stringify([LOOK, launch.name, launch.symbol, launch.pair, launch.stock])).update(launch.logo || "").digest("hex").slice(0, 12);
  return launch;
}

/// A crawler asks for the card and then, seconds later, for its picture: one
/// read serves both. A name never changes once launched; a minute is so that a
/// launch asked for a moment too early is asked for again.
const KEEP_MS = 60_000, KEEP = 200;
const kept = new Map();
export function launchOf(address) {
  const token = address.toLowerCase();
  const was = kept.get(token);
  if (was && Date.now() - was.at < KEEP_MS) return was.launch;
  const launch = read(token);
  kept.delete(token);
  kept.set(token, { at: Date.now(), launch });
  if (kept.size > KEEP) kept.delete(kept.keys().next().value);
  launch.catch(() => { if (kept.get(token)?.launch === launch) kept.delete(token); });
  return launch;
}

// -------------------------------------------------------------------- the page

export const imagePath = (l) => "/token-image/" + l.token + ".png?v=" + l.version;

/// What the card says of a launch, in plain text.
export function words(l) {
  const named = l.name && l.name.toLowerCase() !== l.symbol.toLowerCase();
  return {
    title: "$" + l.symbol + (named ? " (" + l.name + ")" : "") + ", paired with " + l.pair + " on Curb",
    description: "A token launched on Curb, on Base, and paired with " + l.pair + ". Its name " + (l.logo ? "and logo were" : "was") + " set by its creator." +
      (l.stock ? " A launch token gives no claim on any share or company." : ""),
    alt: "$" + l.symbol + ", paired with " + l.pair + " on Curb",
  };
}

/// app.html WITH THIS LAUNCH'S CARD IN ITS HEAD: the very page a visitor gets,
/// so an app that opens links under a crawler's name still opens the token.
/// Each tag must be there exactly once, or the page goes out as it is.
export function pageFor(html, l) {
  const w = words(l), put = (tag, value) => [new RegExp('(<meta ' + tag + ' content=")[^"]*(")', "g"), value];
  let out = html;
  for (const [find, value] of [
    [/(<title>)[^<]*(<\/title>)/g, w.title],
    put('name="description"', w.description), put('property="og:title"', w.title), put('property="og:description"', w.description),
    put('property="og:image"', SITE + imagePath(l)), put('property="og:image:alt"', w.alt),
  ]) {
    if ([...out.matchAll(find)].length !== 1) return html;
    // A function, not a string: "$1" and "$&" in a token's name are letters.
    out = out.replace(find, (_, a, b) => a + escapeHtml(value) + b);
  }
  return out.replace("</title>", () => '</title>\n<meta property="og:url" content="' + SITE + "/token/" + l.token + '" />');
}
