// A LAUNCH'S PREVIEW PICTURE, 1200 by 630: its logo, symbol and name, the asset
// it is paired with, and the site's address. Drawn by a WebAssembly renderer
// written in Rust (vendor/VENDORED.txt), which also decodes the logo - so a
// stranger's picture is opened inside the sandbox and nowhere else. It is given
// bytes and text only; nothing here names an address it could fetch.

import { readFileSync } from "node:fs";
import { init, Renderer } from "./vendor/takumi-2.22.1/takumi.mjs";

const vendor = (file) => readFileSync(new URL("./vendor/" + file, import.meta.url));
const BOLD = vendor("inter-0.4.3/Inter_800ExtraBold.ttf"), MEDIUM = vendor("inter-0.4.3/Inter_500Medium.ttf");
const W = 1200, H = 630, LEFT = 72, LOGO = 264, TOP = 156, TEXT_LEFT = LEFT + LOGO + 48, TEXT_WIDTH = W - TEXT_LEFT - 64;

/// THE CHARACTERS A FONT HAS (its cmap, formats 4 and 12).
export function covered(font) {
  const tables = [...Array(font.readUInt16BE(4)).keys()].map((i) => 12 + i * 16);
  const start = font.readUInt32BE(tables.find((at) => font.toString("latin1", at, at + 4) === "cmap") + 8);
  const ranges = [];
  for (let i = 0; i < font.readUInt16BE(start + 2); i++) {
    const at = start + font.readUInt32BE(start + 8 + i * 8), format = font.readUInt16BE(at);
    if (format === 12) for (let g = at + 16; g < at + 16 + font.readUInt32BE(at + 12) * 12; g += 12) ranges.push([font.readUInt32BE(g), font.readUInt32BE(g + 4)]);
    if (format === 4) {
      const n = font.readUInt16BE(at + 6);
      for (let g = 0; g < n; g += 2) ranges.push([font.readUInt16BE(at + 16 + n + g), font.readUInt16BE(at + 14 + g)]);
    }
  }
  return (c) => c !== 0xffff && ranges.some(([a, b]) => c >= a && c <= b);
}
const has = covered(BOLD);
/// `s` as it can be drawn: without stacked accents, which would run over the
/// lines above and below, and without an emoji or a sign the font lacks. NOTHING
/// AT ALL when it lacks a letter or a digit: "ɪɴᴜ" without its last would be
/// another symbol. The card's own text has the whole name either way.
export function drawable(s) {
  const c = [...s.normalize("NFC")].filter((x) => !/\p{M}/u.test(x)), lacks = (x) => !has(x.codePointAt(0));
  return c.some((x) => lacks(x) && /[\p{L}\p{N}]/u.test(x)) ? "" : c.filter((x) => !lacks(x)).join("").replace(/ {2,}/g, " ").trim();
}

let ready = null;
const renderer = () => (ready ||= (async () => {
  await init({ module_or_path: vendor("takumi-2.22.1/takumi_wasm_bg.wasm") });
  const r = new Renderer();
  await r.registerFont({ name: "Inter", data: BOLD, weight: 800, style: "normal" });
  await r.registerFont({ name: "Inter", data: MEDIUM, weight: 500, style: "normal" });
  return r;
})());

const box = (style, children = []) => ({ type: "container", style, children });
const line = (text, style) => ({ type: "text", text, style: { fontFamily: "Inter", whiteSpace: "nowrap", ...style } });
const at = (left, top, more) => ({ position: "absolute", left, top, ...more });

/// `text` at the largest size, from `size` down to `least`, that fits beside
/// the logo; if none does, cut short at `least`.
async function fitted(r, text, fontWeight, size, least) {
  const wide = async (t, fontSize) => (await r.measure(box({ display: "flex" }, [line(t, { fontWeight, fontSize })]), {})).width;
  const s = Math.max(least, Math.min(size, Math.floor(size * TEXT_WIDTH / await wide(text, size))));
  let t = [...text], out = text;
  while (t.length > 1 && await wide(out, s) > TEXT_WIDTH) { t = t.slice(0, -1); out = t.join("").trimEnd() + "…"; }
  return line(out, { fontWeight, fontSize: s });
}

/// The mark, as brand/ has it on a grid of 400: two white strokes and the amber
/// one, each 52 wide.
const mark = (left, top, px) => [[90, 234, 136, 52, "#eef2f7"], [174, 148, 52, 138, "#eef2f7"], [174, 122, 126, 52, "#f5a524"]].map(([x, y, w, h, colour]) =>
  box(at(left + (x - 90) * px / 210, top + (y - 122) * px / 210, { width: w * px / 210, height: h * px / 210, backgroundColor: colour })));

export async function draw(l) {
  const r = await renderer();
  const short = l.token.slice(0, 6) + "…" + l.token.slice(-4);
  const symbol = drawable(l.symbol), name = drawable(l.name);
  const words = [await fitted(r, symbol ? "$" + symbol : short, 800, 124, 44)];
  if (name && name.toLowerCase() !== symbol.toLowerCase()) words.push(await fitted(r, name, 500, 48, 30));
  // ITS CAPITAL, where the font has one: that of a small capital, as in "ɪɴ", it
  // does not.
  const first = [...symbol].find((c) => /[\p{L}\p{N}]/u.test(c)) || "$", capital = first.toUpperCase();
  const letter = [...capital].length === 1 && has(capital.codePointAt(0)) ? capital : first;
  const round = { width: LOGO, height: LOGO, borderRadius: LOGO / 2 };
  const scene = (logo) => box({ width: W, height: H, position: "relative", backgroundColor: "#0a0b0d",
    backgroundImage: "radial-gradient(circle at 88% 0%, rgba(255,174,41,0.20), rgba(255,174,41,0) 55%)" }, [
    ...mark(LEFT, 60, 44),
    line("Curb", at(LEFT + 60, 50, { fontSize: 40, fontWeight: 800, color: "#eef2f7" })),
    box(at(LEFT, TOP, { ...round, overflow: "hidden", backgroundColor: logo ? "#14161a" : "#f5a524", display: "flex", alignItems: "center", justifyContent: "center" }), [
      logo ? { type: "image", src: "logo", width: LOGO, height: LOGO, style: { width: LOGO, height: LOGO, objectFit: "cover" } }
        : line(letter, { fontSize: 140, fontWeight: 800, color: "#0a0b0d" })]),
    box(at(LEFT, TOP, { ...round, borderWidth: 3, borderStyle: "solid", borderColor: "rgba(255,255,255,0.16)" })),
    box(at(TEXT_LEFT, TOP, { width: TEXT_WIDTH, height: LOGO, display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "flex-start" }), [
      ...words.map((w, i) => ({ ...w, style: { ...w.style, color: i ? "#94a0b0" : "#eef2f7", lineHeight: 1.2 } })),
      box({ marginTop: 22, paddingLeft: 26, paddingRight: 26, paddingTop: 10, paddingBottom: 10, borderRadius: 40, backgroundColor: "rgba(255,174,41,0.18)", borderWidth: 2, borderStyle: "solid", borderColor: "rgba(255,174,41,0.70)", display: "flex" }, [
        line("Paired with " + l.pair, { fontSize: 34, fontWeight: 800, color: "#eef2f7" })])]),
    line("curbfun.xyz", at(LEFT, 490, { fontSize: 40, fontWeight: 800, color: "#eef2f7" })),
    line(l.stock ? l.pair + " is a tokenized stock issued by others. A launch token gives no claim on any share."
      : "Launched on Base · " + short, at(LEFT, 550, { fontSize: 23, fontWeight: 500, color: "#94a0b0" })),
  ]);
  const png = (logo) => r.render(scene(logo), { width: W, height: H, format: "png",
    images: { sources: logo ? [{ src: "logo", data: logo }] : [], cache: "none" } });
  if (!l.logo) return png(null);
  // A LOGO THE DECODER REFUSES costs the logo, not the picture.
  try { return await png(l.logo); } catch { return png(null); }
}
