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
async function send(from, to, data, value = 0n) {
  const hash = await rpcRaw("eth_sendTransaction", [{ from, to, data, value: "0x" + value.toString(16) }]);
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
async function buyOn(curve, amount) {
  const b = await buyer();
  await send(b, WETH, sel("deposit()"), amount);
  await send(b, WETH, sel("approve(address,uint256)") + addrWord(curve) + word(amount));
  const r = await send(b, curve, sel("buy(uint256,uint256,address)") + word(amount) + word(0) + addrWord(b));
  // THE NETWORK FEE THE TABLE STATES assumes a trade takes at most 300,000 gas.
  expect(parseInt(r.gasUsed, 16), "a buy's gas").toBeLessThanOrEqual(300000);
  const log = r.logs.find((l) => l.address.toLowerCase() === curve && l.topics[0] === TOPIC_BUY);
  expect(log, "the buy left no CurveBuy").toBeTruthy();
  const w = wordsOf(log.data);
  return { spent: w[0], tokens: w[1], fee: w[2], tax: w[3], block: parseInt(r.blockNumber, 16) };
}
async function sellOn(curve, token, tokens) {
  const b = await buyer();
  await send(b, token, sel("approve(address,uint256)") + addrWord(curve) + word(tokens));
  const r = await send(b, curve, sel("sell(uint256,uint256,address)") + word(tokens) + word(0) + addrWord(b));
  expect(parseInt(r.gasUsed, 16), "a sale's gas").toBeLessThanOrEqual(300000);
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
  // A SHORT FILE COUNTS NOTHING IT DOES NOT HOLD: one launch left out, and an
  // asset it then names none of is not known to have none.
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
    expect(shown, a.symbol + ": its launches from a short file").toBe(a.token.toLowerCase() === q ? (n - 1 === 0 ? "—" : String(n - 1)) : n === 0 ? "—" : String(n));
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
  expect(drawn.lines).toEqual(["Curb", "Launching on Base", "$PRM", "Promo Probe", "Paired with ETH", "3% trade fee",
    "Liquidity locked forever", "curbfun.xyz"]);
  expect(drawn.lit, "the ticker's box is empty").toBeGreaterThan(2000);
  // NO STOCK'S OR COIN'S MARK: the only picture drawn is the launch's own logo,
  // and the asset is named by its ticker in a line above.
  const [dl] = await Promise.all([p.waitForEvent("download"), p.click("#pvDownload")]);
  expect(dl.suggestedFilename()).toBe("curb-prm.png");
  const png = fs.readFileSync(await dl.path());
  expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 675]);
  // A POST BEFORE THE LAUNCH LINKS THE SITE, NOT THE DRAFT.
  const x = new URL(await p.locator("#pvX").getAttribute("href"));
  expect(x.origin + x.pathname).toBe("https://x.com/intent/post");
  expect(x.searchParams.get("url")).toBe("https://curbfun.xyz");
  expect(x.searchParams.get("text")).toContain("$PRM");
  const tg = new URL(await p.locator("#pvTg").getAttribute("href"));
  expect(tg.origin + tg.pathname).toBe("https://t.me/share/url");
  expect(tg.searchParams.get("url")).toBe("https://curbfun.xyz");
  await p.click("#pvClose");
  await expect(p.locator("#pvDialog")).toBeHidden();
  expect(away, "something left the page").toEqual([]);
  expect(p.errors).toEqual([]);
  await p.close();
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
  // NETWORK GAS IS NAMED IN DOLLARS, read from the endpoint's gas price and Base's L1 fee oracle.
  await expect(p.locator("#tradesOut")).toHaveAttribute("data-gas-wei", /^[1-9][0-9]*$/, { timeout: 20_000 });
  await expect(p.locator("#tradesNote")).toContainText(/Network gas is on top: about \$[0-9.,]+ a trade/);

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
  const sale = await sellOn(curve, token, buy.tokens);
  expect(sale.out, "paid back").toBe(BigInt(r.backRaw));
  // A ROW THAT FILLS THE CURVE OFFERS NO SALE BACK, and says why; every other row does offer one.
  for (const size of [100, 1000, 10000]) {
    const fills = BigInt(rows[size].spentRaw) < BigInt(rows[size].quoteRaw);
    expect(rows[size].backRaw === undefined, "$" + size + ": a sale back offered").toBe(fills);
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
    await expect(box).toHaveAttribute("data-a", /./, { timeout: 30_000 });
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
  // stats.json AS THE INDEX WRITES IT: the made launch traded just now by two,
  // every other one long ago; a sharing record for a launch with no distributor.
  const statsWith = (list) => {
    const launches = {};
    for (const v of list) {
      const mine = v.token === made.token;
      launches[v.token] = { curve: v.curve, quote: v.quote, quoteDecimals: 18, status: ["notFound", "selling", "waiting", "graduated"][v.status],
        firstTradeBlock: 1, lastTradeBlock: mine ? head : 1, curveBuys: 1, curveSells: 0, buyers: 1, traders: mine ? 2 : 1,
        curveVolume: mine ? WETH_ASSET.graduationThreshold : "0", poolSwaps: 0, poolVolume: "0", holders: 1,
        holderSharing: mine ? { distributor: "0x" + "11".repeat(20), paidQuote: "1000", paidToken: "0" } : null };
    }
    return { schema: "curb.stats/1", chainId: id, launches, totals: {} };
  };
  const p = await openPage(browser, "/?" + new URLSearchParams({ rpc: STATE.rpc, lens: APP.lens }).toString(),
    { config: siteConfig(APP.lens, id, dep), stats: statsWith(reg.launches), id, deployment: dep });
  await expect(p.locator("#highlights")).toBeVisible({ timeout: 60_000 });
  // TRENDING: the made launch, and only launches that traded in the last day.
  await expect(p.locator('[data-shelf="trending"] .hlCard')).toHaveCount(1);
  await expect(p.locator('[data-shelf="trending"] .hlCard')).toHaveAttribute("data-token", made.token);
  await expect(p.locator('[data-shelf="trending"] [data-k="figure"]')).toHaveText("2 traders");
  // NEAR GRADUATION: its raise as the lens has it now.
  await expect(p.locator('[data-shelf="near"] .hlCard')).toHaveCount(1);
  const shown = Math.min(Number((stu.realQuoteReserve * 10000n) / stu.threshold) / 100, 100).toFixed(1) + "%";
  await expect(p.locator('[data-shelf="near"] [data-k="figure"]')).toHaveText(shown);
  // RECENTLY GRADUATED: every graduated launch of the registry, the newest first, four at most.
  const grads = reg.launches.filter((v) => v.status === 3).sort((x, y) => y.launchedAt - x.launchedAt);
  if (grads.length) {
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
