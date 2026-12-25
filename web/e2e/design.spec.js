// npm run test:design in web/e2e. No wallet, RPC, server or external requests.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const { fileFor } = require("./serve.js");
const root = path.resolve(__dirname, "..");
const assets = require("../agents/deployment.json").assets.filter((a) => !a.hidden);
const addr = (n) => "0x" + String(n).repeat(40);
const word = (x) => BigInt(x).toString(16).padStart(64, "0");
function abiString(text) {
  const bytes = Buffer.from(text);
  return "0x" + word(32) + word(bytes.length) + bytes.toString("hex").padEnd(Math.ceil(bytes.length / 32) * 64, "0");
}
const site = { rpc: "http://127.0.0.1:8565", chainId: 8453, lens: addr(2), factories: assets.map((a) => a.factory) };
// Two launchPage records on different quote assets, newest first in Explore.
const record = (i) => [1, addr(8), assets[i].token, addr(3), 875000000, 1, 65000000, 100000000, 1000, 0, 0, 0, 0, 0, 1797680200, 0];
const pageData = "0x" + [64, 160, 2, addr(4), addr(5), 2, ...record(0), ...record(1)].map(word).join("");
const meta = { website: "https://example.com/", twitter: "https://x.com/curbprobe", telegram: "https://t.me/curbprobe" };
const uri = abiString("data:application/json;base64," + Buffer.from(JSON.stringify(meta)).toString("base64"));

function reply({ id, method, params }) {
  let result = "0x";
  if (method === "eth_call") {
    const { to, data } = params[0];
    const asset = assets.find((x) => x.token.toLowerCase() === to.toLowerCase());
    result = ({
      "0x7b103999": "0x" + word(addr(7)), // registry
      "0x27cca59f": "0x" + word(2), // launchCount
      "0xb55ab098": pageData,
      "0x95d89b41": abiString(asset ? asset.symbol : to === addr(4) ? "CURB" : "MOONCAT"),
      "0x06fdde03": abiString(to === addr(4) ? "Curb" : "Moon Cat"),
      "0x3c130d90": uri,
      "0x313ce567": "0x" + word(8),
      "0xd48a4846": "0x" + word(0),
    })[data.slice(0, 10)] || "0x";
  } else {
    result = ({ eth_blockNumber: "0x123456", eth_chainId: "0x2105", eth_getLogs: [],
      eth_getBlockByNumber: { number: "0x123456", timestamp: "0x6b267000", hash: "0x" + "1".repeat(64) } })[method] ?? "0x";
  }
  return { jsonrpc: "2.0", id, result };
}

test.beforeEach(async ({ context, baseURL }) => {
  await context.route("**/*", async (route) => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === site.rpc && request.method() === "POST") {
      const m = request.postDataJSON();
      return route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: Array.isArray(m) ? m.map(reply) : reply(m) });
    }
    if (url.origin !== baseURL || request.method() !== "GET") return route.abort();
    if (url.pathname === "/sharing/8453/communities.json") {
      return route.fulfill({ json: { schema: "curb.communities/1", chainId: 8453, launches: { [addr(4)]: { updates: 1 } } } });
    }
    const file = url.pathname === "/region" ? "region.json" : fileFor(url.pathname);
    const full = path.resolve(root, file);
    if (!full.startsWith(root + path.sep) || !fs.statSync(full, { throwIfNoEntry: false })?.isFile()) {
      return route.fulfill({ status: 404, body: "Not found" });
    }
    if (file === "config.js") return route.fulfill({ contentType: "application/javascript", body: "window.CURB_SITE=" + JSON.stringify(site) + ";" });
    return route.fulfill({ path: full });
  });
});

for (const width of [390, 1440]) test("CURB layout " + width, async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width, height: 844 });
  await page.goto("/?hero=0");
  await expect(page.locator(".launch")).toHaveCount(2);
  await expect.soft(page.getByRole("heading", { level: 1 })).toHaveText("Explore", { timeout: 1500 });
  const row = page.locator(".launch").first();
  for (const sel of [".mc", ".pairBadge", ".addr", ".progress", ".pic"]) {
    const el = row.locator(sel);
    await el.scrollIntoViewIfNeeded();
    expect(await el.evaluate((e) => {
      const r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return e.matches(".pic") ? !!hit?.closest("a.open") : hit?.closest("[title]") === e;
    }), sel).toBe(true);
  }
  const star = row.locator(".watchStar");
  await star.focus();
  await page.keyboard.press("Tab");
  await expect(row.locator("a.open")).toBeFocused();
  await expect(row).toHaveCSS("outline-width", "2px");
  await star.press("Enter");
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await page.locator("#watchOnly").click();
  await expect(page.locator(".launch")).toHaveCount(1);
  await star.click();
  await expect(page.locator(".launch")).toHaveCount(0);
  await page.locator("#watchOnly").click();
  await expect(page.locator(".launch")).toHaveCount(2);
  await page.locator("#exploreSearch").click();
  await expect(page.locator("#cbSearch")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#cbSearch")).toBeHidden();
  await page.goto("/");
  await expect(page.locator("#assetStrip")).toBeVisible();
  const pair = page.locator(".assetChip").nth(1);
  await page.locator("#pairToggle").click();
  await expect(page.locator("#pairToggle")).toHaveAttribute("aria-expanded", "true");
  await pair.click();
  await expect(page.locator(".launch")).toHaveCount(1);
  await page.locator("#pairToggle").click();
  await expect(pair).toHaveAttribute("aria-pressed", "true");
  await pair.click();
  await expect(page.locator(".launch")).toHaveCount(2);
  await expect(page.locator("#heroTitle")).toHaveText("Launch a token. Choose its pair.");
  await expect(page.locator(".marketLink")).toHaveAttribute("href", /^\/markets(?:\?|$)/);
  expect(errors).toEqual([]);
});

async function fullyVisible(page, selector, count) {
  const links = page.locator(selector);
  await expect(links).toHaveCount(count);
  const clipped = await links.evaluateAll((els) => els.filter((e) => {
    const r = e.getBoundingClientRect(), box = e.parentElement.getBoundingClientRect();
    return !r.width || !r.height || e.scrollWidth > e.clientWidth + 1 ||
      r.left < Math.max(0, box.left) - 1 || r.right > Math.min(innerWidth, box.right) + 1;
  }).map((e) => e.textContent));
  expect(clipped, selector).toEqual([]);
}

test("the complete mobile nav stays visible after resize and a seventh link", async ({ page }) => {
  for (const name of ["sharing", "communities", "docs"]) {
    await page.goto("/" + name);
    await expect(page.locator(".cbNav [aria-current=page]")).toHaveAttribute("data-k", name);
    await page.evaluate(() => document.fonts.ready);
    for (const width of [390, 1440, 320, 768, 375]) {
      await page.setViewportSize({ width, height: 812 });
      await fullyVisible(page, ".cbNav a", 7);
      await expect.poll(() => page.evaluate(() => parseInt(getComputedStyle(document.documentElement)
        .getPropertyValue("--cb-bar-h")) === document.querySelector("#siteBar").offsetHeight)).toBe(true);
    }
  }
});

test("Explore keeps every filter and the first token on screen", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#heroCard")).toBeVisible();
  await expect(page.locator("#assetStrip")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await fullyVisible(page, ".exTools .chip", 11);
  await expect(page.locator("#heroTerms")).toContainText("No launch fee. Gas applies.");
  await expect(page.locator("#heroTerms")).toContainText("Liquidity locks forever at graduation.");
  const row = page.locator(".launch").filter({ hasText: "$MOONCAT" });
  await expect(row.locator(".socials a")).toHaveCount(3);
  for (const [width, height] of [[320, 640], [360, 740], [375, 812], [390, 844], [430, 932], [768, 1024]]) {
    await page.setViewportSize({ width, height });
    await fullyVisible(page, ".exTools .chip", 11);
    await expect(page.locator("#heroTerms")).toBeVisible();
    await expect(page.locator("#heroLede")).toBeHidden();
    await expect(page.locator(".heroArt")).toBeHidden();
    expect(await row.locator(".sym").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect.poll(() => page.evaluate(() => document.querySelector("#moreWrap").nextElementSibling?.id)).toBe("highlights");
    const first = await page.locator(".launch .sym").first().boundingBox();
    console.log(width, "first symbol ends at", Math.ceil(first.y + first.height));
    expect(first.y + first.height, String(width)).toBeLessThanOrEqual(height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(() => page.evaluate(() => document.querySelector("#hero").nextElementSibling.id)).toBe("highlights");
  await expect(page.locator(".heroArt")).toBeVisible();
  await expect(page.locator("#heroLede")).toBeVisible();
});

test("token controls stay legible on hover, including inactive tabs", async ({ page }) => {
  await page.goto("/token/" + addr(4));
  const buttons = page.locator(".tvPcts button, .tvRanges button, .tvTabs button, #tvLinks button");
  await expect(page.locator("#tvLinks button").first()).toBeVisible();
  expect(await buttons.count()).toBeGreaterThanOrEqual(11);
  const ratios = [];
  for (const b of await buttons.all()) {
    await b.hover();
    const contrast = await b.evaluate((e) => {
      // Composite translucent fills over the underlying panels.
      const rgb = (value) => value.match(/[\d.]+/g).map(Number);
      const lum = (c) => c.slice(0, 3).reduce((sum, n, i) => {
        const v = n / 255;
        return sum + [0.2126, 0.7152, 0.0722][i] * (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
      }, 0);
      let bg = [0, 0, 0], remaining = 1;
      for (let el = e; el && remaining > 0; el = el.parentElement) {
        const c = rgb(getComputedStyle(el).backgroundColor), a = c[3] ?? 1;
        bg = bg.map((n, i) => n + remaining * a * c[i]);
        remaining *= 1 - a;
      }
      const fg = lum(rgb(getComputedStyle(e).color)), back = lum(bg);
      return (Math.max(fg, back) + .05) / (Math.min(fg, back) + .05);
    });
    ratios.push(contrast);
    expect.soft(contrast, await b.textContent()).toBeGreaterThanOrEqual(4.5);
  }
  console.log("Lowest token hover contrast", Math.min(...ratios).toFixed(2));
});

test("selling, waiting and graduation are distinct on both screens", async ({ page }) => {
  const states = ["selling", "waiting", "graduated"];
  await page.goto("/token/" + addr(4));
  const colors = await page.locator("#tvStatus").evaluate((el, list) => list.map((s) => {
    el.className = "tvStatus " + s;
    return getComputedStyle(el).color;
  }), states);
  await page.goto("/launch.html");
  const dots = await page.locator("#dot").evaluate((el, list) => list.map((s) => {
    el.className = "dot " + s;
    return getComputedStyle(el).backgroundColor;
  }), states);
  for (const palette of [colors, dots]) {
    expect(palette[0]).toBe("rgb(197, 172, 255)");
    expect(palette[1]).toMatch(/^rgb\(255, \d+, (0|32)\)$/);
    expect(palette[2]).toBe("rgb(74, 215, 160)");
  }
  // topbar.js wraps #msg in a toast. Check that path and the inline fallback.
  const msg = page.locator("#cbToast #msg");
  for (const inline of [false, true]) {
    if (inline) await msg.evaluate((el) => document.querySelector("main").append(el));
    const notice = page.locator("main #msg");
    for (const status of ["wait", "ok"]) {
      await notice.evaluate((el, s) => {
        el.hidden = false;
        el.className = s;
        el.textContent = s === "ok" ? "Done" : "Waiting";
      }, status);
      await expect(notice).toBeVisible();
      await expect(notice).toHaveCSS("border-top-color", status === "wait"
        ? "rgba(255, 174, 41, 0.42)" : inline ? "rgb(74, 215, 160)" : "rgba(61, 220, 151, 0.5)");
    }
  }
});

test("market CTA and docs underlines use the brand edge", async ({ page }) => {
  await page.goto("/markets/eth");
  await expect(page.locator("#mkCta")).toHaveCSS("border-top-color", "rgba(255, 174, 41, 0.42)");
  await page.goto("/docs");
  await expect(page.locator(".prose a").first()).toHaveCSS("text-decoration-color", "rgba(255, 174, 41, 0.42)");
});

/// THE DOCS' DOLLARS ARE TODAY'S. docs.md gives the ETH pair's start and its
/// graduation in ETH; the page works the dollars out from ETH / USD on each
/// visit, through the site's own endpoint alone, and without a price it prints
/// no dollar line rather than an old one.
test("the docs give the ETH pair's start and graduation in dollars at the current price", async ({ page }) => {
  const feed = assets.find((a) => a.symbol === "WETH").usdFeed;
  const at = Date.UTC(2026, 11, 26, 9, 5) / 1000;
  let price = 1600, name = feed.description, refused = 0;
  const elsewhere = [];
  page.on("request", (r) => { if (r.method() === "POST" && !r.url().startsWith(site.rpc)) elsewhere.push(r.url()); });
  await page.route(site.rpc + "/**", (route) => {
    const m = route.request().postDataJSON(), call = m.method === "eth_call" ? m.params[0] : {};
    if (String(call.to).toLowerCase() !== feed.address.toLowerCase()) return route.fallback();
    const headers = { "access-control-allow-origin": "*" };
    if (refused > 0) { refused--; return route.fulfill({ headers, json: { jsonrpc: "2.0", id: m.id, error: { code: -32005, message: "limit" } } }); }
    const result = { "0x7284e416": abiString(name), "0x313ce567": "0x" + word(8),
      "0xfeaf968c": "0x" + [1, price * 1e8, at, at, 1].map(word).join("") }[call.data.slice(0, 10)];
    return route.fulfill({ headers, json: { jsonrpc: "2.0", id: m.id, result } });
  });
  const para = page.locator("#how-a-launch-works + p"), line = page.locator("#docLive");

  // THE AMOUNTS IN ETH: the graduation is what the curve's own arithmetic gives
  // from the start and the pair's threshold.
  await page.goto("/docs");
  await expect(para).toContainText("starts at a market cap of about 1.65 ETH");
  const threshold = Number(assets.find((a) => a.symbol === "WETH").graduationThresholdUnits);
  await expect(para).toContainText("a market cap of about " + ((1.65 + threshold) ** 2 / 1.65).toFixed(1) + " ETH");
  await expect(para).not.toContainText("$");

  await expect(line).toHaveText("In dollars now, on the ETH pair: starts at about $2,640 and graduates at about $36,300, " +
    "with ETH at $1,600 (Chainlink, 26 December at 09:05 UTC).");
  expect(await line.evaluate((e) => e.previousElementSibling.textContent)).toBe(await para.textContent());

  // ANOTHER PRICE, OTHER DOLLARS - after a first round of reads the endpoint refused.
  price = 3000;
  refused = 3;
  await page.goto("/docs");
  await expect(line).toContainText("starts at about $4,950 and graduates at about $68,100, with ETH at $3,000", { timeout: 10_000 });
  expect(refused).toBe(0);

  // A LINK'S OWN ENDPOINT IS NEVER ASKED FOR THE PRICE.
  await page.goto("/docs?" + new URLSearchParams({ rpc: "http://127.0.0.1:9/", lens: addr(2) }));
  await expect(line).toContainText("with ETH at $3,000");
  expect(elsewhere).toEqual([]);

  // A FEED THAT IS NOT ETH / USD: no dollars, and the page as it was.
  name = "BTC / USD";
  const asked = page.waitForResponse((r) => r.url().startsWith(site.rpc) && (r.request().postData() || "").includes("0xfeaf968c"));
  await page.goto("/docs");
  await asked;
  await page.waitForTimeout(300);
  await expect(para).toContainText("1.65 ETH");
  await expect(line).toHaveCount(0);
});

test("terms stay readable at desktop and phone widths", async ({ page }) => {
  await page.goto("/terms");
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 812 });
    const main = await page.locator("main").boundingBox();
    expect(main.width).toBeLessThanOrEqual(Math.min(width, 648));
    await expect(page.locator("p.note").first()).toHaveCSS("font-size", "16px");
    await expect(page.locator(".lede")).toHaveCSS("font-size", "16px");
  }
});

test("daily charts and token price lines use the amber theme", async ({ page }) => {
  await page.goto("/creator");
  const bar = await page.evaluate(() => {
    const box = document.createElement("div");
    document.querySelector("main").append(box);
    window.CurbCharts.daily(box, [{ day: 20300, value: 4 }]);
    return getComputedStyle(box.querySelector("svg rect")).fill;
  });
  expect(bar).toBe("rgb(255, 174, 41)");
  // Exercise the actual chart renderer with a two-point history. Replace only
  // its startup in this isolated response, never the file on disk.
  await page.route("**/token.js*", (route) => {
    const source = fs.readFileSync(path.join(root, "token.js"), "utf8");
    const start = source.lastIndexOf('if (document.readyState === "loading")');
    if (start < 0) throw Error("token.js startup changed");
    return route.fulfill({ contentType: "application/javascript", body: source.slice(0, start) + `
      T.token = location.pathname.split("/").pop();
      Object.defineProperty(App, "state", { value: {
        viewFor: { token: T.token }, view: { totalSupply: 1000000000000000000000n }
      } });
      T.hist = { trades: [{ block: 1, price: 1 }, { block: 2, price: 2 }], times: new Map([[1,1],[2,2]]) };
      T.usd.perQuote = 1;
      drawChart();
    })();` });
  });
  await page.goto("/token/" + addr(4));
  for (const [sel, attr] of [["path[stroke]", "stroke"], ["circle", "fill"], ["stop", "stop-color"]]) {
    await expect(page.locator("#tvChart svg " + sel).first()).toHaveCSS(attr, "rgb(255, 174, 41)");
  }
});
