// THE PERSONAL PAGES (Sprint 3): /creator (creator.js), /portfolio
// (portfolio.js), the watch star (personal.js) and the notifications
// (notify.js).
//
// THE FIXTURE IS MADE HERE, ON THE CHAIN: a fresh creator launches two tokens
// on the WETH factory, another address launches a third, a buyer buys both of
// the creator's, and the creator sweeps one curve's fees into the escrow - so
// the creator is paid in one asset by two launches through one escrow.
//
// EVERY FIGURE IS HELD AGAINST THE CHAIN OR AGAINST A HAND COUNT:
//   the list           the lens's records naming the creator, and no other
//   claimable          the escrow's and the hook's balances, each read once
//                      for the asset, and each curve's unswept part
//   trading figures    a history file written out below, counted by hand
//   the share card     the very strings the page's figures show
//   balances           balanceOf, for every launch
//   the watch list     kept across a reload; the requests a page makes are the
//                      same whatever is on it
//   notifications      only the tokens chosen, once each
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const STATE = JSON.parse(fs.readFileSync(path.join(__dirname, ".state.json"), "utf8"));
const APP = STATE.app;
require("../keccak.js");
require("../abi.js");
const { keccak256 } = globalThis.CurbKeccak;
const { encode, T } = globalThis.CurbAbi;
const D = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "agents", "deployment.json"), "utf8"));
const WETH = "0x4200000000000000000000000000000000000006";
const ZERO = "0x0000000000000000000000000000000000000000";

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
const num = async (to, sig, args = "") => wordsOf(await rawCall(to, sel(sig) + args))[0];
const named = (s) => "0x" + keccak256("0x" + Buffer.from("curb personal.spec " + s).toString("hex")).slice(-40);
const E18 = 10n ** 18n;

async function send(from, to, data, value = 0n) {
  const hash = await rpcRaw("eth_sendTransaction", [{ from, to, data, value: "0x" + value.toString(16) }]);
  let r = null;
  for (let i = 0; i < 50 && !r; i++) { r = await rpcRaw("eth_getTransactionReceipt", [hash]); if (!r) await new Promise((s) => setTimeout(s, 100)); }
  return r;
}
async function sendOk(from, to, data, value = 0n) {
  const r = await send(from, to, data, value);
  expect(r && r.status, "a transaction this test sent failed: " + to + " " + data.slice(0, 10)).toBe("0x1");
  return r;
}
async function account(name) {
  const a = named(name);
  await rpcRaw("anvil_impersonateAccount", [a]);
  await rpcRaw("anvil_setBalance", [a, "0x" + (100n * E18).toString(16)]);
  return a;
}

/// EVERY LAUNCH A LENS LISTS, the words these tests read.
async function lensLaunches(lens) {
  const registry = addrOf(await rawCall(lens, sel("registry()")));
  const n = Number(BigInt(await rawCall(registry, sel("launchCount()"))));
  const out = [];
  for (let start = 0; start < n; start += 50) {
    const count = Math.min(50, n - start);
    const h = (await rawCall(lens, sel("launchPage(uint256,uint256)") + word(start) + word(count))).replace(/^0x/, "");
    const at = (i) => BigInt("0x" + h.slice(i * 64, i * 64 + 64));
    const ad = (i) => "0x" + h.slice(i * 64 + 24, i * 64 + 64).toLowerCase();
    const tokensAt = Number(at(0)) / 32, viewsAt = Number(at(1)) / 32, m = Number(at(tokensAt));
    const stride = (h.length / 64 - viewsAt - 1) / m;
    for (let i = 0; i < m; i++) {
      const b = viewsAt + 1 + i * stride;
      out.push({ token: ad(tokensAt + 1 + i), status: Number(at(b)), curve: ad(b + 1), quote: ad(b + 2), beneficiary: ad(b + 3),
        quoteReserve: at(b + 4), tokenReserve: at(b + 5), real: at(b + 6), threshold: at(b + 7), hook: ad(b + 13) });
    }
  }
  return { registry, launches: out };
}

/// A LAUNCH ON `factory`, sent by `from` itself: { token, curve }.
async function launchFrom(from, factory, name, symbol) {
  const policy = wordsOf(await rawCall(factory, sel("currentPlatformPolicy()")));
  const tax = await num(factory, "minTotalTaxBps()");
  const salt = keccak256("0x" + Buffer.from(name + symbol + from).toString("hex"));
  const data = sel("launch((string,string,string,bytes32,address,uint16,uint256,address,uint16,address,address))") + encode(
    [T.tuple([T.string, T.string, T.string, T.bytesN(32), T.address, T.uint(16), T.uint(256), T.address, T.uint(16), T.address, T.address])],
    [[name, symbol, "", salt, from, tax, 0n, ZERO, policy[0], addrOf("0x" + word(policy[1])), ZERO]]).slice(2);
  await sendOk(from, factory, data);
  const all = (await lensLaunches(APP.lens)).launches;
  const got = [];
  for (const x of all) {
    const s = String(await rawCall(x.token, sel("symbol()")));
    if (Buffer.from(s.slice(2 + 128), "hex").toString("utf8").replace(/\0+$/, "") === symbol) got.push(x);
  }
  expect(got.length, "the launch " + symbol + " is in the lens once").toBe(1);
  return got[0];
}
async function buyOn(from, curve, amount) {
  await sendOk(from, WETH, sel("deposit()"), amount);
  await sendOk(from, WETH, sel("approve(address,uint256)") + addrWord(curve) + word(amount));
  await sendOk(from, curve, sel("buy(uint256,uint256,address)") + word(amount) + word(0) + addrWord(from));
}

/// The site's config with this fork's endpoint, lens and chain, and the
/// offered factories the e2e registry has.
async function siteConfig(lens, id) {
  const registry = addrOf(await rawCall(lens, sel("registry()")));
  const n = Number(await num(registry, "launcherCount()"));
  const factories = [];
  for (let i = 0; i < n; i++) factories.push(addrOf(await rawCall(registry, sel("launcherAt(uint256)") + word(i))));
  return require("./serve.js").testConfig() +
    "\nObject.assign(window.CURB_SITE, { rpc: " + JSON.stringify(STATE.rpc) + ", lens: " + JSON.stringify(lens) +
    ", chainId: " + id + ", factories: " + JSON.stringify(factories) + " });\n";
}

async function openPage(browser, url, { config = null, files = null, init = "", viewport = { width: 1280, height: 1000 } } = {}) {
  const p = await browser.newPage({ viewport, acceptDownloads: true });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.errors = errors;
  if (init) await p.addInitScript({ content: init });
  if (config) await p.route(/\/config\.js(\?.*)?$/, (r) => r.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: config }));
  if (files) {
    await p.route(/\/sharing\/\d+\/(stats|history\/.+)\.json$/, (r) => {
      const k = new URL(r.request().url()).pathname;
      const body = files[k];
      return body ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) }) : r.fulfill({ status: 404, body: "" });
    });
  }
  await p.goto(url);
  return p;
}

// --------------------------------------------------------------- the fixture
const F = {};
test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  test.setTimeout(240_000);
  F.id = parseInt(await rpcRaw("eth_chainId", []), 16);
  const registry = addrOf(await rawCall(APP.lens, sel("registry()")));
  const n = Number(await num(registry, "launcherCount()"));
  for (let i = 0; i < n && !F.factory; i++) {
    const f = addrOf(await rawCall(registry, sel("launcherAt(uint256)") + word(i)));
    if (addrOf(await rawCall(f, sel("quoteToken()"))) === WETH) F.factory = f;
  }
  expect(F.factory, "the e2e registry has a WETH factory").toBeTruthy();
  F.creator = await account("creator");
  F.other = await account("other creator");
  F.buyer = await account("buyer");
  F.a = await launchFrom(F.creator, F.factory, "Personal Alpha", "PALPHA");
  F.b = await launchFrom(F.creator, F.factory, "Personal Beta", "PBETA");
  F.c = await launchFrom(F.other, F.factory, "Personal Gamma", "PGAMMA");
  await buyOn(F.buyer, F.a.curve, E18 / 2n);
  await buyOn(F.buyer, F.b.curve, E18 / 5n);
  // THE CREATOR SWEEPS ONE CURVE: its part goes to the escrow, which holds
  // one balance for the creator in WETH. The other curve keeps its part unswept.
  let r = await send(F.creator, F.a.curve, sel("sweepFees(uint256)") + word(0));
  if (!r || r.status !== "0x1") {
    const policy = addrOf(await rawCall(F.a.curve, sel("feePolicy()")));
    const op = addrOf(await rawCall(policy, sel("feeSweepOperator()")));
    await rpcRaw("anvil_impersonateAccount", [op]);
    await rpcRaw("anvil_setBalance", [op, "0x" + (10n * E18).toString(16)]);
    r = await sendOk(op, F.a.curve, sel("sweepFees(uint256)") + word(0));
  }
  F.config = await siteConfig(APP.lens, F.id);
  const head = await rpcRaw("eth_getBlockByNumber", ["latest", false]);
  F.head = { number: parseInt(head.number, 16), ts: parseInt(head.timestamp, 16) };
});

/// WHAT THE CREATOR CAN CLAIM IN WETH, FROM THE CHAIN: the escrow's balance and
/// the hook's, each once for the asset, and what each curve holds unswept.
async function claimableNow() {
  const L = (await lensLaunches(APP.lens)).launches.filter((x) => x.beneficiary === F.creator);
  const escrows = new Set(), hooks = new Set();
  let total = 0n;
  for (const x of L) {
    escrows.add(addrOf(await rawCall(x.curve, sel("feeEscrow()"))));
    if (x.hook !== ZERO) hooks.add(x.hook);
    if (x.status === 1 || x.status === 2) {
      const dep = addrOf(await rawCall(x.curve, sel("deployer()")));
      const plat = addrOf(await rawCall(x.curve, sel("protocolFeeRecipient()")));
      const tax = await num(x.curve, "creatorTaxBalance()"), fee = await num(x.curve, "quoteFeeBalance()");
      const bps = await num(x.curve, "protocolFeeShareBps()");
      const protocol = (fee * bps) / 10000n;
      total += (dep === F.creator ? tax + (fee - protocol) : 0n) + (dep === F.creator && plat === F.creator ? protocol : 0n);
    }
  }
  let held = 0n;
  for (const e of escrows) held += await num(e, "balanceOfToken(address,address)", addrWord(F.creator) + addrWord(WETH));
  for (const h of hooks) held += await num(h, "owed(address,address)", addrWord(F.creator) + addrWord(WETH)).catch(() => 0n);
  return { total: total + held, escrowed: held, launches: L, escrows };
}

// --------------------------------------------------- the history file, by hand
/// ALPHA'S FILE: three addresses, four trades over three days, one sweep and a
/// plain transfer. Counted by hand: volume 1 + 2 + 0.4 + 0.5 = 3.9 WETH; four
/// trades by two traders, one of whom (U1) traded on three days; holders U1
/// (1000 - 400 + 300), U2 (1800 - 800) and U3 (800) = 3; new buyers two on
/// the first day; earned the sweep's 0.05 WETH.
function alphaFile() {
  const U1 = named("u1"), U2 = named("u2"), U3 = named("u3");
  const today = Math.floor(F.head.ts / 86400), d0 = today - 2;
  const at = (day, h, m = 0) => day * 86400 + h * 3600 + m * 60;
  const B = { 10: at(d0, 10, 5), 20: at(d0, 14), 30: at(d0 + 1, 9), 40: at(d0 + 2, 0) };
  const t = (n) => "0x" + n.toString(16);
  const lg = (address, topics, data, block, index) => ({ address, topics: topics.map((x) => (x.length === 66 ? x : "0x" + addrWord(x))),
    data: "0x" + data.map(word).join(""), blockNumber: t(block), logIndex: t(index), transactionHash: "0x" + word(block * 100 + index) });
  const file = {
    schema: "curb.history/1", chainId: F.id, token: F.a.token, curve: F.a.curve, from: 1, to: F.head.number,
    times: Object.fromEntries(Object.entries(B)),
    curveLogs: [
      lg(F.a.curve, ["0xec36bf571f136799e8dc0b0b8bea4b04d8bd3d43de838aab0d5fc21d4cbfc455", "0x01", U1], [E18, 1000n * E18, E18 / 100n, E18 / 50n], 10, 0),
      lg(F.a.curve, ["0xec36bf571f136799e8dc0b0b8bea4b04d8bd3d43de838aab0d5fc21d4cbfc455", "0x01", U2], [2n * E18, 1800n * E18, E18 / 50n, E18 / 25n], 20, 0),
      lg(F.a.curve, ["0x8113d738abdcb6b38357e9d53a54a7157861a09031b453651f0fe7fe151f59df", U1, U1], [400n * E18, 38n * E18 / 100n, 4n * E18 / 1000n, 16n * E18 / 1000n], 30, 0),
      lg(F.a.curve, ["0x9f4cd7c4ed99d08a797804560c9c5d71d2cf7e101f2e3b5e7d1ca8a24c370e4f"], [1n, 2n, 5n * E18 / 100n], 30, 5),
      lg(F.a.curve, ["0xec36bf571f136799e8dc0b0b8bea4b04d8bd3d43de838aab0d5fc21d4cbfc455", "0x01", U1], [E18 / 2n, 300n * E18, E18 / 200n, E18 / 100n], 40, 0),
    ],
    transfers: [
      lg(F.a.token, [topic("Transfer(address,address,uint256)"), F.a.curve, U1], [1000n * E18], 10, 1),
      lg(F.a.token, [topic("Transfer(address,address,uint256)"), F.a.curve, U2], [1800n * E18], 20, 1),
      lg(F.a.token, [topic("Transfer(address,address,uint256)"), U1, F.a.curve], [400n * E18], 30, 1),
      lg(F.a.token, [topic("Transfer(address,address,uint256)"), F.a.curve, U1], [300n * E18], 40, 1),
      lg(F.a.token, [topic("Transfer(address,address,uint256)"), U2, U3], [800n * E18], 40, 3),
    ],
    routerSold: [], swaps: [], fees: [],
  };
  return { file, d0, today, B };
}
/// Beta's numbers, in stats.json only (no history file): volume from there.
function statsFile() {
  const entry = { curve: F.b.curve, quote: WETH, quoteDecimals: 18, status: "Selling", firstTradeBlock: 1, lastTradeBlock: 2,
    curveBuys: 2, curveSells: 1, buyers: 2, traders: 2, curveVolume: "777000000000000000", poolSwaps: 0, poolVolume: "0", holders: 99 };
  return { schema: "curb.stats/1", chainId: F.id, generatedAt: { block: F.head.number, timestamp: F.head.ts },
    launches: { [F.b.token]: entry }, totals: {} };
}

// ------------------------------------------------------------------ /creator
test("the creator's dashboard lists exactly the launches the chain names them the creator of, and counts each figure as by hand", async ({ browser }) => {
  test.setTimeout(150_000);
  const { file, d0, today } = alphaFile();
  const files = { ["/sharing/" + F.id + "/history/" + F.a.token + ".json"]: file, ["/sharing/" + F.id + "/stats.json"]: statsFile() };
  const p = await openPage(browser, "/creator?a=" + F.creator, { config: F.config, files });
  await expect(p.locator("#creatorPage")).toHaveAttribute("data-ready", "true", { timeout: 90_000 });

  // THE LIST: the chain's records naming the creator, and not the other's.
  const chain = (await lensLaunches(APP.lens)).launches.filter((x) => x.beneficiary === F.creator).map((x) => x.token);
  expect(chain.sort()).toEqual([F.a.token, F.b.token].sort());
  const rows = await p.locator("#pList tbody tr").evaluateAll((trs) => trs.map((t) => t.dataset.token));
  expect(rows.sort()).toEqual(chain);
  expect(rows).not.toContain(F.c.token);

  // CLAIMABLE, PER ASSET: the escrow and the hook once each, plus each curve's unswept part.
  const want = await claimableNow();
  expect(want.escrowed, "the sweep put something in the escrow").toBeGreaterThan(0n);
  expect(want.escrows.size, "both launches pay through one escrow").toBe(1);
  const assets = await p.locator("#pClaim .pAsset").evaluateAll((xs) => xs.map((x) => [x.dataset.asset, x.dataset.amount]));
  expect(assets).toEqual([[WETH, want.total.toString()]]);

  // THE FIGURES OF ALPHA, from its file, against the hand count above.
  await p.click('#pPick [data-pick="' + F.a.token + '"]');
  const raw = async (k) => p.locator('#pTiles [data-k="' + k + '"]').getAttribute("data-raw");
  expect(JSON.parse(await raw("volume"))).toEqual({ [WETH]: (39n * E18 / 10n).toString() });
  expect(JSON.parse(await raw("earned"))).toEqual({ [WETH]: (5n * E18 / 100n).toString() });
  expect(await raw("holders")).toBe("3");
  expect(await raw("returning")).toBe("1/2");
  const per = await p.evaluate(() => window.CurbCreator.state().data.assets.get("0x4200000000000000000000000000000000000006").per);
  expect(per, "WETH has a dollar price on the fork").toBeGreaterThan(0);
  const usd = (x) => p.evaluate((n) => window.CurbPersonal.usd(n), x);
  await expect(p.locator('#pTiles [data-k="volume"] .v')).toHaveText(await usd(3.9 * per));
  await expect(p.locator('#pTiles [data-k="holders"] .v')).toHaveText("3");
  // NEW BUYERS: two on the first day, none since; HOLDERS: 2, 2, 3 at each day's end.
  const values = async (id) => (await p.locator("#" + id).getAttribute("data-values")).split(",").map(Number);
  const days = (await p.locator("#pBuyers").getAttribute("data-days")).split(",").map(Number);
  expect(days.length).toBe(30);
  expect(days[29]).toBe(today);
  const buyers = await values("pBuyers");
  expect(buyers[days.indexOf(d0)]).toBe(2);
  expect(buyers.reduce((a, b) => a + b, 0)).toBe(2);
  const holders = await values("pHolders");
  expect(holders.slice(days.indexOf(d0))).toEqual([2, 2, 3]);
  expect(holders.slice(0, days.indexOf(d0)).every((v) => v === 0)).toBe(true);
  // THE BUSIEST HOURS: four trades in four cells, by UTC weekday (Monday first) and hour.
  const wd = (day) => (new Date(day * 86400 * 1000).getUTCDay() + 6) % 7;
  const cells = await p.locator("#pHeat td").evaluateAll((tds) => tds.filter((td) => td.dataset.n !== "0").map((td) => [Number(td.dataset.wd), Number(td.dataset.h), Number(td.dataset.n)]));
  const wantCells = [[wd(d0), 10, 1], [wd(d0), 14, 1], [wd(d0 + 1), 9, 1], [wd(d0 + 2), 0, 1]]
    .sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  expect(cells).toEqual(wantCells);

  // BETA, NOT IN AN INDEX FILE: its volume from stats.json, its holders not said.
  await p.click('#pPick [data-pick="' + F.b.token + '"]');
  expect(JSON.parse(await raw("volume"))).toEqual({ [WETH]: "777000000000000000" });
  expect(await raw("holders")).toBe("");
  await expect(p.locator('#pTiles [data-k="holders"] .v')).toHaveText("—");

  // ALL: the two together; the share card draws the very strings.
  await p.click('#pPick [data-pick="all"]');
  expect(JSON.parse(await raw("volume"))).toEqual({ [WETH]: (39n * E18 / 10n + 777000000000000000n).toString() });
  const tile = (k) => p.locator('#pTiles [data-k="' + k + '"] .v').textContent();
  const lines = JSON.parse(await p.locator("#pCardImg").getAttribute("data-lines"));
  expect(lines).toEqual(["Curb", "Creator stats", F.creator.slice(0, 6) + "…" + F.creator.slice(-4) + "'s launches on Curb",
    "Launches", await tile("launches"), "Volume", await tile("volume"), "Holders", await tile("holders"), "Earned", await tile("earned"),
    "Most traded: $PALPHA", "curbfun.xyz"]);
  expect(await tile("launches")).toBe("2");
  // THE SITE'S OWN DEPLOYMENT (its lens, on chain 8453): a post to X carries the same figures.
  const x = new URL(await p.locator("#pShareX").getAttribute("href"));
  expect(x.origin + x.pathname).toBe("https://x.com/intent/post");
  expect(x.searchParams.get("text")).toBe("These launches on Curb: 2 launched, " + (await tile("volume")) + " volume, " + (await tile("holders")) + " holders.");
  expect(x.searchParams.get("url")).toBe("https://curbfun.xyz/creator?a=" + F.creator);
  const [dl] = await Promise.all([p.waitForEvent("download"), p.click("#pDownload")]);
  expect(dl.suggestedFilename()).toBe("curb-creator-stats.png");
  expect(p.errors).toEqual([]);
  await p.close();

  // ON A PHONE: nothing wider than the screen; the table is cards.
  const m = await openPage(browser, "/creator?a=" + F.creator, { config: F.config, files, viewport: { width: 375, height: 800 } });
  await expect(m.locator("#creatorPage")).toHaveAttribute("data-ready", "true", { timeout: 90_000 });
  expect(await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await m.locator("#pList tbody td").nth(1).evaluate((td) => getComputedStyle(td).display)).toBe("flex");
  expect(await m.locator("#pList tbody td").nth(1).getAttribute("data-label")).toBe("Market cap");
  expect(m.errors).toEqual([]);
  await m.close();
});

test("read through a link's own endpoint and lens, the card says it is a test deployment and offers no post", async ({ browser }) => {
  test.setTimeout(120_000);
  const p = await openPage(browser, "/creator?" + new URLSearchParams({ a: F.creator, rpc: STATE.rpc, lens: APP.lens }).toString());
  await expect(p.locator("#creatorPage")).toHaveAttribute("data-ready", "true", { timeout: 90_000 });
  expect(JSON.parse(await p.locator("#pCardImg").getAttribute("data-lines"))[1]).toBe("Test deployment");
  await expect(p.locator("#pShareX")).toBeHidden();
  expect(p.errors).toEqual([]);
  await p.close();
});

test("an address with no launches is told so, and a typed address is looked up", async ({ browser }) => {
  const p = await openPage(browser, "/creator", { config: F.config });
  await expect(p.locator("#msg")).toContainText("Connect a wallet", { timeout: 30_000 });
  await p.fill("#pAddr", "0x1234");
  await p.click("#pWho button");
  await expect(p.locator("#msg")).toContainText("not an address");
  await p.fill("#pAddr", F.buyer);
  await p.click("#pWho button");
  await expect(p.locator("#msg")).toContainText("has not launched a token", { timeout: 60_000 });
  expect(new URL(p.url()).searchParams.get("a")).toBe(F.buyer);
  expect(p.errors).toEqual([]);
  await p.close();
});

// ---------------------------------------------------------------- /portfolio
test("the portfolio's balances are the chain's, for every launch, and what an address launched leads to its dashboard", async ({ browser }) => {
  test.setTimeout(120_000);
  const p = await openPage(browser, "/portfolio?a=" + F.buyer, { config: F.config });
  await expect(p.locator("#portfolioPage")).toHaveAttribute("data-ready", "true", { timeout: 90_000 });
  const all = (await lensLaunches(APP.lens)).launches;
  const want = [];
  for (const x of all) {
    const b = await num(x.token, "balanceOf(address)", addrWord(F.buyer));
    if (b > 0n) want.push([x.token, b.toString()]);
  }
  expect(want.length).toBe(2);
  const got = await p.locator("#pHold tbody tr").evaluateAll((trs) => trs.map((t) => [t.dataset.token, t.dataset.balance]));
  expect(got.sort()).toEqual(want.sort());
  await expect(p.locator('#pTiles [data-k="held"] .v')).toHaveText("2");
  await expect(p.locator("#pMade")).toContainText("No tokens launched");
  await p.close();

  const c = await openPage(browser, "/portfolio?a=" + F.creator, { config: F.config });
  await expect(c.locator("#portfolioPage")).toHaveAttribute("data-ready", "true", { timeout: 90_000 });
  const made = await c.locator("#pMade tbody tr").evaluateAll((trs) => trs.map((t) => t.dataset.token));
  expect(made.sort()).toEqual([F.a.token, F.b.token].sort());
  expect(new URL(await c.locator("#pCreatorLink").getAttribute("href"), "http://x").searchParams.get("a")).toBe(F.creator);
  expect(c.errors).toEqual([]);
  await c.close();
});

/// THE NODE, WITH balanceOf ON THE GIVEN TOKENS ANSWERING AN ERROR: every
/// other call goes through as it is. Without multicall.js (as prod.spec's cold
/// visit), so that each call is its own entry in a JSON-RPC batch.
async function failBalances(p, tokens) {
  await p.route(/\/multicall\.js(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: "/* nothing gathered */" }));
  const bad = new Set(tokens.map((t) => t.toLowerCase()));
  const hit = (q) => q && q.method === "eth_call" && q.params && q.params[0] && String(q.params[0].data || "").startsWith("0x70a08231") &&
    bad.has(String(q.params[0].to || "").toLowerCase());
  await p.route((u) => u.href.replace(/\/$/, "") === STATE.rpc.replace(/\/$/, ""), async (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    let body;
    try { body = JSON.parse(req.postData() || "null"); } catch { return route.continue(); }
    const list = Array.isArray(body) ? body : [body];
    if (!list.some(hit)) return route.continue();
    const res = await route.fetch();
    const got = await res.json();
    const out = (Array.isArray(got) ? got : [got]).map((x) => {
      const q = list.find((y) => y && y.id === x.id);
      return hit(q) ? { jsonrpc: "2.0", id: x.id, error: { code: -32000, message: "header not found" } } : x;
    });
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(Array.isArray(got) ? out : out[0]) });
  });
}

// A BALANCE NOT READ IS NOT A BALANCE OF 0 (Codex, final review 02): none
// read is "could not be read", never "$0" and "No Curb tokens held"; some not
// read is the rest, with how many were not; a true zero stays zero.
test("the portfolio says which balances it could not read - none read is not $0, some not read are counted", async ({ browser }) => {
  test.setTimeout(150_000);
  const all = (await lensLaunches(APP.lens)).launches.map((x) => x.token);
  const open = async (who, fail) => {
    const p = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
    p.errors = [];
    p.on("pageerror", (e) => p.errors.push(e.message));
    await p.route(/\/config\.js(\?.*)?$/, (r) => r.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: F.config }));
    if (fail.length) await failBalances(p, fail);
    await p.goto("/portfolio?a=" + who);
    await expect(p.locator("#portfolioPage")).toHaveAttribute("data-ready", "true", { timeout: 90_000 });
    return p;
  };
  // NONE READ.
  const none = await open(F.buyer, all);
  await expect(none.locator('#pTiles [data-k="value"] .v')).toHaveText("—");
  await expect(none.locator('#pTiles [data-k="value"] .s')).toContainText("balances could not be read");
  await expect(none.locator('#pTiles [data-k="held"] .v')).toHaveText("—");
  await expect(none.locator("#pHold")).toContainText("None of the " + all.length + " balances could be read just now.");
  await expect(none.locator("#pHold")).not.toContainText("No Curb tokens held");
  expect(none.errors).toEqual([]);
  await none.close();
  // ONE OF THE TWO HELD NOT READ: the other is listed, and the one is counted.
  const some = await open(F.buyer, [F.a.token]);
  await expect(some.locator("#pHold tbody tr")).toHaveCount(1);
  expect(await some.locator("#pHold tbody tr").getAttribute("data-token")).toBe(F.b.token);
  await expect(some.locator('#pTiles [data-k="held"] .v')).toHaveText("1");
  await expect(some.locator('#pTiles [data-k="held"] .s')).toHaveText("1 balance not read");
  await expect(some.locator('#pTiles [data-k="value"] .s')).toContainText("1 balance not read");
  await expect(some.locator("#pHold")).toContainText("1 of the " + all.length + " balances could not be read just now");
  await some.close();
  // A TRUE ZERO, ALL READ.
  const zero = await open(named("holds nothing"), []);
  await expect(zero.locator("#pHold")).toContainText("No Curb tokens held.");
  await expect(zero.locator('#pTiles [data-k="value"] .v')).toHaveText("$0");
  await expect(zero.locator('#pTiles [data-k="held"] .v')).toHaveText("0");
  await expect(zero.locator('[data-k="unread"]')).toHaveCount(0);
  await zero.close();
});

// ------------------------------------------------------------- the watch list
test("a star keeps a token watched across a reload, and the portfolio shows it", async ({ browser }) => {
  test.setTimeout(120_000);
  const p = await openPage(browser, "/token/" + F.a.token + "?" + new URLSearchParams({ rpc: STATE.rpc, lens: APP.lens }).toString());
  const star = p.locator(".tvNameRow .cStar");
  await expect(star).toBeVisible({ timeout: 60_000 });
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await p.reload();
  await expect(p.locator(".tvNameRow .cStar")).toHaveAttribute("aria-pressed", "true", { timeout: 60_000 });
  const kept = await p.evaluate(() => JSON.parse(localStorage.getItem("curb.watch/1")));
  expect(kept.map((e) => e.token)).toEqual([F.a.token]);
  await p.goto("/portfolio?" + new URLSearchParams({ rpc: STATE.rpc, lens: APP.lens }).toString());
  await expect(p.locator("#pWatch tbody tr")).toHaveCount(1, { timeout: 60_000 });
  await expect(p.locator("#pWatch tbody tr")).toHaveAttribute("data-token", F.a.token);
  // UNSTARRED THERE, gone from the list.
  await p.locator("#pWatch .cStar").click();
  await expect(p.locator("#pWatch")).toContainText("Nothing watched yet");
  expect(await p.evaluate(() => JSON.parse(localStorage.getItem("curb.watch/1")))).toEqual([]);
  expect(p.errors).toEqual([]);
  await p.close();
});

test("the requests a page makes are the same whatever is watched, and go nowhere but the site and its endpoint", async ({ browser }) => {
  test.setTimeout(120_000);
  const url = "/portfolio?" + new URLSearchParams({ rpc: STATE.rpc, lens: APP.lens }).toString();
  const origins = new Set();
  const run = async (list) => {
    const p = await browser.newPage();
    const asked = [];
    // NOT THE SITE'S: an antivirus on the machine running these tests injects a
    // script into every page that reports to its own host (as studio.spec.js).
    const machine = (u) => /^https?:\/\/[^/]*\.kaspersky-labs\.com\//.test(u);
    p.on("request", (r) => {
      if (machine(r.url())) return;
      const u = new URL(r.url());
      let calls = [];
      try {
        const b = r.postDataJSON();
        calls = (Array.isArray(b) ? b : [b]).filter(Boolean).map((c) => JSON.stringify([c.method, c.params]));
      } catch { calls = [r.method() + " " + u.pathname]; }
      if (!calls.length) calls = [r.method() + " " + u.pathname];
      for (const c of calls) asked.push({ origin: u.origin, c });
    });
    await p.addInitScript({ content: "localStorage.setItem('curb.watch/1', " + JSON.stringify(JSON.stringify(list)) + ");" });
    await p.goto(url);
    origins.add(new URL(p.url()).origin);
    await expect(p.locator("#portfolioPage")).toHaveAttribute("data-ready", "true", { timeout: 90_000 });
    await expect(p.locator("#pWatch tbody tr")).toHaveCount(list.length);
    await p.waitForTimeout(1500);
    await p.close();
    return asked;
  };
  const one = await run([{ token: F.a.token, sym: "PALPHA", notify: false, move: 10 }]);
  const two = await run([{ token: F.b.token, sym: "PBETA", notify: false, move: 10 }, { token: F.c.token, sym: "PGAMMA", notify: false, move: 10 }]);
  const node = new URL(STATE.rpc).origin;
  expect(origins.size).toBe(1);
  for (const r of [...one, ...two]) expect([...origins, node], r.c).toContain(r.origin);
  const calls = (xs) => xs.filter((x) => x.origin === node).map((x) => x.c).sort();
  expect(calls(two)).toEqual(calls(one));
});

// ------------------------------------------------------------ notifications
const FAKE_NOTES = (permission) => `(function () {
  window.__notes = []; window.__asked = 0;
  function N(title, opts) { window.__notes.push({ title, body: opts && opts.body, tag: opts && opts.tag }); }
  N.permission = ${JSON.stringify(permission)};
  N.requestPermission = async () => { window.__asked++; N.permission = "granted"; return "granted"; };
  window.Notification = N;
})();`;

test("only the tokens chosen are notified of, once each move, and the browser is asked only on the person's press", async ({ browser }) => {
  test.setTimeout(150_000);
  const L = (await lensLaunches(APP.lens)).launches;
  const rawOf = (t) => { const x = L.find((y) => y.token === t); return Number(x.quoteReserve) / Number(x.tokenReserve); };
  const list = [{ token: F.a.token, sym: "PALPHA", notify: true, move: 10 }, { token: F.b.token, sym: "PBETA", notify: false, move: 10 }];
  // THE MARKS: half of each price now, so each is up 100% since.
  const marks = { [F.a.token]: { p: rawOf(F.a.token) / 2, status: 1, pct: 1 }, [F.b.token]: { p: rawOf(F.b.token) / 2, status: 1, pct: 1 } };
  const init = FAKE_NOTES("granted") + "\nif (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1');" +
    "localStorage.setItem('curb.watch/1', " + JSON.stringify(JSON.stringify(list)) + ");" +
    "localStorage.setItem('curb.notify/1', " + JSON.stringify(JSON.stringify(marks)) + "); }";
  const p = await openPage(browser, "/portfolio?" + new URLSearchParams({ rpc: STATE.rpc, lens: APP.lens }).toString(), { init });
  await expect(p.locator("#portfolioPage")).toHaveAttribute("data-ready", "true", { timeout: 90_000 });
  // THE PAGE'S OWN FIRST ROUND MAY HAVE RUN ALREADY: either way, one notification.
  await p.evaluate(() => window.CurbNotify.check());
  await expect.poll(() => p.evaluate(() => window.__notes.length)).toBe(1);
  const notes = await p.evaluate(() => window.__notes);
  expect(notes).toEqual([{ title: "$PALPHA is up 100.0%", body: expect.stringMatching(/^Since /), tag: "curb-" + F.a.token + "-price" }]);
  // SAID ONCE: the price now is the new mark.
  expect(await p.evaluate(() => window.CurbNotify.check())).toBe(0);
  const m = await p.evaluate(() => JSON.parse(localStorage.getItem("curb.notify/1")));
  expect(Object.keys(m)).toEqual([F.a.token]);
  expect(m[F.a.token].p).toBeCloseTo(rawOf(F.a.token), 12);
  expect(await p.evaluate(() => window.__asked)).toBe(0);
  expect(p.errors).toEqual([]);
  await p.close();

  // NOT YET ALLOWED: nothing is asked until the press, and the press asks once.
  const q = await openPage(browser, "/portfolio?" + new URLSearchParams({ rpc: STATE.rpc, lens: APP.lens }).toString(),
    { init: FAKE_NOTES("default") + "\nlocalStorage.setItem('curb.watch/1', " + JSON.stringify(JSON.stringify(list)) + ");" });
  await expect(q.locator("#pAllow")).toBeVisible({ timeout: 60_000 });
  expect(await q.evaluate(() => window.__asked)).toBe(0);
  await q.click("#pAllow");
  await expect.poll(() => q.evaluate(() => window.__asked)).toBe(1);
  await expect(q.locator("#pAllow")).toHaveCount(0);
  await q.close();
});

test("a chosen launch that reaches its graduation target is said so", async ({ browser }) => {
  test.setTimeout(120_000);
  const L = (await lensLaunches(STATE.lens)).launches;
  const waiting = L.find((x) => x.token === String(STATE.token).toLowerCase());
  expect(waiting && waiting.status, "the waiting launch is ready to graduate").toBe(2);
  const list = [{ token: waiting.token, sym: "WAIT", notify: true, move: 10 }];
  const marks = { [waiting.token]: { p: null, status: 1, pct: 50 } };
  const init = FAKE_NOTES("granted") + "\nlocalStorage.setItem('curb.watch/1', " + JSON.stringify(JSON.stringify(list)) + ");" +
    "localStorage.setItem('curb.notify/1', " + JSON.stringify(JSON.stringify(marks)) + ");";
  const p = await openPage(browser, "/portfolio?" + new URLSearchParams({ rpc: STATE.rpc, lens: STATE.lens }).toString(), { init });
  await expect(p.locator("#portfolioPage")).toHaveAttribute("data-ready", "true", { timeout: 90_000 });
  await p.evaluate(() => window.CurbNotify.check());
  await expect.poll(() => p.evaluate(() => window.__notes.map((n) => n.title))).toEqual(["$WAIT reached its graduation target"]);
  expect(await p.evaluate(() => window.CurbNotify.check())).toBe(0);
  await p.close();
});
