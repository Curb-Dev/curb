// THE MARKETS (markets.html, markets.js): every offered asset, its price and
// past from its own Chainlink feed, and what Curb's registry holds of it.
//
// EVERY FIGURE ON THE PAGE IS HELD AGAINST THE CHAIN, NOT AGAINST THE PAGE: the
// price against the feed's latestRoundData, the change against the two rounds
// it names (and that the first is the round in force a day before the chain's
// clock), the counts against the registry's own LaunchRegistered records, the
// liquidity against each curve's reserve and each pool's state read here, and
// every point of the chart against getRoundData. The volume is held against a
// stats.json served here in the shape the index writes, and against one short
// of a launch, where an asset the file leaves out must say "—", never "$0".
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const STATE = JSON.parse(fs.readFileSync(path.join(__dirname, ".state.json"), "utf8"));
const APP = STATE.app;
// keccak.js is the site's own hasher; outside a page it hangs itself on globalThis.
require("../keccak.js");
const { keccak256 } = globalThis.CurbKeccak;
const D = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "agents", "deployment.json"), "utf8"));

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
const wordsOf = (hex) => { const h = hex.replace(/^0x/, ""); const o = []; for (let i = 0; i + 64 <= h.length; i += 64) o.push(BigInt("0x" + h.slice(i, i + 64))); return o; };

const SEL = {
  registry: "0x7b103999",        // registry()
  launchCount: "0x27cca59f",     // launchCount()
  launchState: "0x3cb24365",     // launchState(address)
  decimals: "0x313ce567",        // decimals()
  latestRoundData: "0xfeaf968c", // latestRoundData()
  getRoundData: "0x9a6fc8f5",    // getRoundData(uint80)
  getSlot0: "0xc815641c",        // getSlot0(bytes32)
  getLiquidity: "0xfa6793d5",    // getLiquidity(bytes32)
};
const TOPIC_REGISTERED = "0x9fd8d418cff1010152155e55a312f5c2bbc5ce471864e9320174e12587793f0a";
const STATE_VIEW = "0xa3c0c9b65bad0b08107aa264b0f3db444b867a71";
const DAY = 86400;

// THE PAGE'S FORMATS, written out again here: a change to how the page rounds
// is a change this test is meant to see.
function usd(x) {
  if (x === null || !isFinite(x)) return "—";
  if (x === 0) return "$0";
  const a = Math.abs(x);
  if (a >= 1e9) return "$" + (x / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return "$" + (x / 1e6).toFixed(2) + "M";
  if (a >= 1e4) return "$" + (x / 1e3).toFixed(1) + "K";
  if (a >= 1) return "$" + x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return "$" + Number(x.toPrecision(3)).toString();
}
function priceText(x) {
  if (x >= 1) return "$" + x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return "$" + Number(x.toPrecision(4)).toString();
}
const pct = (c) => (c >= 0 ? "+" : "−") + Math.abs(c * 100).toFixed(2) + "%";
const toFloat = (big, dec) => { const b = 10n ** BigInt(dec); return Number(big / b) + Number(big % b) / Number(b); };

async function roundOf(feed, id) {
  try {
    const w = wordsOf(await rawCall(feed, SEL.getRoundData + word(id)));
    return { id: w[0], raw: BigInt.asIntN(256, w[1]), t: Number(w[3]) };
  } catch { return null; }
}
async function latestOf(feed) {
  const w = wordsOf(await rawCall(feed, SEL.latestRoundData));
  return { id: w[0], raw: BigInt.asIntN(256, w[1]), t: Number(w[3]) };
}

/// THE REGISTRY, READ HERE: every launch with its record, by its own
/// LaunchRegistered log, and each graduated one's pool.
async function registryNow() {
  const registry = "0x" + (await rawCall(APP.lens, SEL.registry)).slice(26);
  const meta = await rpcRaw("anvil_metadata", []).catch(() => null);
  const from = meta && meta.forkedNetwork ? Number(meta.forkedNetwork.forkBlockNumber) + 1 : 0;
  const logs = await rpcRaw("eth_getLogs", [{ address: registry, topics: [TOPIC_REGISTERED], fromBlock: "0x" + from.toString(16), toBlock: "latest" }]);
  const count = Number(BigInt(await rawCall(registry, SEL.launchCount)));
  expect(logs.length, "the registry's records and its launchCount disagree").toBe(count);
  const rows = [];
  for (const l of logs) {
    const token = "0x" + l.topics[1].slice(26).toLowerCase();
    const h = (await rawCall(APP.lens, SEL.launchState + word(token))).replace(/^0x/, "");
    const w = (i) => BigInt("0x" + h.slice(i * 64, (i + 1) * 64));
    const v = { token, status: Number(w(0)), quote: "0x" + h.slice(2 * 64 + 24, 3 * 64), realQuoteReserve: w(6),
      currency0: "0x" + h.slice(9 * 64 + 24, 10 * 64) };
    if (v.status === 3) {
      const id = keccak256("0x" + h.slice(9 * 64, 14 * 64));
      v.sqrt = wordsOf(await rawCall(STATE_VIEW, SEL.getSlot0 + id.slice(2)))[0];
      v.liquidity = wordsOf(await rawCall(STATE_VIEW, SEL.getLiquidity + id.slice(2)))[0];
    }
    rows.push(v);
  }
  return { count, rows };
}

/// stats.json AS THE INDEX WRITES IT (index-history.ts): an entry per launch,
/// totals only for assets with one - here with a volume of 3 whole units of
/// the asset on its curves and 2 in its pools, so the dollars can be checked.
function statsOf(chainId, reg, head) {
  const launches = {}, totals = {};
  for (const v of reg.rows) {
    const a = D.assets.find((x) => x.token.toLowerCase() === v.quote);
    const decimals = a ? a.decimals : 18;
    launches[v.token] = { quote: v.quote, quoteDecimals: decimals };
    const t = totals[v.quote] || (totals[v.quote] = { decimals, launches: 0, graduated: 0, curveBuys: 0, curveSells: 0,
      curveVolume: "0", poolSwaps: 0, poolVolume: "0" });
    t.launches++;
    t.curveVolume = (3n * 10n ** BigInt(decimals)).toString();
    t.poolVolume = (2n * 10n ** BigInt(decimals)).toString();
  }
  return { schema: "curb.stats/1", chainId, generatedAt: { block: parseInt(head.number, 16), timestamp: parseInt(head.timestamp, 16) },
    launches, totals };
}

async function openPage(browser, url, stats, chainId) {
  const offered = D.assets.filter((a) => !a.hidden);
  const config = require("./serve.js").testConfig() +
    "\nObject.assign(window.CURB_SITE, { rpc: " + JSON.stringify(STATE.rpc) + ", lens: " + JSON.stringify(APP.lens) +
    ", chainId: " + chainId + ", factories: " + JSON.stringify(offered.map((a) => a.factory)) + " });\n";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.route(/\/config\.js(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: config }));
  await p.route("**/sharing/" + chainId + "/stats.json", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(stats) }));
  await p.goto(url + (url.includes("?") ? "&" : "?") + new URLSearchParams({ rpc: STATE.rpc, lens: APP.lens }).toString());
  p.errors = errors;
  return p;
}

test("the markets list every offered asset with its feed's price and change, the registry's launches and liquidity, and the index's volume", async ({ browser }) => {
  test.setTimeout(240_000);
  const chainId = parseInt(await rpcRaw("eth_chainId", []), 16);
  expect(chainId, "deployment.json is for another chain than this fork's").toBe(D.chainId);
  const offered = D.assets.filter((a) => !a.hidden);
  const reg = await registryNow();
  const head = await rpcRaw("eth_getBlockByNumber", ["latest", false]);
  const stats = statsOf(chainId, reg, head);
  const sndk = offered.find((a) => a.symbol === "SNDKc");
  expect(reg.rows.some((v) => v.quote === sndk.token.toLowerCase()), "the fork has an SNDKc launch, so it cannot be the asset with none").toBe(false);

  const p = await openPage(browser, "/markets", stats, chainId);
  const cards = p.locator(".mkCard");
  await expect(cards).toHaveCount(offered.length, { timeout: 30_000 });
  expect(await cards.evaluateAll((els) => els.map((e) => e.dataset.asset))).toEqual(offered.map((a) => a.symbol));
  // EVERY FIGURE READ: no "…" left on any card.
  await expect.poll(() => p.locator(".mkCard dd, .mkCard [data-k=price], .mkCard [data-k=change]").evaluateAll((els) =>
    els.filter((e) => e.textContent.includes("…")).length), { timeout: 150_000 }).toBe(0);
  const now = await p.evaluate(() => window.CurbMarkets.now);
  expect(now, "the page did not read the chain's clock").toBeGreaterThan(0);

  for (const a of offered) {
    const card = p.locator('.mkCard[data-asset="' + a.symbol + '"]');
    const feed = a.usdFeed.address;
    const dec = a.usdFeed.decimals;
    // THE PRICE IS THE FEED'S LATEST ROUND.
    const latest = await latestOf(feed);
    await expect(card.locator("[data-k=price]"), a.symbol + ": the price").toHaveText(priceText(toFloat(latest.raw, dec)));
    // THE CHANGE IS FROM THE ROUND IN FORCE A DAY BEFORE THE CHAIN'S CLOCK TO THE LATEST.
    const ch = card.locator("[data-k=change]");
    const fromId = BigInt(await ch.getAttribute("data-from-round"));
    const toId = BigInt(await ch.getAttribute("data-to-round"));
    expect(toId, a.symbol + ": the change does not end at the latest round").toBe(latest.id);
    const r0 = await roundOf(feed, fromId);
    expect(r0.t, a.symbol + ": the change starts at a round given after the day began").toBeLessThanOrEqual(now - DAY);
    if (fromId !== toId) {
      const next = await roundOf(feed, fromId + 1n);
      expect(next && next.t, a.symbol + ": a later round was already in force a day ago").toBeGreaterThan(now - DAY);
    }
    await expect(ch, a.symbol + ": the change").toHaveText(pct(toFloat(latest.raw, dec) / toFloat(r0.raw, dec) - 1) + " 24h");

    // LAUNCHES: the registry's, per asset; "Be the first" where there are none.
    const mine = reg.rows.filter((v) => v.quote === a.token.toLowerCase());
    await expect(card.locator("dd[data-k=launches]"), a.symbol + ": the launch count").toHaveText(mine.length.toLocaleString("en-US"));
    await expect(card.locator("a.mkGo"), a.symbol + ": the way to launch").toHaveText(mine.length === 0 ? "Be the first →" : "Launch on " + (a.display || a.symbol) + " →");
    await expect(card.locator("a.mkGo")).toHaveAttribute("href", "/launchpad?factory=" + a.factory);

    // LIQUIDITY: each bonding curve's real reserve, plus each pool's side of the asset.
    const Q96 = 1n << 96n;
    let liq = 0n;
    for (const v of mine) {
      if (v.status === 3) liq += v.sqrt === 0n || v.liquidity === 0n ? 0n : v.currency0 === v.quote ? (v.liquidity * Q96) / v.sqrt : (v.liquidity * v.sqrt) / Q96;
      else if (v.status === 1 || v.status === 2) liq += v.realQuoteReserve;
    }
    const price = toFloat(latest.raw, dec);
    await expect(card.locator("dd[data-k=liquidity]"), a.symbol + ": the liquidity").toHaveText(usd(toFloat(liq, a.decimals) * price));
    // VOLUME: 5 whole units where the file names the asset, $0 where the whole file leaves it out.
    await expect(card.locator("dd[data-k=volume]"), a.symbol + ": the volume").toHaveText(mine.length ? usd(5 * price) : "$0");
  }
  await expect(p.locator('.mkCard[data-asset="SNDKc"] a.mkGo')).toHaveText("Be the first →");
  await expect(p.locator("#mkNotes")).toContainText("gives no claim on any share or company");
  // THE KIND PILLS: stocks only, and the address says so.
  await p.click('#mkIndex [data-kind="stock"]');
  expect(await cards.evaluateAll((els) => els.map((e) => e.dataset.asset))).toEqual(offered.filter((a) => a.kind === "stock").map((a) => a.symbol));
  expect(new URL(p.url()).searchParams.get("kind")).toBe("stock");
  expect(p.errors, "the page threw").toEqual([]);
  await p.close();

  // A FILE SHORT OF A LAUNCH DOES NOT KNOW AN ASSET IT LEAVES OUT HAS NONE: its
  // volume is "—", never "$0"; an asset it names keeps its own. The counts are
  // the registry's and do not change.
  const lost = Object.keys(stats.launches)[0];
  const short = JSON.parse(JSON.stringify(stats));
  const lostQuote = short.launches[lost].quote;
  delete short.launches[lost];
  if (--short.totals[lostQuote].launches === 0) delete short.totals[lostQuote];
  const q = await openPage(browser, "/markets", short, chainId);
  await expect.poll(() => q.locator(".mkCard dd").evaluateAll((els) => els.filter((e) => e.textContent.includes("…")).length), { timeout: 150_000 }).toBe(0);
  for (const a of offered) {
    const named = Object.prototype.hasOwnProperty.call(short.totals, a.token.toLowerCase());
    const latest = await latestOf(a.usdFeed.address);
    const card = q.locator('.mkCard[data-asset="' + a.symbol + '"]');
    await expect(card.locator("dd[data-k=volume]"), a.symbol + ": the volume from a short file")
      .toHaveText(named ? usd(5 * toFloat(latest.raw, a.usdFeed.decimals)) : "—");
    const mine = reg.rows.filter((v) => v.quote === a.token.toLowerCase());
    await expect(card.locator("dd[data-k=launches]")).toHaveText(mine.length.toLocaleString("en-US"));
  }
  await q.close();
});

test("one asset's market opens from its own address: every point of its chart is a round of its feed, and a stock says what it is", async ({ browser }) => {
  test.setTimeout(180_000);
  const chainId = parseInt(await rpcRaw("eth_chainId", []), 16);
  const reg = await registryNow();
  const head = await rpcRaw("eth_getBlockByNumber", ["latest", false]);
  const nvda = D.assets.find((a) => a.symbol === "NVDAc");
  const p = await openPage(browser, "/markets/nvdac", statsOf(chainId, reg, head), chainId);
  await expect(p.locator("#mkAssetTitle")).toHaveText("NVDAc", { timeout: 30_000 });
  await expect(p.locator("#mkStockNote")).toContainText("gives no claim on any share or company");
  await expect(p.locator("#siteBar .cbNav a[aria-current=page]")).toHaveText("Markets");

  for (const days of [7, 30]) {
    if (days === 30) await p.click('#mkAsset [data-days="30"]');
    await expect.poll(() => p.evaluate((d) => {
      const c = window.CurbMarkets.chart;
      return c && document.querySelector("#mkChartTitle").textContent.includes(d + " days") ? c.length : 0;
    }, days), { timeout: 120_000 }).toBeGreaterThan(1);
    const now = await p.evaluate(() => window.CurbMarkets.now);
    const pts = await p.evaluate(() => window.CurbMarkets.chart);
    // EVERY POINT, DIGIT FOR DIGIT, IS getRoundData OF ITS ROUND.
    for (const pt of pts) {
      const r = await roundOf(nvda.usdFeed.address, BigInt(pt.id));
      expect(r, "round " + pt.id + " is not the feed's").not.toBeNull();
      expect(r.raw.toString(), "round " + pt.id + ": the answer").toBe(pt.raw);
      expect(r.t, "round " + pt.id + ": the time").toBe(pt.t);
    }
    for (let i = 1; i < pts.length; i++) expect(pts[i].t, "the rounds are out of order").toBeGreaterThanOrEqual(pts[i - 1].t);
    // THE FIRST IS THE ROUND IN FORCE AT THE RANGE'S START, THE LAST THE LATEST.
    const first = BigInt(pts[0].id);
    const next = await roundOf(nvda.usdFeed.address, first + 1n);
    expect(pts[0].t, days + "d: the line starts after its range does").toBeLessThanOrEqual(now - days * DAY);
    expect(next.t, days + "d: a later round was in force at the range's start").toBeGreaterThan(now - days * DAY);
    expect(BigInt(pts[pts.length - 1].id), days + "d: the line does not end at the latest round").toBe((await latestOf(nvda.usdFeed.address)).id);
  }

  // ITS LAUNCHES, EACH TO ITS OWN PAGE.
  const mine = reg.rows.filter((v) => v.quote === nvda.token.toLowerCase());
  await expect(p.locator("#mkAssetLaunches")).toHaveText(String(mine.length), { timeout: 60_000 });
  await expect(p.locator("#mkRows .mkRow")).toHaveCount(Math.min(mine.length, 50));
  const hrefs = await p.locator("#mkRows .mkRow").evaluateAll((els) => els.map((e) => e.getAttribute("href").replace(/\?.*$/, "")));
  expect(new Set(hrefs)).toEqual(new Set(mine.slice(-50).map((v) => "/token/" + v.token)));
  expect(p.errors, "the page threw").toEqual([]);
  await p.close();

  // A TICKER NO ASSET HAS.
  const z = await openPage(browser, "/markets/zzz", statsOf(chainId, reg, head), chainId);
  await expect(z.locator("#mkAssetMsg")).toContainText("No market is called ZZZ.", { timeout: 30_000 });
  await z.close();
});
