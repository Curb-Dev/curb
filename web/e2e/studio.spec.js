// THE LAUNCH STUDIO (studio.js, promo.js), A TOKEN'S WINDOW (token.js drawPerf)
// AND THE HOME'S SHELVES (browse.js drawHighlights).
//
// EVERY FIGURE IS HELD AGAINST THE CHAIN, NOT AGAINST THE PAGE:
//   the comparison     against each factory's phantomQuote() and
//                      graduationThreshold(), each feed's latestRoundData, and
//                      the lens's own list of launches
//   the sample trades  against a real buy of the very amount on the launch the
//                      same form then makes, and the real sale of what it bought
//   the estimate       against the fee and the tax the made curve charges
//   the promo image    by what it draws, the PNG it saves, and its size
//   the window         against the feed's rounds and the curve's own trades,
//                      and (1 + a)(1 + b) - 1 against a feed moved by +5%
//   the shelves        against the lens's status and raise, and the clock of
//                      the block a launch last traded in
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const STATE = JSON.parse(fs.readFileSync(path.join(__dirname, ".state.json"), "utf8"));
const APP = STATE.app;
const STUB = fs.readFileSync(path.join(__dirname, "..", "wallet-stub.js"), "utf8");
require("../keccak.js");
const { keccak256 } = globalThis.CurbKeccak;
const D = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "agents", "deployment.json"), "utf8"));
const OWNER = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
const WETH = "0x4200000000000000000000000000000000000006";
const WETH_ASSET = D.assets.find((a) => a.token.toLowerCase() === WETH);

let rpcId = 0;
async function rpcRaw(method, params) {
  const res = await fetch(STATE.rpc, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
  const body = await res.json();
  if (body.error) throw Object.assign(new Error(body.error.message), { code: body.error.code });
  return body.result;
}
const rawCall = (to, data) => rpcRaw("eth_call", [{ to, data }, "latest"]);
const word = (v) => BigInt(v).toString(16).padStart(64, "0");
const addrWord = (a) => String(a).replace(/^0x/, "").toLowerCase().padStart(64, "0");
const wordsOf = (hex) => { const h = String(hex).replace(/^0x/, ""); const o = []; for (let i = 0; i + 64 <= h.length; i += 64) o.push(BigInt("0x" + h.slice(i, i + 64))); return o; };
const addrOf = (raw) => "0x" + String(raw).replace(/^0x/, "").slice(24, 64).toLowerCase();
const sel = (sig) => keccak256("0x" + Buffer.from(sig).toString("hex")).slice(0, 10);
const topic = (sig) => keccak256("0x" + Buffer.from(sig).toString("hex"));
const toFloat = (big, dec) => { const b = 10n ** BigInt(dec); return Number(big / b) + Number(big % b) / Number(b); };
const TOPIC_BUY = topic("CurveBuy(address,address,uint256,uint256,uint256,uint256)");
const TOPIC_SELL = topic("CurveSell(address,address,uint256,uint256,uint256,uint256)");

// THE PAGE'S FORMATS, written out again here: a change to how the page rounds
// is a change this test is meant to see.
function money(x) {
  if (x === null || x === undefined || !isFinite(x)) return "—";
  if (x === 0) return "$0.00";
  const a = Math.abs(x);
  if (a >= 1) return (x < 0 ? "−$" : "$") + a.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (x < 0 ? "−$" : "$") + Number(a.toPrecision(3)).toString();
}
function sixFigures(x) {
  const d = Math.max(0, 5 - Math.floor(Math.log10(x)));
  return x.toFixed(Math.min(18, d)).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}
/// A decimal string in an asset's smallest units, as the page's parseUnits reads it.
const units = (text, dec) => { const [i, f = ""] = text.split("."); return BigInt(i) * 10n ** BigInt(dec) + BigInt((f + "0".repeat(dec)).slice(0, dec) || "0"); };
const pct = (f) => (f >= 0 ? "+" : "−") + Math.abs(f * 100).toFixed(2) + "%";

async function feedPer(asset) {
  const w = wordsOf(await rawCall(asset.usdFeed.address, sel("latestRoundData()")));
  return { id: w[0], raw: BigInt.asIntN(256, w[1]), t: Number(w[3]), per: toFloat(BigInt.asIntN(256, w[1]), asset.usdFeed.decimals) };
}
async function roundOf(feed, id) {
  try {
    const w = wordsOf(await rawCall(feed, sel("getRoundData(uint80)") + word(id)));
    return Number(w[3]) > 0 ? { id: w[0], raw: BigInt.asIntN(256, w[1]), t: Number(w[3]) } : null;
  } catch { return null; }
}
async function chainId() { return parseInt(await rpcRaw("eth_chainId", []), 16); }

/// THE e2e REGISTRY'S FACTORIES (APP.lens), by quote asset, the first of each.
/// The fork is older than the mainnet deployment, so deployment.json's own
/// factories are not on it; the tests serve that file with these in their place.
async function registryFactories() {
  const registry = addrOf(await rawCall(APP.lens, sel("registry()")));
  const n = Number(BigInt(await rawCall(registry, sel("launcherCount()"))));
  const out = new Map();
  for (let i = 0; i < n; i++) {
    const f = addrOf(await rawCall(registry, sel("launcherAt(uint256)") + word(i)));
    const q = addrOf(await rawCall(f, sel("quoteToken()")));
    if (!out.has(q)) out.set(q, f);
  }
  return out;
}
async function wethFactory() {
  const f = (await registryFactories()).get(WETH);
  if (!f) throw new Error("the e2e registry has no WETH factory");
  return f;
}
/// deployment.json as these tests serve it: every offered asset the e2e
/// registry has a factory for, with that factory.
async function forkDeployment() {
  const by = await registryFactories();
  const assets = D.assets.filter((a) => !a.hidden && by.has(a.token.toLowerCase()))
    .map((a) => ({ ...a, factory: by.get(a.token.toLowerCase()) }));
  return { ...D, assets };
}
/// Every launch a lens lists: token, quote, status, and the record's words.
async function lensLaunches(lens) {
  const registry = addrOf(await rawCall(lens, sel("registry()")));
  const n = Number(BigInt(await rawCall(registry, sel("launchCount()"))));
  const out = [];
  for (let start = 0; start < n; start += 50) {
    const count = Math.min(50, n - start);
    const h = (await rawCall(lens, sel("launchPage(uint256,uint256)") + word(start) + word(count))).replace(/^0x/, "");
    const at = (i) => BigInt("0x" + h.slice(i * 64, i * 64 + 64));
    const tokensAt = Number(at(0)) / 32, viewsAt = Number(at(1)) / 32, m = Number(at(tokensAt));
    const stride = (h.length / 64 - viewsAt - 1) / m;
    for (let i = 0; i < m; i++) {
      const b = viewsAt + 1 + i * stride;
      out.push({ token: "0x" + h.slice((tokensAt + 1 + i) * 64 + 24, (tokensAt + 2 + i) * 64).toLowerCase(),
        status: Number(at(b)), curve: "0x" + h.slice((b + 1) * 64 + 24, (b + 2) * 64).toLowerCase(),
        quote: "0x" + h.slice((b + 2) * 64 + 24, (b + 3) * 64).toLowerCase(),
        realQuoteReserve: at(b + 6), threshold: at(b + 7), launchedAt: stride >= 15 ? Number(at(b + 14)) : 0 });
    }
  }
  return { registry, count: n, launches: out };
}

/// THE CONFIG THE SITE SERVES, with the endpoint, a lens, the chain and the
/// offered factories set - as markets.spec routes it.
function siteConfig(lens, id, dep = D) {
  const offered = dep.assets.filter((a) => !a.hidden);
  return require("./serve.js").testConfig() +
    "\nObject.assign(window.CURB_SITE, { rpc: " + JSON.stringify(STATE.rpc) + ", lens: " + JSON.stringify(lens) +
    ", chainId: " + id + ", factories: " + JSON.stringify(offered.map((a) => a.factory)) + " });\n";
}
async function openPage(browser, url, { config = null, stats = null, id = null, account = null, init = "", deployment = null } = {}) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 1000 }, acceptDownloads: true });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.errors = errors;
  const scripts = [];
  if (account) {
    scripts.push(STUB, ";(function () { window.ethereum = window.makeWallet(" + JSON.stringify(STATE.rpc) + ", " +
      JSON.stringify({ forward: true, chainId: "0x2105", account }) + "); })();");
  }
  if (init) scripts.push(init);
  if (scripts.length) await p.addInitScript({ content: scripts.join("\n") });
  if (config) await p.route(/\/config\.js(\?.*)?$/, (r) => r.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: config }));
  if (stats) await p.route("**/sharing/" + id + "/stats.json", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(stats) }));
  if (deployment) await p.route("**/agents/deployment.json", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(deployment) }));
  await p.goto(url);
  return p;
}
const formUrl = (lens, factory) => "/launchpad?" + new URLSearchParams({ rpc: STATE.rpc, lens, factory }).toString();
async function formRead(p, quote) {
  await p.waitForFunction(() => !!window.CurbApp && !!window.CurbStudio, null, { timeout: 15_000 });
  await expect.poll(() => p.evaluate(() => String((window.CurbApp.state.ctx && window.CurbApp.state.ctx.quote) || "").toLowerCase()),
    { timeout: 30_000, message: "the form never read the factory" }).toBe(quote);
}

// ------------------------------------------------------------ sending, as a buyer
async function send(from, to, data, value = 0n, gas = null) {
  const hash = await rpcRaw("eth_sendTransaction", [{ from, to, data, value: "0x" + value.toString(16), ...(gas ? { gas: "0x" + gas.toString(16) } : {}) }]);
  let r = null;
  for (let i = 0; i < 50 && !r; i++) { r = await rpcRaw("eth_getTransactionReceipt", [hash]); if (!r) await new Promise((s) => setTimeout(s, 100)); }
  expect(r && r.status, "a transaction this test sent failed: " + to + " " + data.slice(0, 10)).toBe("0x1");
  return r;
}
let buyerAddr = null;
async function buyer() {
  if (buyerAddr) return buyerAddr;
  const a = "0x" + keccak256("0x" + Buffer.from("curb studio.spec buyer").toString("hex")).slice(-40);
  expect(await rpcRaw("eth_getCode", [a, "latest"]), "the buyer's address has code on this chain").toBe("0x");
  await rpcRaw("anvil_impersonateAccount", [a]);
  await rpcRaw("anvil_setBalance", [a, "0x" + (100n * 10n ** 18n).toString(16)]);
  buyerAddr = a;
  return a;
}
/// A buy of `amount` WETH on `curve`, from the buyer: { spent, tokens, fee, tax, block }.
async function buyOn(curve, amount, { fills = false } = {}) {
  const b = await buyer();
  await send(b, WETH, sel("deposit()"), amount);
  await send(b, WETH, sel("approve(address,uint256)") + addrWord(curve) + word(amount));
  const data = sel("buy(uint256,uint256,address)") + word(amount) + word(0) + addrWord(b);
  // A FILLING BUY GETS GAS FOR GRADUATION TOO: graduation runs in a try, so an
  // estimate finds the least gas at which the buy alone succeeds and the
  // launch is left Waiting (region.spec.js and browse.spec.js do the same).
  const r = await send(b, curve, data, 0n, fills ? 12_000_000 : null);
  // THE NETWORK FEE THE TABLE STATES assumes a trade takes at most 300,000 gas
  // and fits a 400-byte transaction: the call, the builder code the page adds
  // (29 bytes), and at most 116 bytes of a type-2 transaction's other fields.
  // A buy that fills the curve graduates it in the same transaction, which is
  // not a trade's gas and is not priced as one.
  if (!fills) expect(parseInt(r.gasUsed, 16), "a buy's gas").toBeLessThanOrEqual(300000);
  expect((data.length - 2) / 2 + 29 + 116, "a buy's transaction size").toBeLessThanOrEqual(400);
  const log = r.logs.find((l) => l.address.toLowerCase() === curve && l.topics[0] === TOPIC_BUY);
  expect(log, "the buy left no CurveBuy").toBeTruthy();
  const w = wordsOf(log.data);
  return { spent: w[0], tokens: w[1], fee: w[2], tax: w[3], block: parseInt(r.blockNumber, 16) };
}
async function sellOn(curve, token, tokens) {
  const b = await buyer();
  await send(b, token, sel("approve(address,uint256)") + addrWord(curve) + word(tokens));
  const data = sel("sell(uint256,uint256,address)") + word(tokens) + word(0) + addrWord(b);
  const r = await send(b, curve, data);
  expect(parseInt(r.gasUsed, 16), "a sale's gas").toBeLessThanOrEqual(300000);
  expect((data.length - 2) / 2 + 29 + 116, "a sale's transaction size").toBeLessThanOrEqual(400);
  const log = r.logs.find((l) => l.address.toLowerCase() === curve && l.topics[0] === TOPIC_SELL);
  expect(log, "the sale left no CurveSell").toBeTruthy();
  const w = wordsOf(log.data);
  return { tokensIn: w[0], out: w[1], fee: w[2], tax: w[3], block: parseInt(r.blockNumber, 16) };
}

let made = null;   // the launch test 3 makes and trades: { token, curve, buy, sell }

test.describe.configure({ mode: "serial" });

test("the comparison lists every offered asset with what its factory starts at and raises, in dollars by its feed, its launches, and a row picks it", async ({ browser }) => {
  test.setTimeout(180_000);
  const id = await chainId();
  const lens = APP.lens;
  const dep = await forkDeployment();
  expect(dep.assets.length, "the e2e registry's factories on offered assets").toBeGreaterThan(1);
  const weth = dep.assets.find((a) => a.token.toLowerCase() === WETH);
  const reg = await lensLaunches(lens);
  // stats.json AS THE INDEX WRITES IT, holding every launch the lens lists.
  const launches = {}, totals = {};
  for (const v of reg.launches) {
    launches[v.token] = { quote: v.quote };
    (totals[v.quote] || (totals[v.quote] = { launches: 0 })).launches++;
  }
  const stats = { schema: "curb.stats/1", chainId: id, launches, totals };
  const opts = { config: siteConfig(lens, id, dep), stats, id, deployment: dep };
  const p = await openPage(browser, formUrl(lens, weth.factory), opts);
  await formRead(p, WETH);
  await expect(p.locator("#quoteView")).toBeVisible({ timeout: 20_000 });
  await p.click('#quoteView [data-view="compare"]');
  const offered = dep.assets;
  await expect(p.locator("#cmpTable tbody tr")).toHaveCount(offered.length);
  // EVERY TERM READ, EVERY PRICE READ: no "…" left.
  await expect.poll(() => p.locator("#cmpTable").innerText(), { timeout: 60_000 }).not.toContain("…");
  for (const a of offered) {
    const row = p.locator(`#cmpTable tbody tr[data-asset="${a.symbol}"]`);
    const phantom = BigInt(await rawCall(a.factory, sel("phantomQuote()")));
    const threshold = BigInt(await rawCall(a.factory, sel("graduationThreshold()")));
    const { per } = await feedPer(a);
    expect(await row.locator('[data-k="start"]').innerText(), a.symbol + ": the starting market cap").toBe(money(toFloat(phantom, a.decimals) * per));
    expect(await row.locator('[data-k="raise"]').innerText(), a.symbol + ": the raise to graduate").toBe(money(toFloat(threshold, a.decimals) * per));
    const n = reg.launches.filter((v) => v.quote === a.token.toLowerCase()).length;
    expect(await row.locator('[data-k="launches"]').innerText(), a.symbol + ": its launches").toBe(String(n));
    expect(await row.locator("td").nth(1).innerText(), a.symbol + ": its kind").toBe(a.kind === "stock" ? "Tokenized stock" : "Coin");
  }
  // A ROW PICKS ITS ASSET: the select, the record of the choice, the form's asset.
  const other = offered.find((a) => a.token.toLowerCase() !== WETH);
  await p.locator(`#cmpTable tbody tr[data-asset="${other.symbol}"]`).click();
  await formRead(p, other.token.toLowerCase());
  expect((await p.locator("#quotePick").inputValue()).toLowerCase()).toBe(other.factory.toLowerCase());
  await expect(p.locator(`#cmpTable tbody tr[data-asset="${other.symbol}"]`)).toHaveAttribute("aria-selected", "true");
  await p.click('#quoteView [data-view="cards"]');
  await expect(p.locator("#quoteCompare")).toBeHidden();
  // A SHORT FILE COUNTS NOTHING: one launch left out, and no asset's count can
  // be told from a stale one - every count is "—" until the index has them all
  // (Codex, Sprint 2 review: the counts it still named were shown as current).
  const short = JSON.parse(JSON.stringify(stats));
  const gone = Object.keys(short.launches)[0];
  const q = short.launches[gone].quote;
  delete short.launches[gone];
  short.totals[q].launches--;
  const p2 = await openPage(browser, formUrl(lens, weth.factory), { ...opts, stats: short });
  await formRead(p2, WETH);
  await expect(p2.locator("#quoteView")).toBeVisible({ timeout: 20_000 });
  await p2.click('#quoteView [data-view="compare"]');
  await expect.poll(() => p2.locator("#cmpTable").innerText(), { timeout: 60_000 }).not.toContain("…");
  for (const a of offered) {
    const n = reg.launches.filter((v) => v.quote === a.token.toLowerCase()).length;
    const shown = await p2.locator(`#cmpTable tbody tr[data-asset="${a.symbol}"] [data-k="launches"]`).innerText();
    expect(shown, a.symbol + ": its launches from a short file").toBe("—");
  }
  expect(p.errors.concat(p2.errors)).toEqual([]);
  await p.close(); await p2.close();
});

test("the logo, the preview and the promotional image are drawn in the browser, and the image says what the launch is", async ({ browser }) => {
  test.setTimeout(120_000);
  const factory = await wethFactory();
  const p = await openPage(browser, formUrl(APP.lens, factory));
  await formRead(p, WETH);
  await p.fill("#nName", "Promo Probe");
  await p.fill("#nSymbol", "PRM");
  await p.fill("#nTax", "3");
  // THE LOGO: drawn here and handed to the form's own field and checks.
  const away = [];
  const origin = new URL(p.url()).origin;
  // NOT THE SITE'S: an antivirus on the machine running these tests injects a
  // script into every page that reports form fields to its own host.
  const machine = (u) => /^https?:\/\/[^/]*\.kaspersky-labs\.com\//.test(u);
  p.on("request", (r) => { const u = r.url(); if (!u.startsWith(origin) && !u.startsWith(STATE.rpc) && !u.startsWith("data:") && !u.startsWith("blob:") && !machine(u)) away.push(u); });
  await p.click('#logoSwatches button[data-colour="#7c3aed"]');
  await expect(p.locator("#nImageNote")).toContainText("stored in the token, 128x128", { timeout: 10_000 });
  expect(await p.evaluate(() => window.CurbApp.image.slice(0, 16))).toMatch(/^data:image\/(webp|png|jpeg)/);
  expect(await p.evaluate(() => document.getElementById("nImageFile").files[0].name)).toBe("logo-prm.png");
  await expect(p.locator('#logoSwatches button[data-colour="#7c3aed"]')).toHaveAttribute("aria-pressed", "true");
  expect(away, "the logo went somewhere").toEqual([]);

  // THE SHARED DRAFT CARRIES NO WALLET AND NO FIRST BUY, whatever the form holds.
  await p.fill("#nDevBuy", "0.01");
  const link = await p.evaluate(() => window.CurbApp.launchLinkNow().url);
  const q = new URL(link, origin).searchParams;
  expect([...q.keys()].filter((k) => /dev|buy|account|wallet|from/i.test(k)), "the draft link's keys: " + link).toEqual([]);
  expect(link.toLowerCase()).not.toContain(OWNER.slice(2));
  await p.fill("#nDevBuy", "");

  // THE PREVIEW: the page as it will open, at the curve's opening price.
  await p.click("#previewBtn");
  await expect(p.locator("#pvDialog")).toBeVisible();
  await expect(p.locator("#pvBody")).toContainText("Promo Probe");
  await expect(p.locator("#pvBody")).toContainText("$PRM");
  const phantom = BigInt(await rawCall(factory, sel("phantomQuote()")));
  const { per } = await feedPer(WETH_ASSET);
  await expect(p.locator('#pvBody [data-k="mcap"]')).toHaveText(money(toFloat(phantom, 18) * per), { timeout: 15_000 });

  // THE IMAGE: 1200 by 675, every line it draws, and the words are there in its pixels.
  const canvas = p.locator("#pvCanvas canvas");
  await expect(canvas).toHaveCount(1, { timeout: 10_000 });
  const drawn = await canvas.evaluate((c) => ({ w: c.width, h: c.height, lines: JSON.parse(c.dataset.lines),
    // THE TICKER'S BOX IS INK, NOT GROUND: light pixels where the ticker is drawn.
    lit: (() => { const d = c.getContext("2d").getImageData(272, 200, 500, 96).data; let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] > 200 && d[i + 2] > 200) n++; return n; })() }));
  expect(drawn.w).toBe(1200);
  expect(drawn.h).toBe(675);
  // NOT CURB'S OWN DEPLOYMENT (this page reads a lens the site does not name):
  // no "on Base"; the liquidity locks AT graduation, not before; and with the
  // asset list unread, what a launch token is not is said of any asset.
  expect(drawn.lines).toEqual(["Curb", "Test deployment", "$PRM", "Promo Probe", "Paired with ETH", "3% trade fee",
    "Liquidity locks at graduation", "curbfun.xyz", "A launch token gives no claim on any asset, share or company."]);
  expect(drawn.lit, "the ticker's box is empty").toBeGreaterThan(2000);
  // NO STOCK'S OR COIN'S MARK: the only picture drawn is the launch's own logo,
  // and the asset is named by its ticker in a line above.
  const [dl] = await Promise.all([p.waitForEvent("download"), p.click("#pvDownload")]);
  expect(dl.suggestedFilename()).toBe("curb-prm.png");
  const png = fs.readFileSync(await dl.path());
  expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 675]);
  // AND NO POST IS OFFERED from a deployment that is not Curb's own.
  await expect(p.locator("#pvX")).toBeHidden();
  await expect(p.locator("#pvTg")).toBeHidden();
  expect(await p.locator("#pvX").getAttribute("href")).toBeNull();
  await p.click("#pvClose");
  await expect(p.locator("#pvDialog")).toBeHidden();
  expect(away, "something left the page").toEqual([]);
  expect(p.errors).toEqual([]);
  await p.close();

  // ON CURB'S OWN DEPLOYMENT (the site's lens, Base's chain id): "Launching on
  // Base", a coin pair with nothing to disclaim, and a post whose words say
  // what the image says - checked together, the image, X and Telegram. A
  // drawing held back shows that nothing old stays offered while it draws.
  const id = await chainId();
  expect(id, "the fork answers Base's chain id").toBe(8453);
  const dep = await forkDeployment();
  const hold = `
    window.__hold = false;
    Object.defineProperty(window, "CurbPromo", { configurable: true, get() { return undefined; }, set(v) {
      const real = v.banner;
      v.banner = async (o) => { while (window.__hold) await new Promise((r) => setTimeout(r, 50)); return real(o); };
      Object.defineProperty(window, "CurbPromo", { value: v, writable: true, configurable: true });
    } });`;
  const o = await openPage(browser, formUrl(APP.lens, factory), { config: siteConfig(APP.lens, id, dep), deployment: dep, init: hold });
  await formRead(o, WETH);
  await o.fill("#nName", "Promo Probe");
  await o.fill("#nSymbol", "PRM");
  await o.fill("#nTax", "3");
  const look = async () => {
    await expect(o.locator("#pvCanvas canvas")).toHaveCount(1, { timeout: 15_000 });
    const lines = await o.locator("#pvCanvas canvas").evaluate((c) => JSON.parse(c.dataset.lines));
    await expect(o.locator("#pvX")).toBeVisible();
    const x = new URL(await o.locator("#pvX").getAttribute("href"));
    const tg = new URL(await o.locator("#pvTg").getAttribute("href"));
    expect(x.origin + x.pathname).toBe("https://x.com/intent/post");
    expect(tg.origin + tg.pathname).toBe("https://t.me/share/url");
    // A POST BEFORE THE LAUNCH LINKS THE SITE, NOT THE DRAFT.
    expect(x.searchParams.get("url")).toBe("https://curbfun.xyz");
    expect(tg.searchParams.get("url")).toBe("https://curbfun.xyz");
    expect(tg.searchParams.get("text")).toBe(x.searchParams.get("text"));
    return { lines, text: x.searchParams.get("text") };
  };
  await o.click("#previewBtn");
  const plainDraft = await look();
  expect(plainDraft.lines).toEqual(["Curb", "Launching on Base", "$PRM", "Promo Probe", "Paired with ETH", "3% trade fee",
    "Liquidity locks at graduation", "curbfun.xyz"]);
  expect(plainDraft.text).toBe("Launching $PRM on Curb, paired with ETH.");
  await o.click("#pvClose");
  // HOLDERS RECEIVE THE CREATOR SHARE - not the whole fee - in the image and in the post.
  await o.check("#nShare");
  expect(await o.evaluate(() => window.CurbApp.shareWanted())).toBe(true);
  await o.evaluate(() => { window.__hold = true; });
  await o.click("#previewBtn");
  // WHILE IT DRAWS: no image to save, no post to make, nothing from the last one.
  await expect(o.locator("#pvCanvas canvas")).toHaveCount(0);
  await expect(o.locator("#pvDownload")).toBeDisabled();
  await expect(o.locator("#pvX")).toBeHidden();
  await expect(o.locator("#pvTg")).toBeHidden();
  expect(await o.locator("#pvX").getAttribute("href")).toBeNull();
  await o.evaluate(() => { window.__hold = false; });
  const shared = await look();
  await expect(o.locator("#pvDownload")).toBeEnabled();
  expect(shared.lines).toEqual(["Curb", "Launching on Base", "$PRM", "Promo Probe", "Paired with ETH", "3% trade fee",
    "Holders receive the creator share", "curbfun.xyz"]);
  expect(shared.text).toBe("Launching $PRM on Curb, paired with ETH. Holders receive the creator share.");
  await expect(o.locator("#pvBody .pvShare")).toHaveText("Holders receive the creator share, paid about hourly.");
  // A TICKER A POST SHOULD NOT CARRY IS LEFT OUT OF ITS WORDS (token.js shareSymbol).
  await o.click("#pvClose");
  await o.fill("#nSymbol", "PR M");
  await o.click("#previewBtn");
  const odd = await look();
  expect(odd.text).toBe("Launching on Curb, paired with ETH. Holders receive the creator share.");
  expect(o.errors).toEqual([]);
  await o.close();
});

test("a first trade's figures are the curve's own: the launch the form makes, bought with the very amount and sold back, pays them unit for unit", async ({ browser }) => {
  test.setTimeout(240_000);
  const factory = await wethFactory();
  const p = await openPage(browser, formUrl(APP.lens, factory), { account: OWNER });
  await formRead(p, WETH);
  await p.evaluate(() => window.CurbApp.connect());
  await p.fill("#nName", "Studio Probe");
  await p.fill("#nSymbol", "STU");
  await p.fill("#nTax", "2");
  expect(await p.inputValue("#nDevBuy")).toBe("");

  // NO VOLUME UNTIL ONE IS TYPED, and then the estimate is labelled for what it is.
  expect(await p.inputValue("#simVolume")).toBe("");
  await expect(p.locator("#simOut")).toBeHidden();
  await expect(p.locator("#studioRevenue .studioTag")).toHaveText("Hypothetical");
  await p.fill("#simVolume", "25000");
  await expect(p.locator("#simOut")).toBeVisible();
  await expect(p.locator("#simNote")).toContainText(/^Hypothetical\./);
  const est = {};
  for (const k of ["fee", "platform", "creator"]) {
    est[k] = await p.locator(`#simOut tr[data-k="${k}"] td`).allInnerTexts();
  }

  // THE ROWS, as priced before the launch exists.
  const { per } = await feedPer(WETH_ASSET);
  const rows = {};
  for (const size of [100, 1000, 10000]) {
    const r = p.locator(`#tradesOut tr[data-size="${size}"]`);
    await expect(r).toHaveAttribute("data-tokens-raw", /^[1-9][0-9]*$/, { timeout: 20_000 });
    rows[size] = await r.evaluate((e) => ({ ...e.dataset, first: e.cells[0].innerText }));
    const text = sixFigures(size / per);
    expect(rows[size].quoteRaw, "$" + size + ": the amount").toBe(String(units(text, 18)));
    expect(rows[size].first).toContain(text + " ETH");
  }
  // NETWORK GAS IS NAMED IN DOLLARS, read from the endpoint's gas price and
  // Base's L1 fee oracle - and for what it is: a trade straight on the curve
  // with the asset, not an approval, a wrap or a routed trade.
  await expect(p.locator("#tradesOut")).toHaveAttribute("data-gas-wei", /^[1-9][0-9]*$/, { timeout: 20_000 });
  await expect(p.locator("#tradesNote")).toContainText(/Network gas is on top: up to about \$[0-9.,]+ a trade for a buy or a sale made straight on the curve with ETH itself/);
  await expect(p.locator("#tradesNote")).toContainText("An approval, wrapping ETH or a trade routed through another asset costs more.");
  // EVERY BUY HAS ITS SALE BACK IN A TABLE OF ITS OWN, with the same four figures.
  await expect(p.locator('#tradesOut table[data-k="sells"] thead th')).toHaveText(["Sell it straight back", "You get", "Avg. price", "Price impact", "Fee paid", "Round trip"]);
  const sells = {};
  for (const size of [100, 1000, 10000]) {
    sells[size] = await p.locator(`#tradesOut tr[data-sell-size="${size}"]`).evaluate((e) => [...e.cells].map((c) => c.firstChild ? c.firstChild.textContent : ""));
  }
  // AT A PHONE'S WIDTH each row is a card of labelled figures, and nothing scrolls sideways.
  await p.setViewportSize({ width: 375, height: 900 });
  const phone = await p.evaluate(() => ({
    wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    cells: [...document.querySelectorAll("#tradesOut td, #simOut td")].map((td) => [getComputedStyle(td).display, td.dataset.label || ""]),
    over: [...document.querySelectorAll("#tradesOut td, #simOut td")].filter((td) => td.getBoundingClientRect().right > document.documentElement.clientWidth + 0.5).length,
  }));
  expect(phone.wide, "the form scrolls sideways at 375px").toBeLessThanOrEqual(0);
  expect(phone.over, "a figure runs past the screen at 375px").toBe(0);
  expect(phone.cells.length).toBeGreaterThan(0);
  expect(phone.cells.every(([d, l]) => d === "block" && l), "a studio row is not a card of labelled figures at 375px").toBe(true);
  await p.setViewportSize({ width: 1280, height: 1000 });

  // THE LAUNCH, from this form.
  await p.click("#create");
  await expect(p.locator("#msg")).toContainText("Launched", { timeout: 60_000 });
  const token = (await p.evaluate(() => window.CurbApp.state.chainCfg.token)).toLowerCase();
  // ITS CURVE FROM THE LENS, not from the page.
  const curve = addrOf((await rawCall(APP.lens, sel("launchState(address)") + addrWord(token))).replace(/^0x/, "").slice(64, 128));
  await p.close();
  const fee = BigInt(await rawCall(curve, sel("feeBps()")));
  const tax = BigInt(await rawCall(curve, sel("creatorTaxBps()")));
  expect(fee + tax, "the launch's whole trade fee").toBe(200n);
  // THE ESTIMATE IS THE CURVE'S SPLIT: what it takes for the platform and for the creator.
  const day = (bps) => money((25000 * Number(bps)) / 10000);
  const month = (bps) => money((25000 * Number(bps) * 30) / 10000);
  expect(est.fee.slice(1)).toEqual([day(fee + tax), month(fee + tax)]);
  expect(est.platform.slice(1)).toEqual([day(fee), month(fee)]);
  expect(est.creator.slice(1)).toEqual([day(tax), month(tax)]);

  // THE $1,000 ROW, BOUGHT AND SOLD BACK ON THE CHAIN.
  const r = rows[1000];
  const buy = await buyOn(curve, BigInt(r.quoteRaw));
  expect(buy.spent, "spent").toBe(BigInt(r.spentRaw));
  expect(buy.tokens, "tokens bought").toBe(BigInt(r.tokensRaw));
  // THE SALE'S IMPACT, from the reserves the chain holds after the buy and the
  // sale the chain then pays: the tokens at the curve's price, against what
  // the sale grosses before its fee (app.js impactBps, written out here).
  const after = (await rawCall(APP.lens, sel("launchState(address)") + addrWord(token))).replace(/^0x/, "");
  const rq = BigInt("0x" + after.slice(4 * 64, 5 * 64)), rt = BigInt("0x" + after.slice(5 * 64, 6 * 64));
  const sale = await sellOn(curve, token, buy.tokens);
  expect(sale.out, "paid back").toBe(BigInt(r.backRaw));
  const ideal = (buy.tokens * rq) / rt, gross = sale.out + sale.fee + sale.tax;
  const bps = gross >= ideal ? 0 : Number(((ideal - gross) * 20000n / ideal + 1n) / 2n);
  expect(sells[1000][3], "the sale's price impact").toBe((bps / 100).toFixed(2) + "%");
  expect(sells[1000][4], "the sale's fee").toBe(money(toFloat(sale.fee + sale.tax, 18) * per));
  expect(sells[1000][1], "the sale's dollars").toBe(money(toFloat(sale.out, 18) * per));
  // A ROW THAT FILLS THE CURVE OFFERS NO SALE BACK, and says why; every other
  // row does offer one. (Exactly at the last token: the test of the fill below.)
  for (const size of [100, 1000, 10000]) {
    const fills = BigInt(rows[size].spentRaw) < BigInt(rows[size].quoteRaw);
    expect(rows[size].backRaw === undefined, "$" + size + ": a sale back offered").toBe(fills);
    expect(rows[size].full === "true", "$" + size + ": marked as filling the curve").toBe(fills);
    expect(sells[size][1] === "—", "$" + size + ": its sale's row").toBe(fills);
  }
  made = { token, curve, buy, sale };
});

test("a launch's window says its change three ways, and they agree: in dollars is the pair's move compounded with the asset's own", async ({ browser }) => {
  test.setTimeout(150_000);
  expect(made, "the launch the last test made").toBeTruthy();
  const url = "/token/" + made.token + "?" + new URLSearchParams({ rpc: STATE.rpc, lens: APP.lens }).toString();
  const feed = WETH_ASSET.usdFeed.address;
  const look = async (p) => {
    const box = p.locator("#tvPerf");
    await expect(box).toBeVisible({ timeout: 60_000 });
    await expect(box).toHaveAttribute("data-a", /./, { timeout: 60_000 });
    return box.evaluate((e) => ({ ...e.dataset, usd: e.querySelector('[data-k="usd"] b').textContent,
      pair: e.querySelector('[data-k="pair"] b').textContent, asset: e.querySelector('[data-k="asset"] b').textContent,
      when: e.querySelector(".tvPerfWhen").textContent }));
  };

  const p = await openPage(browser, url);
  const d = await look(p);
  // b: THE FIRST TRADE'S PRICE TO THE CURVE'S NOW.
  const first = toFloat(made.buy.spent - made.buy.fee - made.buy.tax, 18) / toFloat(made.buy.tokens, 18);
  const h = (await rawCall(APP.lens, sel("launchState(address)") + addrWord(made.token))).replace(/^0x/, "");
  const at = (i) => BigInt("0x" + h.slice(i * 64, i * 64 + 64));
  const spot = toFloat(at(4), 18) / toFloat(at(5), 18);
  expect(Number(d.pStart) / first - 1, "the window's first price").toBeCloseTo(0, 9);
  expect(Number(d.pEnd) / spot - 1, "the window's last price").toBeCloseTo(0, 9);
  const b = Number(d.b);
  expect(b / (spot / first - 1) - 1).toBeCloseTo(0, 9);
  // a: THE ROUND IN FORCE AT THE FIRST POINT, AND THE LATEST.
  const latest = await feedPer(WETH_ASSET);
  expect(BigInt(d.toRound)).toBe(latest.id);
  const from = await roundOf(feed, BigInt(d.fromRound));
  expect(from.t).toBeLessThanOrEqual(Number(d.start));
  if (BigInt(d.fromRound) !== latest.id) expect((await roundOf(feed, BigInt(d.fromRound) + 1n)).t).toBeGreaterThan(Number(d.start));
  const a = Number(d.a);
  expect(a).toBeCloseTo(toFloat(latest.raw, 8) / toFloat(from.raw, 8) - 1, 12);
  expect(Number(d.c)).toBe((1 + a) * (1 + b) - 1);
  expect([d.usd, d.pair, d.asset]).toEqual([pct(Number(d.c)), pct(b), pct(a)]);
  expect(d.when).toBe("Since its first trade");
  await p.click('#tvRanges [data-r="3600"]');
  await expect(p.locator("#tvPerf .tvPerfWhen")).toHaveText("1H");
  expect(p.errors).toEqual([]);
  await p.close();

  // THE COMPOUNDING ITSELF, with the asset's move set to +5%: a fork's feeds
  // stand still, so the move above is the feed's real one and may be none.
  const moved = await openPage(browser, url, { init: `
    Object.defineProperty(window, "CurbPrices", { configurable: true, get() { return undefined; }, set(v) {
      const real = v.feedChange;
      v.feedChange = async (o) => { const r = await real(o); return r && { ...r, change: (1 + r.change) * 1.05 - 1 }; };
      Object.defineProperty(window, "CurbPrices", { value: v, writable: true, configurable: true });
    } });` });
  const m = await look(moved);
  expect(Number(m.a)).toBeCloseTo(1.05 * (1 + a) - 1, 12);
  expect(m.asset).toBe(pct(Number(m.a)));
  expect(m.usd).toBe(pct((1 + Number(m.a)) * (1 + Number(m.b)) - 1));
  expect(m.usd).not.toBe(m.pair);
  expect(moved.errors).toEqual([]);
  await moved.close();
});

// THE WINDOW'S FEED READ IS ASKED ONCE PER WINDOW, AND AGAIN ONLY WHEN DUE.
// 1H, 6H and 1D start at "now - range", which moves every second: with that
// second in the window's key, a failed read was followed at once by another
// - seven in a row (Codex, Sprint 2 review). Here every read the page makes
// is counted, takes 1.1 seconds and fails: on each moving range, one read,
// none more for the five seconds after it fails, and one when the retry is
// due. A read that answers is kept while the range's edges move on; a read
// for a range the page has left is dropped, even when it answers last; and a
// node that answers nothing at all is a failed read, not a price.
test("a window's feed read is made once, a failed one is asked again only when due, and an answer for a range left behind is dropped", async ({ browser }) => {
  test.setTimeout(150_000);
  expect(made, "the launch the trades test made").toBeTruthy();
  const url = "/token/" + made.token + "?" + new URLSearchParams({ rpc: STATE.rpc, lens: APP.lens }).toString();
  const p = await openPage(browser, url, { init: `
    window.__perf = { calls: [], mode: "fail", delay: {} };
    Object.defineProperty(window, "CurbPrices", { configurable: true, get() { return undefined; }, set(v) {
      const real = v.feedChange;
      v.feedChange = async (o) => {
        const n = window.__perf.calls.push({ at: Date.now(), seconds: o.seconds });
        const mode = window.__perf.mode;
        await new Promise((r) => setTimeout(r, window.__perf.delay[n] || 1100));
        if (mode === "fail") throw new Error("a refused read");
        if (mode === "empty") {
          // description() is 0x7284e416.
          return real({ ...o, call: (to, data) => data.slice(0, 10) === "0x7284e416" ? o.call(to, data) : Promise.resolve("0x") });
        }
        return { change: n / 1000, partial: false, start: { id: 1n }, now: { id: 2n } };
      };
      Object.defineProperty(window, "CurbPrices", { value: v, writable: true, configurable: true });
    } });` });
  const box = p.locator("#tvPerf");
  await expect(box).toBeVisible({ timeout: 60_000 });
  const calls = () => p.evaluate(() => window.__perf.calls.length);
  const settle = async (n) => { await expect.poll(calls, { timeout: 20_000 }).toBeGreaterThanOrEqual(n); };
  for (const range of ["3600", "21600", "86400"]) {
    const before = await calls();
    await p.click(`#tvRanges [data-r="${range}"]`);
    await settle(before + 1);
    // THE FIRST READ FAILS AFTER 1.1s; FOR FIVE SECONDS AFTER, NOTHING MORE IS ASKED.
    await expect(box.locator('[data-k="asset"]')).toHaveAttribute("title", /could not be read just now/, { timeout: 10_000 });
    const failedAt = Date.now();
    while (Date.now() - failedAt < 4500) {
      expect(await calls(), range + ": a read made before the retry was due").toBe(before + 1);
      await p.waitForTimeout(250);
    }
    // AND THEN ONE, by the retry timer: the page is not touched meanwhile.
    await settle(before + 2);
    await p.waitForTimeout(1500);
    expect(await calls(), range + ": more than one retry").toBe(before + 2);
  }
  // A READ THAT ANSWERS IS KEPT while the edges move and the range is drawn again.
  await p.evaluate(() => { window.__perf.mode = "ok"; });
  const n0 = await calls();
  await p.click('#tvRanges [data-r="3600"]');
  await expect(box).toHaveAttribute("data-a", String((n0 + 1) / 1000), { timeout: 15_000 });
  for (let i = 0; i < 3; i++) {
    await p.waitForTimeout(1200);
    await p.click('#tvRanges [data-r="3600"]');
    await expect(box).toHaveAttribute("data-a", String((n0 + 1) / 1000));
  }
  expect(await calls(), "an answer kept for the minute was asked for again").toBe(n0 + 1);
  // A RANGE LEFT BEHIND: 6H's read answers after 1D's, and is dropped.
  await p.evaluate((n) => { window.__perf.delay[n + 2] = 3000; }, n0);
  await p.click('#tvRanges [data-r="21600"]');
  await settle(n0 + 2);
  await p.click('#tvRanges [data-r="86400"]');
  await settle(n0 + 3);
  await expect(box).toHaveAttribute("data-a", String((n0 + 3) / 1000), { timeout: 15_000 });
  await p.waitForTimeout(3000);
  await expect(box.locator(".tvPerfWhen")).toHaveText("1D");
  await expect(box, "the 6H answer that came last was drawn under 1D").toHaveAttribute("data-a", String((n0 + 3) / 1000));
  // AND DRAWN AGAIN, 1D STILL SHOWS ITS OWN: the 6H answer was not filed under
  // it either. Nothing redraws when a dropped answer lands, so the box is
  // drawn anew here - a fresh .tvPerfWhen says it was - from what is kept.
  await p.evaluate(() => { document.querySelector("#tvPerf .tvPerfWhen").__old = true; });
  await p.click('#tvRanges [data-r="86400"]');
  await expect.poll(() => p.evaluate(() => !document.querySelector("#tvPerf .tvPerfWhen").__old)).toBe(true);
  await expect(box, "the 6H answer was kept for 1D").toHaveAttribute("data-a", String((n0 + 3) / 1000));
  expect(await calls(), "1D's kept answer was asked for again").toBe(n0 + 3);
  // A NODE THAT ANSWERS NOTHING: the feed names itself, and every other read is empty.
  await p.evaluate(() => { window.__perf.mode = "empty"; });
  const n1 = await calls();
  await p.click('#tvRanges [data-r="21600"]');
  await settle(n1 + 1);
  await expect(box.locator('[data-k="asset"]')).toHaveAttribute("title", /could not be read just now/, { timeout: 10_000 });
  await expect(box).toHaveAttribute("data-a", "");
  expect(p.errors).toEqual([]);
  await p.close();
});

// A WINDOW OF NO LENGTH: the chain's clock in the very second of the first
// trade (a launch traded the moment it was made; a fork whose clock stands
// still). The box was not drawn at all - and once drawn, a range picked after
// it kept the last range's name. Here the page's clock is held still and the
// head block's time is the first trade's: the window is read as that one
// second, and each range picked says its own name.
// RUN BEFORE ANY TEST TRADES ON test 3's LAUNCH AGAIN (the shelves, the last
// sellable token, the graduation): with a later trade, the window ends at that
// trade, not the first one, and there is no window of no length to read.
test("a window that starts and ends in the same second is read as that second, and each range picked says its name", async ({ browser }) => {
  test.setTimeout(120_000);
  expect(made, "the launch test 3 made").toBeTruthy();
  const block = await rpcRaw("eth_getBlockByNumber", ["0x" + made.buy.block.toString(16), false]);
  const ts = parseInt(block.timestamp, 16);
  const p = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.addInitScript({ content: "(function () { const t0 = Date.now(); Date.now = () => t0; })();" });
  await p.route(STATE.rpc, async (route) => {
    const asked = route.request().postDataJSON();
    const res = await route.fetch();
    let body = await res.json();
    const list = Array.isArray(asked) ? asked : [asked];
    const answers = Array.isArray(body) ? body : [body];
    for (const a of answers) {
      const q = list.find((x) => x.id === a.id);
      if (q && q.method === "eth_getBlockByNumber" && q.params[0] === "latest" && a.result) a.result.timestamp = "0x" + ts.toString(16);
    }
    await route.fulfill({ response: res, json: Array.isArray(body) ? answers : answers[0] });
  });
  await p.goto("/token/" + made.token + "?" + new URLSearchParams({ rpc: STATE.rpc, lens: APP.lens }).toString());
  const box = p.locator("#tvPerf");
  await expect(box).toBeVisible({ timeout: 60_000 });
  await expect(box).toHaveAttribute("data-a", /./, { timeout: 60_000 });
  await expect(p.locator("#tvPerf .tvPerfWhen")).toHaveText("Since its first trade");
  expect(Number(await box.getAttribute("data-start"))).toBe(ts);
  expect(Number(await box.getAttribute("data-end")), "a window of no length is read as one second").toBe(ts + 1);
  for (const [r, name] of [["3600", "1H"], ["21600", "6H"], ["0", "Since its first trade"], ["86400", "1D"]]) {
    await p.click('#tvRanges [data-r="' + r + '"]');
    await expect(p.locator("#tvPerf .tvPerfWhen"), "after picking " + name).toHaveText(name);
  }
  expect(errors).toEqual([]);
  await p.close();
});

test("the home's shelves show what the chain says puts a launch on them, and none without one", async ({ browser }) => {
  test.setTimeout(240_000);
  expect(made, "the launch the trade test made").toBeTruthy();
  const id = await chainId();
  const dep = await forkDeployment();
  // NEAR GRADUATION: the made launch bought to about 60% of its curve.
  {
    const h = (await rawCall(APP.lens, sel("launchState(address)") + addrWord(made.token))).replace(/^0x/, "");
    const at = (i) => BigInt("0x" + h.slice(i * 64, i * 64 + 64));
    const real = at(6), threshold = at(7);
    const net = (threshold * 60n) / 100n - real;
    await buyOn(made.curve, (net * 10000n) / 9800n + 1n);
  }
  const reg = await lensLaunches(APP.lens);
  const head = parseInt((await rpcRaw("eth_getBlockByNumber", ["latest", false])).number, 16);
  const stu = reg.launches.find((v) => v.token === made.token);
  expect(Number((stu.realQuoteReserve * 10000n) / stu.threshold) / 100).toBeGreaterThanOrEqual(50);
  // stats.json AS THE INDEX WRITES IT: the made launch traded just now by two;
  // another a few blocks earlier by fifty, over its whole life - more traders,
  // an older trade; every other one long ago; a sharing record for a launch
  // with no distributor.
  const older = reg.launches.find((v) => v.token !== made.token && (v.status === 1 || v.status === 3));
  expect(older, "the registry has a second launch to trade earlier").toBeTruthy();
  const statsWith = (list) => {
    const launches = {};
    for (const v of list) {
      const mine = v.token === made.token, old = older && v.token === older.token;
      launches[v.token] = { curve: v.curve, quote: v.quote, quoteDecimals: 18, status: ["notFound", "selling", "waiting", "graduated"][v.status],
        firstTradeBlock: 1, lastTradeBlock: mine ? head : old ? head - 5 : 1, curveBuys: 1, curveSells: 0, buyers: 1, traders: mine ? 2 : old ? 50 : 1,
        curveVolume: mine ? WETH_ASSET.graduationThreshold : "0", poolSwaps: 0, poolVolume: "0", holders: 1,
        holderSharing: mine ? { distributor: "0x" + "11".repeat(20), paidQuote: "1000", paidToken: "0" } : null };
    }
    return { schema: "curb.stats/1", chainId: id, launches, totals: {} };
  };
  const p = await openPage(browser, "/?" + new URLSearchParams({ rpc: STATE.rpc, lens: APP.lens }).toString(),
    { config: siteConfig(APP.lens, id, dep), stats: statsWith(reg.launches), id, deployment: dep });
  await expect(p.locator("#highlights")).toBeVisible({ timeout: 60_000 });
  // TRADED TODAY: only launches that traded in the last day, THE LATEST TRADE
  // FIRST - not the most traders over a life, which the shelf used to rank by
  // and called "Trending" (Codex, Sprint 2 review).
  await expect(p.locator('[data-shelf="trending"] h2')).toHaveText("Traded today");
  await expect(p.locator('[data-shelf="trending"] .hlCard')).toHaveCount(2);
  expect(await p.locator('[data-shelf="trending"] .hlCard').evaluateAll((els) => els.map((e) => e.dataset.token))).toEqual([made.token, older.token]);
  await expect(p.locator('[data-shelf="trending"] [data-k="figure"]').first()).toHaveText(/^\d+(s|m) ago$/);
  // THE CANDIDATES FOR NEAR GRADUATION ARE RANKED WITHOUT UNITS: thirty
  // launches on an 18-decimal asset with far more raw volume do not push out
  // one on a 6-decimal asset before its raise is read; and volume against the
  // threshold, not raw volume, orders them.
  const pickNear = await p.evaluate(() => {
    const E = 10n ** 18n, M = 10n ** 6n;
    const list = [];
    for (let i = 0; i < 30; i++) list.push({ token: "w" + i, e: { status: "selling", quote: "0xweth", curveVolume: String(6n * E + BigInt(i)) } });
    list.push({ token: "usdc", e: { status: "selling", quote: "0xusdc", curveVolume: String(9000n * M) } });
    list.push({ token: "small", e: { status: "selling", quote: "0xusdc", curveVolume: String(4000n * M) } });
    const thr = new Map([["0xweth", 10n * E], ["0xusdc", 10000n * M]]);
    return window.CurbBrowse.nearCandidates(list, thr).map((x) => x.token);
  });
  expect(pickNear, "the 6-decimal launch at 90% of its raise").toContain("usdc");
  expect(pickNear[0], "ranked by volume against the threshold").toBe("usdc");
  expect(pickNear, "a launch under half its raise").not.toContain("small");
  expect(pickNear.length).toBe(31);
  // NEAR GRADUATION: its raise as the lens has it now.
  await expect(p.locator('[data-shelf="near"] .hlCard')).toHaveCount(1);
  const shown = Math.min(Number((stu.realQuoteReserve * 10000n) / stu.threshold) / 100, 100).toFixed(1) + "%";
  await expect(p.locator('[data-shelf="near"] [data-k="figure"]')).toHaveText(shown);
  // GRADUATED: every graduated launch of the registry, the newest LAUNCHES
  // first, four at most - named for what is measured: nothing here dates a
  // graduation.
  const grads = reg.launches.filter((v) => v.status === 3).sort((x, y) => y.launchedAt - x.launchedAt);
  if (grads.length) {
    await expect(p.locator('[data-shelf="graduated"] h2')).toHaveText("Graduated");
    await expect(p.locator('[data-shelf="graduated"] .hlHead p')).toHaveText("Now trading in a locked pool, the newest launches first.");
    const on = await p.locator('[data-shelf="graduated"] .hlCard').evaluateAll((els) => els.map((e) => e.dataset.token));
    expect(on.length).toBe(Math.min(4, grads.length));
    const when = on.map((t) => grads.find((v) => v.token === t).launchedAt);
    // THE NEWEST FOUR, newest first: none left off is newer than the last one shown.
    expect(when).toEqual([...when].sort((x, y) => y - x));
    expect(grads.filter((v) => !on.includes(v.token)).every((v) => v.launchedAt <= when[when.length - 1])).toBe(true);
  } else {
    await expect(p.locator('[data-shelf="graduated"]')).toHaveCount(0);
  }
  // COMMUNITY REWARDS: a record naming a distributor the lens does not is no payout.
  await expect(p.locator('[data-shelf="rewards"]')).toHaveCount(0);
  expect(p.errors).toEqual([]);
  await p.close();

  // A FILE THAT PUTS NOTHING ON A SHELF SHOWS NONE.
  const quiet = statsWith([]);
  const q = await openPage(browser, "/?" + new URLSearchParams({ rpc: STATE.rpc, lens: APP.lens }).toString(),
    { config: siteConfig(APP.lens, id, dep), stats: quiet, id, deployment: dep });
  await expect(q.locator(".launch").first()).toBeVisible({ timeout: 60_000 });
  await q.waitForTimeout(3000);
  await expect(q.locator("#highlights")).toBeHidden();
  expect(q.errors).toEqual([]);
  await q.close();
});

// ------------------------------------------------------------ the last sellable token
//
// A BUY THAT TAKES THE LAST SELLABLE TOKEN FILLS THE CURVE, clamped or not:
// the curve graduates in that same transaction and refuses any sale after it
// (sellableTokens() is 0). The sample trades marked a row full only when the
// buy was clamped, so a buy coming out at exactly what was left still offered
// a sale back (Codex, Sprint 2 review). First the boundary on the curve's own
// arithmetic - left exactly what the buy brings out, one more, one fewer -
// then the made launch on the chain: one unit of the asset short of filling
// it, a buy the chain sells back for what the page says (in a snapshot); and
// the least that fills it, after which the chain refuses a sale.
test("a buy that takes the last sellable token fills the curve: the page offers no sale back, and the chain refuses one", async ({ browser }) => {
  test.setTimeout(180_000);
  expect(made, "the launch the trades test made").toBeTruthy();
  const factory = await wethFactory();
  const p = await openPage(browser, formUrl(APP.lens, factory));
  await formRead(p, WETH);
  const edge = await p.evaluate(() => {
    const S = window.CurbStudio, A = window.CurbApp;
    const r = { quote: 4n * 10n ** 18n, token: 10n ** 27n }, fees = { fee: 100n, tax: 100n }, raw = 10n ** 18n;
    const out = A.quoteBuy(raw, r, fees, 10n ** 27n).out;
    const at = (sellable) => { const t = S.sampleTrade({ r, sellable, fees }, raw); return t && { full: t.full, back: !!t.back, clamped: t.clamped }; };
    return { exactly: at(out), oneMore: at(out + 1n), oneFewer: at(out - 1n) };
  });
  expect(edge.exactly, "left exactly what the buy brings out").toEqual({ full: true, back: false, clamped: false });
  expect(edge.oneMore, "left one token more").toEqual({ full: false, back: true, clamped: false });
  expect(edge.oneFewer, "left one token fewer").toEqual({ full: true, back: false, clamped: true });

  const state = async () => {
    const h = (await rawCall(APP.lens, sel("launchState(address)") + addrWord(made.token))).replace(/^0x/, "");
    const at = (i) => BigInt("0x" + h.slice(i * 64, i * 64 + 64));
    return { status: Number(at(0)), rq: at(4), rt: at(5) };
  };
  const s0 = await state();
  expect(s0.status, "the made launch is still selling").toBe(1);
  const sellable = BigInt(await rawCall(made.curve, sel("sellableTokens()")));
  const fee = BigInt(await rawCall(made.curve, sel("feeBps()"))), tax = BigInt(await rawCall(made.curve, sel("creatorTaxBps()")));
  const plan = await p.evaluate(({ rq, rt, sellable, fee, tax }) => {
    const A = window.CurbApp, S = window.CurbStudio;
    const r = { quote: BigInt(rq), token: BigInt(rt) }, fees = { fee: BigInt(fee), tax: BigInt(tax) }, s = BigInt(sellable);
    // THE LEAST AMOUNT WHOSE BUY BRINGS OUT EVERY SELLABLE TOKEN, unclamped.
    let lo = 0n, hi = 10n ** 30n;
    while (hi - lo > 1n) { const mid = (lo + hi) / 2n; if (A.quoteBuy(mid, r, fees, 2n ** 255n).out >= s) hi = mid; else lo = mid; }
    const at = { r, sellable: s, fees };
    const fill = S.sampleTrade(at, hi), under = S.sampleTrade(at, lo);
    return { fill: hi.toString(), under: lo.toString(), fillFull: fill.full, underFull: under.full, underOut: under.out.toString(),
      underBack: under.back ? under.back.out.toString() : null };
  }, { rq: s0.rq.toString(), rt: s0.rt.toString(), sellable: sellable.toString(), fee: fee.toString(), tax: tax.toString() });
  expect(plan.fillFull, "the least buy that fills it, marked full").toBe(true);
  expect(plan.underFull, "one unit less, marked full").toBe(false);
  expect(plan.underBack, "one unit less, offered no sale back").not.toBeNull();
  await p.close();

  const b = await buyer();
  await rpcRaw("anvil_setBalance", [b, "0x" + (10000n * 10n ** 18n).toString(16)]);
  // ONE UNIT SHORT: the chain sells it back for what the page said. Undone after.
  const snap = await rpcRaw("evm_snapshot", []);
  try {
    const u = await buyOn(made.curve, BigInt(plan.under));
    expect(u.tokens, "one unit short: tokens").toBe(BigInt(plan.underOut));
    expect(BigInt(await rawCall(made.curve, sel("sellableTokens()"))), "one unit short left nothing to sell").toBeGreaterThan(0n);
    const back = await sellOn(made.curve, made.token, u.tokens);
    expect(back.out, "one unit short: the sale back").toBe(BigInt(plan.underBack));
  } finally {
    await rpcRaw("evm_revert", [snap]);
  }
  // THE FILL: the launch graduates in the same transaction, and sells no more.
  const f = await buyOn(made.curve, BigInt(plan.fill), { fills: true });
  expect(f.tokens, "the fill brought out every sellable token").toBe(sellable);
  expect((await state()).status, "the launch after its curve filled").toBe(3);
  await send(b, made.token, sel("approve(address,uint256)") + addrWord(made.curve) + word(f.tokens));
  let refused = null;
  try {
    await rpcRaw("eth_call", [{ from: b, to: made.curve, data: sel("sell(uint256,uint256,address)") + word(10n ** 18n) + word(0) + addrWord(b) }, "latest"]);
  } catch (e) { refused = e; }
  expect(refused, "the curve sold after it filled").toBeTruthy();
  made.graduated = true;
});

// ------------------------------------------------------------ a graduated launch's liquidity
//
// WHAT A GRADUATED LAUNCH HOLDS OF ITS ASSET IS ITS LOCKED POSITION'S, as taking
// the position out pays it - not the pool's active liquidity, which counts
// every position in range: a narrow one someone adds put far more in the
// markets' figure than the launch has (Codex, Sprint 2 review: L 1,000,000 at
// ticks -10..10 holds 499, and was counted as 1,000,000). The position is
// taken out for real, in a snapshot undone after (v4-lock.js); then a narrow
// position is added to the same pool from another address, and the figure
// does not move while the pool's active liquidity does. And the launch's
// promo image, on Curb's own deployment, says it is live and its liquidity
// locked for good.
test("a graduated launch's liquidity is its locked position as taking it out pays it, and a narrow position added to its pool does not change it", async ({ browser }) => {
  test.setTimeout(240_000);
  expect(made && made.graduated, "the launch the last test filled").toBeTruthy();
  const v4 = require("./v4-lock.js")(rpcRaw);
  const graduator = addrOf(await rawCall(APP.lens, sel("graduator()")));
  const side = (o) => (o.key.currency0.toLowerCase() === WETH ? o.amount0 : o.amount1);
  const out = await v4.lockedPrincipal(graduator, made.token);
  const locked = side(out);
  expect(locked > 0n, "the locked position holds no ETH").toBe(true);
  const id = await chainId();
  const dep = await forkDeployment();
  const look = async () => {
    const p = await openPage(browser, "/markets?" + new URLSearchParams({ rpc: STATE.rpc, lens: APP.lens }).toString(),
      { config: siteConfig(APP.lens, id, dep), deployment: dep });
    const mine = () => p.evaluate((t) => {
      const l = window.CurbMarkets && window.CurbMarkets.launches;
      const m = l && l.find((x) => x.token.toLowerCase() === t);
      return m && m.locked !== null ? { locked: m.locked, liq: window.CurbMarkets.liquidityOf("WETH") } : null;
    }, made.token);
    await expect.poll(mine, { timeout: 120_000, message: "the markets never read the launch's position" }).not.toBeNull();
    const r = await mine();
    expect(p.errors).toEqual([]);
    await p.close();
    return r;
  };
  const before = await look();
  expect(BigInt(before.locked), "the page's figure against the position taken out").toBe(locked);

  // SOMEONE ELSE'S NARROW POSITION, fifty times the launch's liquidity, at the pool's price.
  const pool0 = await v4.poolNow(out.poolId);
  const b = await buyer();
  await send(b, WETH, sel("deposit()"), 50n * 10n ** 18n);
  const added = out.liquidity * 50n;
  await v4.mintNarrow(b, out, added);
  const pool1 = await v4.poolNow(out.poolId);
  expect(pool1.active, "the pool's active liquidity took the new position").toBe(pool0.active + added);
  expect(pool1.sqrt, "adding liquidity moved the price").toBe(pool0.sqrt);
  const after = await look();
  expect(after.locked, "the launch's figure moved with someone else's position").toBe(before.locked);
  expect(after.liq, "the asset's liquidity moved with someone else's position").toBe(before.liq);
  expect(side(await v4.lockedPrincipal(graduator, made.token)), "the position itself").toBe(locked);

  // ITS PROMO IMAGE, from its page on Curb's own deployment.
  const t = await openPage(browser, "/token/" + made.token, { config: siteConfig(APP.lens, id, dep), deployment: dep });
  await expect(t.locator("#tvPromo")).toBeVisible({ timeout: 60_000 });
  await t.click("#tvPromo");
  await expect(t.locator("#pvCanvas canvas")).toHaveCount(1, { timeout: 20_000 });
  expect(await t.locator("#pvCanvas canvas").evaluate((c) => JSON.parse(c.dataset.lines))).toEqual(
    ["Curb", "Live on Base", "$STU", "Studio Probe", "Paired with ETH", "2% trade fee", "Liquidity locked for good", "curbfun.xyz"]);
  await expect(t.locator("#pvX")).toBeVisible();
  const x = new URL(await t.locator("#pvX").getAttribute("href"));
  expect(x.searchParams.get("text")).toBe("$STU is live on Curb, paired with ETH.");
  expect(x.searchParams.get("url")).toBe("https://curbfun.xyz/token/" + made.token);
  expect(t.errors).toEqual([]);
  await t.close();
});

// ------------------------------------------------------------ the preview after a first buy
//
// THE PREVIEW IS THE LAUNCH AS ITS OWN TRANSACTION LEAVES IT, the creator's
// first buy made: it priced the curve before that buy, so a launch with one
// showed the market cap and progress of a launch without (Codex, Sprint 2
// review: $8,000 and 0.0% where the launch opens at $12,450.05 and 9.9%).
// Each way of typing the first buy - an amount, a share of the supply - is
// previewed and then launched, and the preview's reserves, raise, progress,
// trades and market cap are held against the lens's record of the launch.
// The first, with its holders sharing the creator tax, is then the community
// rewards shelf's: a payout the index records for its own distributor is shown.
test("the preview prices a launch after its creator's first buy, typed as an amount or a share, as the launch's own transaction leaves it", async ({ browser }) => {
  test.setTimeout(240_000);
  const factory = await wethFactory();
  const { per } = await feedPer(WETH_ASSET);
  const launched = {};
  // AN AMOUNT UNDER THE FIRST-BUY CEILING: the e2e WETH factory's 20% of the
  // supply costs about 0.43 ETH, so 0.5 was capped by the form and the sentence
  // rightly said 0.425257 ETH for 19.99% - not the amount typed.
  for (const [mode, value, sym, holders] of [["amount", "0.2", "DEVA", true], ["pct", "5", "DEVP", false]]) {
    const p = await openPage(browser, formUrl(APP.lens, factory), { account: OWNER });
    await formRead(p, WETH);
    await p.evaluate(() => window.CurbApp.connect());
    await p.fill("#nName", "Dev Preview " + mode);
    await p.fill("#nSymbol", sym);
    await p.fill("#nTax", "3");
    if (holders) await p.check("#nShare");
    await p.click(`#devMode [data-mode="${mode}"]`);
    await p.fill(mode === "pct" ? "#nDevPct" : "#nDevBuy", value);
    await expect(p.locator("#devBuyOut")).toContainText("of the supply", { timeout: 20_000 });
    await p.click("#previewBtn");
    const card = p.locator("#pvBody .tvCard");
    await expect(card).toHaveAttribute("data-real", /^[1-9][0-9]*$/, { timeout: 20_000 });
    const shown = await card.evaluate((e) => ({ ...e.dataset,
      mcap: e.querySelector('[data-k="mcap"]').textContent, progress: e.querySelector('[data-k="progress"]').textContent,
      trades: e.querySelector('[data-k="trades"]').textContent, text: e.innerText }));
    expect(shown.trades).toBe("1");
    expect(shown.text).toMatch(mode === "pct" ? /After your own first buy: [0-9.,]+ ETH for 5\.0\d% of the supply, made in the launch's own transaction\./
      : /After your own first buy: 0\.2 ETH for [0-9.]+% of the supply, made in the launch's own transaction\./);
    await p.click("#pvClose");
    await p.click("#create");
    await expect(p.locator("#msg")).toContainText("Launched", { timeout: 60_000 });
    const token = (await p.evaluate(() => window.CurbApp.state.chainCfg.token)).toLowerCase();
    await p.close();
    // THE LENS'S RECORD OF IT, just launched.
    const h = (await rawCall(APP.lens, sel("launchState(address)") + addrWord(token))).replace(/^0x/, "");
    const at = (i) => BigInt("0x" + h.slice(i * 64, i * 64 + 64));
    const supply = BigInt(await rawCall(token, sel("totalSupply()")));
    expect(shown.quoteReserve, mode + ": the curve's asset reserve").toBe(at(4).toString());
    expect(shown.tokenReserve, mode + ": the curve's token reserve").toBe(at(5).toString());
    expect(shown.real, mode + ": the raise").toBe(at(6).toString());
    expect(shown.progress, mode + ": the progress").toBe((Number((at(6) * 10000n) / at(7)) / 100).toFixed(1) + "%");
    expect(shown.mcap, mode + ": the market cap").toBe(money((toFloat(at(4), 18) / toFloat(at(5), 18)) * per * toFloat(supply, 18)));
    launched[mode] = { token, curve: addrOf(h.slice(64, 128)), distributor: "0x" + h.slice(15 * 64 + 24, 16 * 64) };
  }

  // COMMUNITY REWARDS: the sharing launch's payout, for its own distributor, is on the shelf.
  const s = launched.amount;
  expect(/^0x0{40}$/.test(s.distributor), "the launch with sharing has no distributor").toBe(false);
  const id = await chainId();
  const dep = await forkDeployment();
  const paid = 2n * 10n ** 18n;
  const stats = { schema: "curb.stats/1", chainId: id, totals: {}, launches: { [s.token]: { curve: s.curve, quote: WETH, quoteDecimals: 18,
    status: "selling", firstTradeBlock: 1, lastTradeBlock: 1, curveBuys: 1, curveSells: 0, buyers: 1, traders: 1, curveVolume: "0",
    poolSwaps: 0, poolVolume: "0", holders: 1, holderSharing: { distributor: s.distributor, paidQuote: paid.toString(), paidToken: "0" } } } };
  const home = await openPage(browser, "/?" + new URLSearchParams({ rpc: STATE.rpc, lens: APP.lens }).toString(),
    { config: siteConfig(APP.lens, id, dep), stats, id, deployment: dep });
  const shelf = home.locator('[data-shelf="rewards"]');
  await expect(shelf.locator(".hlCard")).toHaveCount(1, { timeout: 60_000 });
  await expect(shelf.locator("h2")).toHaveText("Community rewards");
  await expect(shelf.locator(".hlCard")).toHaveAttribute("data-token", s.token);
  const compact = (n) => { let a = n, i = -1; const u = ["K", "M", "B", "T"]; const trim = (x) => (x.includes(".") ? x.replace(/0+$/, "").replace(/\.$/, "") : x);
    if (a < 1000) return trim(a.toFixed(2)); while (a >= 1000 && i < 3) { a /= 1000; i++; } return trim(a.toFixed(i === 0 ? 1 : 2)) + u[i]; };
  await expect(shelf.locator('[data-k="figure"]')).toHaveText("$" + compact(2 * per));
  expect(home.errors).toEqual([]);
  await home.close();
});
