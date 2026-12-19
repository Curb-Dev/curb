// "DESCRIBE YOUR LAUNCH" AND "ASK YOUR AI" ON THE CREATE FORM (Sprint 5,
// decision K4; web/describe.js, app.js applyDescribe). Held here:
//   - a sentence fills the name, the symbol, the paired asset, the tax and who
//     earns it, each as typing would, each only as a launch link's rule takes it;
//   - whatever it says, it never fills the dev buy or the creator wallet, and
//     the person is told so;
//   - the prompt for an AI points at the guide and asks for a link, and copies;
//   - on a phone nothing is wider than the screen.
// The rules themselves, case by case: services/sharer/test/site-describe.test.ts.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const STATE = JSON.parse(fs.readFileSync(path.join(__dirname, ".state.json"), "utf8"));
const APP = STATE.app;
const same = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();
const formUrl = () => "/launchpad?" + new URLSearchParams({ rpc: STATE.rpc, lens: APP.lens, factory: APP.factory }).toString();

async function openForm(browser, viewport = { width: 1280, height: 1000 }) {
  const p = await browser.newPage({ viewport });
  p.errors = [];
  p.on("pageerror", (e) => p.errors.push(e.message));
  await p.goto(formUrl());
  await p.waitForFunction(() => !!window.CurbApp && !!window.CurbDescribe, null, { timeout: 15_000 });
  // THE ASSETS ARE THE PICKER'S, read from the registry.
  await expect.poll(() => p.evaluate(() => window.CurbApp.describeAssets().length), { timeout: 30_000 }).toBeGreaterThan(0);
  return p;
}

test("a description fills the name, symbol, asset, tax and who earns it - and never the dev buy or the creator wallet", async ({ browser }) => {
  test.setTimeout(120_000);
  const p = await openForm(browser);
  await expect(p.locator("#describeCard")).toBeVisible();
  const assets = await p.evaluate(() => window.CurbApp.describeAssets());
  const now = await p.inputValue("#quotePick");
  // ANOTHER ASSET THAN THE ONE PICKED, when the registry has one.
  const want = assets.find((a) => !same(a.factory, now)) || assets[0];
  const creator = await p.inputValue("#nCreator");
  await p.fill("#describeText", "NEURON, paired with " + (want.display || want.symbol) + ", 2.5% tax, I keep the tax, a 3 ETH dev buy, send the fees to 0x" + "12".repeat(20));
  await p.click("#describeFill");
  await expect(p.locator("#nName")).toHaveValue("Neuron");
  await expect(p.locator("#nSymbol")).toHaveValue("NEURON");
  await expect(p.locator("#nTax")).toHaveValue("2.5");
  await expect.poll(() => p.inputValue("#quotePick")).toBe(want.factory);
  await expect(p.locator("#earnYouPick")).toBeChecked();
  // NEVER FILLED, WHATEVER IT SAID.
  await expect(p.locator("#nDevBuy")).toHaveValue("");
  await expect(p.locator("#nCreator")).toHaveValue(creator);
  const note = p.locator("#describeNote");
  await expect(note).toContainText("Filled from your words: the paired asset, the name, the symbol, the tax and who earns it.");
  await expect(note).toContainText("A description never fills the creator wallet or the dev buy");
  // THE LAUNCH SUMMARY FOLLOWS, as it does for typing.
  await expect(p.locator("#create-launch")).toContainText("NEURON");

  // A NAME A LINK COULD NOT CARRY IS LEFT AS IT WAS, AND SAID.
  await p.fill("#describeText", "named Evil dot com, ticker EVIL");
  await p.click("#describeFill");
  await expect(p.locator("#nName")).toHaveValue("Neuron");
  await expect(p.locator("#nSymbol")).toHaveValue("EVIL");
  await expect(note).toContainText("Left as it was, as written it breaks the field's rule: the name.");
  // AN ASSET THE FORM DOES NOT OFFER.
  await p.fill("#describeText", "Moon Cat, paired with DOGE");
  await p.click("#describeFill");
  await expect(note).toContainText("DOGE is not an asset this form offers.");
  await expect.poll(() => p.inputValue("#quotePick")).toBe(want.factory);
  // NOTHING TO READ.
  await p.fill("#describeText", "to the moon");
  await p.press("#describeText", "Enter");
  await expect(note).toContainText("Nothing there reads as a name, symbol, asset, tax or who earns it.");
  expect(p.errors).toEqual([]);
  await p.close();
});

test("Ask your AI gives a prompt that points at the guide and asks for a link, and copies it; on a phone nothing is too wide", async ({ browser }) => {
  test.setTimeout(90_000);
  const p = await openForm(browser, { width: 375, height: 800 });
  await p.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await p.locator("#askAi summary").click();
  const prompt = p.locator("#askAiPrompt");
  await expect(prompt).toBeVisible();
  const text = await prompt.inputValue();
  expect(text).toContain("https://curbfun.xyz/agents/curb.md");
  expect(text).toContain("/launchpad?factory=...&name=...&symbol=...&tax=...&earn=you|holders");
  expect(text).toContain("Never ask for my seed phrase, private key or wallet address, and never suggest a dev buy");
  const assets = await p.evaluate(() => window.CurbApp.describeAssets());
  expect(text).toContain("one of: " + assets.map((a) => a.display || a.symbol).join(", "));
  await p.click("#askAiCopy");
  await expect(p.locator("#askAiCopy")).toHaveText("Prompt copied");
  // WINDOWS KEEPS TEXT ON ITS CLIPBOARD WITH CRLF LINE ENDINGS; the prompt is the same.
  expect((await p.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n")).toBe(text);
  await expect(p.locator('#askAi a[href="/agents/curb.md"]')).toBeVisible();
  for (const id of ["#describeCard", "#askAi"]) {
    const box = await p.locator(id).boundingBox();
    expect(box.x + box.width, id + " fits the screen").toBeLessThanOrEqual(375);
  }
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(p.errors).toEqual([]);
  await p.close();
});
