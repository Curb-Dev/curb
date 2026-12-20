// CURB'S EMBEDS IN ANOTHER SITE'S PAGE (Sprint 5: /embed/card, /embed/launch-button),
// served with the hosts' own headers (serve.js CURB_E2E_HEADERS=1, which
// sends vercel.json's "/embed/(.*)" headers on /embed/ and the site's on the
// rest) and framed by a page of another origin. Held here:
//   - another site can frame the embeds, and still cannot frame the site;
//   - the card shows the launch as the chain has it, read from the site's own
//     endpoint - a query naming another is not read - and is one link to the
//     launch's page, in a new tab;
//   - the button's link carries only what a launch link may, and opens the
//     create form in a new tab;
//   - the embeds load no wallet code (the files: services/sharer/test/site-sdk.test.ts).
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const STATE = JSON.parse(fs.readFileSync(path.join(__dirname, ".state.json"), "utf8"));
require("../keccak.js");
const { keccak256 } = globalThis.CurbKeccak;
const sel = (sig) => keccak256("0x" + Buffer.from(sig).toString("hex")).slice(0, 10);
const word = (v) => BigInt(v).toString(16).padStart(64, "0");
const addrOf = (raw) => "0x" + String(raw).replace(/^0x/, "").slice(24, 64).toLowerCase();

let rpcId = 0;
async function rpcRaw(method, params) {
  const res = await fetch(STATE.rpc, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
  const body = await res.json();
  if (body.error) throw new Error(body.error.message);
  return body.result;
}
const rawCall = (to, data) => rpcRaw("eth_call", [{ to, data }, "latest"]);
const textOf = (hex) => { const h = hex.replace(/^0x/, ""); const n = Number(BigInt("0x" + h.slice(64, 128))); return Buffer.from(h.slice(128, 128 + n * 2), "hex").toString("utf8"); };

// A SERVER OF THIS FILE'S OWN, with the hosts' headers (as prod.spec.js does).
let server = null, base = "";
const TOKEN = String(STATE.token).toLowerCase();
let config = "", symbol = "", view = null;
test.beforeAll(async () => {
  const { spawn } = require("node:child_process");
  server = spawn(process.execPath, [path.join(__dirname, "serve.js")], {
    env: { ...process.env, CURB_E2E_PORT: "0", CURB_E2E_HEADERS: "1" }, stdio: ["ignore", "pipe", "inherit"],
  });
  base = await new Promise((resolve, reject) => {
    let out = "";
    const timer = setTimeout(() => reject(new Error("the headers server never said its port")), 10_000);
    server.stdout.on("data", (d) => {
      out += d;
      const m = /on (\d+) with the site's headers/.exec(out);
      if (m) { clearTimeout(timer); resolve("http://127.0.0.1:" + m[1]); }
    });
    server.on("exit", (code) => reject(new Error("the headers server stopped: " + code)));
  });
  // THE SITE'S CONFIG, naming the run's waiting stack: its lens and registry.
  const registry = addrOf(await rawCall(STATE.lens, sel("registry()")));
  const id = parseInt(await rpcRaw("eth_chainId", []), 16);
  config = require("./serve.js").testConfig() + "\nObject.assign(window.CURB_SITE, { rpc: " + JSON.stringify(STATE.rpc) +
    ", lens: " + JSON.stringify(STATE.lens) + ", registry: " + JSON.stringify(registry) + ", chainId: " + id + " });\n";
  symbol = textOf(await rawCall(TOKEN, sel("symbol()")));
  const h = (await rawCall(STATE.lens, sel("launchState(address)") + word(TOKEN))).replace(/^0x/, "");
  const at = (i) => BigInt("0x" + h.slice(i * 64, i * 64 + 64));
  view = { status: Number(at(0)), real: at(6), threshold: at(7), quote: addrOf("0x" + h.slice(128, 192)), qr: at(4), tr: at(5), supply: at(8) };
});
test.afterAll(() => { if (server) server.kill(); });

/// A PAGE OF ANOTHER ORIGIN (the run's own server, on its own port), with
/// `frames` put in it: [{ id, src }].
async function host(browser, frames) {
  const p = await browser.newPage({ viewport: { width: 900, height: 700 } });
  p.errors = [];
  p.on("pageerror", (e) => p.errors.push(e.message));
  p.requests = [];
  p.on("request", (r) => p.requests.push(r.url()));
  await p.route(/\/config\.js(\?.*)?$/, (r) => r.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: config }));
  await p.goto("/terms");
  expect(new URL(p.url()).origin, "the host page is another origin").not.toBe(base);
  await p.evaluate((list) => {
    document.body.replaceChildren();
    for (const f of list) {
      const el = document.createElement("iframe");
      el.id = f.id; el.src = f.src; el.width = f.w || 360; el.height = f.h || 200;
      document.body.appendChild(el);
    }
  }, frames);
  return p;
}

test("another site can frame the card and the button, and still cannot frame the site", async ({ browser, request }) => {
  test.setTimeout(90_000);
  // THE HEADERS, as the host sends them.
  const card = await request.get(base + "/embed/card?token=" + TOKEN);
  expect(card.status()).toBe(200);
  expect(card.headers()["content-security-policy"]).toContain("frame-ancestors *");
  expect(card.headers()["content-security-policy"]).toContain("form-action 'none'");
  expect(card.headers()["x-frame-options"]).toBeUndefined();
  const site = await request.get(base + "/launches");
  expect(site.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(site.headers()["x-frame-options"]).toBe("DENY");

  const p = await host(browser, [
    { id: "card", src: base + "/embed/card?token=" + TOKEN },
    { id: "button", src: base + "/embed/launch-button", w: 280, h: 60 },
    { id: "site", src: base + "/launches" },
  ]);
  const cardFrame = p.frameLocator("#card");
  await expect(cardFrame.locator("#ebCard")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(p.frameLocator("#button").locator("#ebLaunch")).toHaveAttribute("data-ready", "true");
  // THE SITE ITSELF IS REFUSED THE FRAME: no page of it loads there.
  await p.waitForTimeout(1500);
  expect(p.frames().some((f) => f.url().startsWith(base + "/launches")), "the launches page loaded in another site's frame").toBe(false);
  // THE CARD'S OWN FILES, AND NO OTHER SCRIPT.
  const scripts = p.requests.filter((u) => u.startsWith(base) && /\.js(\?|$)/.test(u)).map((u) => new URL(u).pathname);
  expect([...new Set(scripts)].sort()).toEqual(["/config.js", "/curb-sdk.js", "/embed/card.js", "/embed/launch-button.js"]);
  expect(p.errors).toEqual([]);
  await p.close();
});

test("the card shows the launch as the chain has it, from the site's own endpoint, as one link to its page", async ({ browser }) => {
  test.setTimeout(90_000);
  const p = await host(browser, [{ id: "card", src: base + "/embed/card?token=" + TOKEN + "&rpc=https://evil.example/rpc&lens=0x" + "ee".repeat(20) + "&theme=light" }]);
  const f = p.frameLocator("#card");
  const card = f.locator("#ebCard");
  await expect(card).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(f.locator("#ebSymbol")).toHaveText("$" + symbol);
  const quoteSym = textOf(await rawCall(view.quote, sel("symbol()")));
  const shown = quoteSym === "WETH" ? "ETH" : quoteSym;
  // WHERE IT TRADES, BY ITS STATUS: a waiting launch is still on its curve
  // (Codex, final review 08) - only a graduated one trades on Uniswap.
  const pct = { 1: (Number((view.real * 10000n) / view.threshold) / 100).toFixed(1) + "% to graduation", 2: "Target reached · moves to Uniswap next", 3: "Trading on Uniswap" }[view.status];
  await expect(f.locator("#ebLine")).toHaveText(pct + " · paired with " + shown);
  await expect(f.locator("#ebStatus")).toHaveText({ 1: "Bonding curve", 2: "Graduating", 3: "Graduated" }[view.status]);
  await expect(card).toHaveAttribute("href", base + "/token/" + TOKEN);
  await expect(card).toHaveAttribute("target", "_blank");
  // ITS PRICE AND MARKET CAP ON THE CURVE, by hand from the lens's reserves:
  // quoteReserve / tokenReserve, and that times the supply, in whole units.
  const qd = Number(BigInt(await rawCall(view.quote, sel("decimals()")))), td = Number(BigInt(await rawCall(TOKEN, sel("decimals()"))));
  const price = (Number(view.qr) / 10 ** qd) / (Number(view.tr) / 10 ** td);
  const cap = Number((view.qr * view.supply) / view.tr) / 10 ** qd;
  await expect(card).toHaveAttribute("data-source", "curve");
  expect(Math.abs(Number(await card.getAttribute("data-price")) / price - 1), "the card's price").toBeLessThan(1e-12);
  expect(Math.abs(Number(await card.getAttribute("data-cap")) / cap - 1), "the card's market cap").toBeLessThan(1e-12);
  await expect(f.locator("#ebPrice")).toHaveText(new RegExp("^[0-9.]+[KMB]? " + shown + "$"));
  await expect(f.locator("#ebCap")).toHaveText(new RegExp("^[0-9.]+[KMB]? " + shown + "$"));
  await expect(card).toContainText("Trade on Curb");
  // WHERE A REQUEST WENT, not what it says: the card's own address carries the
  // query's endpoint as text.
  expect(p.requests.some((u) => /^https?:$/.test(new URL(u).protocol) && new URL(u).hostname === "evil.example"), "the card read an endpoint the query named").toBe(false);
  const frame = p.frames().find((x) => x.url().includes("/embed/card"));
  expect(await frame.evaluate(() => document.documentElement.dataset.theme)).toBe("light");
  expect(await frame.evaluate(() => typeof window.ethereum === "undefined" && !window.CurbBar && !window.CurbApp)).toBe(true);
  // ONE CLICK OPENS THE LAUNCH'S PAGE IN A NEW TAB.
  const [tab] = await Promise.all([p.context().waitForEvent("page"), card.click()]);
  await tab.waitForLoadState("domcontentloaded");
  expect(tab.url()).toBe(base + "/token/" + TOKEN);
  await tab.close();
  // NO SUCH LAUNCH, NO TOKEN: said, with no figures.
  await p.evaluate((b) => {
    document.getElementById("card").src = b + "/embed/card?token=0x" + "ab".repeat(20);
  }, base);
  await expect(f.locator("#ebCard")).toHaveAttribute("data-ready", "bad", { timeout: 30_000 });
  await expect(f.locator("#ebSymbol")).toHaveText("Not a Curb launch");
  expect(p.errors).toEqual([]);
  await p.close();
});

// GRADUATED, THE CARD PRICES THE LAUNCH AT ITS POOL: the waiting launch is
// graduated in a snapshot, undone after, and the card's figures are held to
// the pool's own sqrtPriceX96 (StateView getSlot0 of the key the lens names).
// That a graduated launch is never priced at its curve is the SDK's unit test
// (site-sdk.test.ts), where the two prices differ.
test("graduated, the card's price and market cap are its Uniswap v4 pool's, never the curve's last", async ({ browser }) => {
  test.setTimeout(120_000);
  test.skip(view.status !== 2, "the run's launch is not waiting to graduate");
  const DEPLOYER = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";   // anvil's first account, unlocked on the fork
  const snap = await rpcRaw("evm_snapshot", []);
  try {
    const hash = await rpcRaw("eth_sendTransaction", [{ from: DEPLOYER, to: STATE.other.graduator,
      data: sel("graduate(address)") + word(TOKEN), gas: "0x" + (12_000_000).toString(16) }]);
    let rc = null;
    for (let i = 0; i < 40 && !rc; i++) { rc = await rpcRaw("eth_getTransactionReceipt", [hash]); if (!rc) await new Promise((r) => setTimeout(r, 250)); }
    expect(rc && rc.status, "the graduation").toBe("0x1");
    const h = (await rawCall(STATE.lens, sel("launchState(address)") + word(TOKEN))).replace(/^0x/, "");
    const w = (i) => h.slice(i * 64, i * 64 + 64);
    expect(Number(BigInt("0x" + w(0))), "graduated").toBe(3);
    const key = w(9) + w(10) + w(11) + w(12) + w(13);
    const id = keccak256("0x" + key);
    const sqrt = BigInt((await rawCall("0xa3c0c9b65bad0b08107aa264b0f3db444b867a71", sel("getSlot0(bytes32)") + id.slice(2))).slice(0, 66));
    expect(sqrt > 0n, "the pool has a price").toBe(true);
    const c0 = addrOf("0x" + w(9)), c1 = addrOf("0x" + w(10));
    const tokenIs0 = c0 === TOKEN;
    const other = tokenIs0 ? c1 : c0;
    const qd = /^0x0{40}$/.test(other) ? 18 : Number(BigInt(await rawCall(other, sel("decimals()"))));
    const r = (Number(sqrt) / 2 ** 96) ** 2;
    const price = (tokenIs0 ? r : 1 / r) * 10 ** (18 - qd);
    const p = await host(browser, [{ id: "card", src: base + "/embed/card?token=" + TOKEN }]);
    const card = p.frameLocator("#card").locator("#ebCard");
    await expect(card).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
    await expect(card).toHaveAttribute("data-source", "pool");
    await expect(p.frameLocator("#card").locator("#ebStatus")).toHaveText("Graduated");
    const shownPrice = Number(await card.getAttribute("data-price"));
    expect(Math.abs(shownPrice / price - 1), "the pool's price").toBeLessThan(1e-9);
    // THE SUPPLY AS IT IS NOW: graduation changes it, so the one read before is not it.
    const supply = BigInt(await rawCall(TOKEN, sel("totalSupply()")));
    expect(supply !== view.supply, "graduation changed the supply (else this test proves less)").toBe(true);
    expect(Math.abs(Number(await card.getAttribute("data-cap")) / (price * Number(supply) / 1e18) - 1), "the pool's market cap").toBeLessThan(1e-9);
    expect(p.errors).toEqual([]);
    await p.close();
  } finally {
    await rpcRaw("evm_revert", [snap]);
  }
});

test("the button's link carries only what a launch link may, and opens the create form in a new tab", async ({ browser }) => {
  test.setTimeout(60_000);
  const factory = "0x" + "ab".repeat(20);
  const q = new URLSearchParams({ factory, name: "Moon Cat", symbol: "MCAT", tax: "2", earn: "holders",
    creator: "0x" + "12".repeat(20), devBuy: "5", recipient: "0x" + "34".repeat(20), rpc: "https://evil.example" });
  const p = await host(browser, [{ id: "button", src: base + "/embed/launch-button?" + q.toString() + "&name=Two", w: 280, h: 60 }]);
  const a = p.frameLocator("#button").locator("#ebLaunch");
  await expect(a).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
  // "name" WAS GIVEN TWICE: left out, as a link's rule has it.
  await expect(a).toHaveAttribute("href", base + "/launchpad?factory=" + factory + "&symbol=MCAT&tax=2&earn=holders");
  await expect(a.locator("b")).toHaveText("Launch your community token");
  await expect(a.locator("small")).toHaveText("Powered by Curb");
  // THE DOCS' SIZE HOLDS IT: nothing cut off in a 280 x 60 frame.
  expect(await p.frameLocator("#button").locator("body").evaluate(() => {
    const t = document.querySelector(".ebButtonText"), btn = document.getElementById("ebLaunch");
    return [...t.children].every((c) => c.scrollWidth <= c.clientWidth) && btn.getBoundingClientRect().right <= innerWidth && btn.getBoundingClientRect().bottom <= innerHeight;
  })).toBe(true);
  const box = await p.locator("#button").boundingBox();
  const inner = await a.boundingBox();
  expect(inner.x + inner.width, "the button fits its frame").toBeLessThanOrEqual(box.x + box.width + 0.5);
  const [tab] = await Promise.all([p.context().waitForEvent("page"), a.click()]);
  await tab.waitForLoadState("domcontentloaded");
  expect(tab.url()).toBe(base + "/launchpad?factory=" + factory + "&symbol=MCAT&tax=2&earn=holders");
  await tab.close();
  expect(p.errors).toEqual([]);
  await p.close();
});

// THE SDK'S EXAMPLE PAGE (/sdk) RUNS IT: the newest launches, newest first, as
// the lens lists them, through the site's own endpoint - and fits a phone.
test("the SDK's example page lists the newest launches through the SDK, as the lens has them", async ({ browser }) => {
  test.setTimeout(90_000);
  const registry = addrOf(await rawCall(STATE.lens, sel("registry()")));
  const total = Number(BigInt(await rawCall(registry, sel("launchCount()"))));
  const p = await browser.newPage({ viewport: { width: 375, height: 800 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const asked = new Set();
  // NOT THE SITE'S: an antivirus on the machine running these tests injects a
  // script into every page that reports to its own host (as studio.spec.js).
  const machine = (u) => /^https?:\/\/[^/]*\.kaspersky-labs\.com\//.test(u);
  p.on("request", (r) => { const u = r.url(); if (!machine(u) && !u.startsWith("data:")) asked.add(new URL(u).origin); });
  await p.route(/\/config\.js(\?.*)?$/, (r) => r.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: config }));
  await p.goto(base + "/sdk");
  await expect(p.locator("#sdkPage")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
  const rows = p.locator("#sdkList li");
  await expect(rows).toHaveCount(Math.min(10, total));
  // THE NEWEST FIRST: the last launch the lens's page names is the first row.
  const page = (await rawCall(STATE.lens, sel("launchPage(uint256,uint256)") + word(total - 1) + word(1))).replace(/^0x/, "");
  const at = Number(BigInt("0x" + page.slice(0, 64))) / 32;
  const newest = addrOf("0x" + page.slice((at + 1) * 64, (at + 2) * 64));
  await expect(rows.first()).toHaveAttribute("data-token", newest);
  await expect(rows.first().locator("a")).toHaveAttribute("href", base + "/token/" + newest);
  await expect(p.locator("#sdkMsg")).toHaveText(total + " launches in all; the newest " + Math.min(10, total) + ", read just now:");
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "wider than a phone").toBe(true);
  expect([...asked].sort()).toEqual([base, new URL(STATE.rpc).origin].sort());
  expect(errors).toEqual([]);
  await p.close();
});
