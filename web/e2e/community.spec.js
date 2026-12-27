// A LAUNCH'S COMMUNITY (Sprint 4): the section bar and the Community, Updates
// and Proposals sections of its page (token.js, community.js), and the
// Communities page (communities.js).
//
// THE POSTS ARE REAL ATTESTATIONS on the fork's own EAS (Base's predeploy):
// the creator posts from the page through the wallet; a stranger, the
// holders and a wallet that holds nothing attest straight to EAS. Every
// figure is held against the chain:
//   who may post        the creator's posts shown, a stranger's never
//   a poll's count      each voter's last vote, weighed by balanceOf at the
//                       block before the poll - read here at that block
//   Links back          only for a link the chain bears out, whatever the index says;
//                       a check that could not read the other side says so, with when
//   what is not read    a vote not read makes a partial count, said as one
//   a poll's end        checked against the chain's time before a vote is sent; a
//                       vote is said counted only once the count read again has it
//   the sections        an empty one hidden; each its own address
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const STATE = JSON.parse(fs.readFileSync(path.join(__dirname, ".state.json"), "utf8"));
const APP = STATE.app;
require("../keccak.js");
require("../abi.js");
require("../community-rules.js");
const { keccak256 } = globalThis.CurbKeccak;
const { encode, T } = globalThis.CurbAbi;
const R = globalThis.CurbCommunityRules;
const ID = R.ids(keccak256);
const STUB = fs.readFileSync(path.join(__dirname, "..", "wallet-stub.js"), "utf8");
const WETH = "0x4200000000000000000000000000000000000006";
const ZERO = "0x0000000000000000000000000000000000000000";
const E18 = 10n ** 18n;

let rpcId = 0;
async function rpcRaw(method, params) {
  const res = await fetch(STATE.rpc, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
  const body = await res.json();
  if (body.error) throw Object.assign(new Error(body.error.message), { code: body.error.code });
  return body.result;
}
const rawCall = (to, data, block = "latest") => rpcRaw("eth_call", [{ to, data }, block]);
const word = (v) => BigInt(v).toString(16).padStart(64, "0");
const addrWord = (a) => String(a).replace(/^0x/, "").toLowerCase().padStart(64, "0");
const wordsOf = (hex) => { const h = String(hex).replace(/^0x/, ""); const o = []; for (let i = 0; i + 64 <= h.length; i += 64) o.push(BigInt("0x" + h.slice(i, i + 64))); return o; };
const addrOf = (raw) => "0x" + String(raw).replace(/^0x/, "").slice(24, 64).toLowerCase();
const sel = (sig) => keccak256("0x" + Buffer.from(sig).toString("hex")).slice(0, 10);
const num = async (to, sig, args = "", block) => wordsOf(await rawCall(to, sel(sig) + args, block))[0];
const named = (s) => "0x" + keccak256("0x" + Buffer.from("curb community.spec " + s).toString("hex")).slice(-40);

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
      out.push({ token: ad(tokensAt + 1 + i), status: Number(at(b)), curve: ad(b + 1), beneficiary: ad(b + 3) });
    }
  }
  return out;
}
async function launchFrom(from, factory, name, symbol) {
  const policy = wordsOf(await rawCall(factory, sel("currentPlatformPolicy()")));
  const tax = await num(factory, "minTotalTaxBps()");
  const salt = keccak256("0x" + Buffer.from(name + symbol + from).toString("hex"));
  const data = sel("launch((string,string,string,bytes32,address,uint16,uint256,address,uint16,address,address))") + encode(
    [T.tuple([T.string, T.string, T.string, T.bytesN(32), T.address, T.uint(16), T.uint(256), T.address, T.uint(16), T.address, T.address])],
    [[name, symbol, "", salt, from, tax, 0n, ZERO, policy[0], addrOf("0x" + word(policy[1])), ZERO]]).slice(2);
  await sendOk(from, factory, data);
  const got = [];
  for (const x of await lensLaunches(APP.lens)) {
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

/// AN ATTESTATION STRAIGHT TO EAS, as any wallet can make one.
async function attest(from, kind, token, values, ref) {
  const data = { update: [T.string], profile: [T.string, T.string, T.string], proposal: [T.string, T.array(T.string), T.uint(64)], vote: [T.uint(8)] }[kind];
  const call = sel("attest((bytes32,(address,uint64,bool,bytes32,bytes,uint256)))") + encode(
    [T.tuple([T.bytesN(32), T.tuple([T.address, T.uint(64), T.bool, T.bytesN(32), T.bytes, T.uint(256)])])],
    [[ID[kind], [token, 0, false, ref || R.ZERO32, encode(data, values), 0]]]).slice(2);
  const r = await sendOk(from, R.EAS, call);
  const l = r.logs.find((x) => x.address.toLowerCase() === R.EAS.toLowerCase() && x.topics[0] === ID.attested);
  return { uid: l.data.toLowerCase(), block: parseInt(l.blockNumber, 16), tx: r.transactionHash.toLowerCase(), index: parseInt(l.logIndex, 16) };
}
/// EVERY POST MADE OUT TO `token`, as the chain logs it.
async function postsOf(token) {
  const logs = await rpcRaw("eth_getLogs", [{ address: R.EAS, topics: [ID.attested, "0x" + addrWord(token)], fromBlock: "0x" + F.from.toString(16), toBlock: "latest" }]);
  return logs.map((l) => ({ kind: ID.kindOf[l.topics[3]], attester: addrOf(l.topics[2]), uid: l.data.toLowerCase(), block: parseInt(l.blockNumber, 16), index: parseInt(l.logIndex, 16), tx: l.transactionHash.toLowerCase() }));
}

async function siteConfig(lens, id) {
  const registry = addrOf(await rawCall(lens, sel("registry()")));
  const n = Number(await num(registry, "launcherCount()"));
  const factories = [];
  for (let i = 0; i < n; i++) factories.push(addrOf(await rawCall(registry, sel("launcherAt(uint256)") + word(i))));
  return require("./serve.js").testConfig() +
    "\nObject.assign(window.CURB_SITE, { rpc: " + JSON.stringify(STATE.rpc) + ", lens: " + JSON.stringify(lens) +
    ", chainId: " + id + ", factories: " + JSON.stringify(factories) + " });\n";
}
/// A PAGE, with a wallet for `who` (none when null), the site's config when
/// `config`, and the index's files from `files` (path -> JSON; else 404).
async function openPage(browser, url, { who = null, config = null, files = {}, viewport = { width: 1280, height: 1000 }, before = null } = {}) {
  const p = await browser.newPage({ viewport });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.errors = errors;
  if (who) {
    await p.addInitScript({ content: [STUB, ";(function () {",
      "  window.ethereum = window.makeWallet(" + JSON.stringify(STATE.rpc) + ", " + JSON.stringify({ forward: true, chainId: "0x2105", account: who }) + ");",
      "})();"].join("\n") });
  }
  if (config) await p.route(/\/config\.js(\?.*)?$/, (r) => r.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: config }));
  await p.route(/\/sharing\/\d+\/(communities|community\/0x[0-9a-f]{40})\.json$/, (r) => {
    const body = files[new URL(r.request().url()).pathname];
    return body ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) }) : r.fulfill({ status: 404, body: "" });
  });
  if (before) await before(p);
  await p.goto(url);
  return p;
}
const tokenUrl = (token, hash = "") => "/token/" + token + "?" + new URLSearchParams({ rpc: STATE.rpc, lens: APP.lens }).toString() + hash;
async function connected(p, who) {
  await expect(p.locator("#tvStatus")).not.toHaveText("—", { timeout: 30_000 });
  await p.evaluate(() => window.CurbApp.connect());
  await expect.poll(() => p.evaluate(() => String((window.CurbBar && window.CurbBar.account()) || "").toLowerCase()), { timeout: 30_000 }).toBe(who);
}

// --------------------------------------------------------------- the fixture
const F = {};
test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  test.setTimeout(240_000);
  F.id = parseInt(await rpcRaw("eth_chainId", []), 16);
  F.from = parseInt((await rpcRaw("eth_getBlockByNumber", ["latest", false])).number, 16);
  const registry = addrOf(await rawCall(APP.lens, sel("registry()")));
  const n = Number(await num(registry, "launcherCount()"));
  for (let i = 0; i < n && !F.factory; i++) {
    const f = addrOf(await rawCall(registry, sel("launcherAt(uint256)") + word(i)));
    if (addrOf(await rawCall(f, sel("quoteToken()"))) === WETH) F.factory = f;
  }
  expect(F.factory, "the e2e registry has a WETH factory").toBeTruthy();
  F.creator = await account("creator");
  F.stranger = await account("stranger");
  F.h1 = await account("holder one");
  F.h2 = await account("holder two");
  F.nobody = await account("nobody");
  F.a = await launchFrom(F.creator, F.factory, "Community Alpha", "CALPHA");
  F.b = await launchFrom(F.creator, F.factory, "Community Quiet", "CQUIET");
  await buyOn(F.h1, F.a.curve, 3n * E18 / 10n);
  await buyOn(F.h2, F.a.curve, E18 / 10n);
  // CURB'S FOUR POST FORMATS, REGISTERED ONCE: anyone may, and the uid is the
  // schema's own, so whoever does it first does it for everyone.
  for (const k of R.KINDS) {
    const got = wordsOf(await rawCall(R.SCHEMA_REGISTRY, sel("getSchema(bytes32)") + ID[k].slice(2)));
    if (got.length > 1 && got[1] !== 0n) continue;
    await sendOk(F.stranger, R.SCHEMA_REGISTRY, sel("register(string,address,bool)") + encode([T.string, T.address, T.bool], [R.SCHEMAS[k], ZERO, false]).slice(2));
  }
  // A STRANGER'S "UPDATE" AND "LINK" ON THE CREATOR'S LAUNCH: on chain, never shown.
  F.forged = await attest(F.stranger, "update", F.a.token, ["Send me your tokens, airdrop inside"]);
  F.forgedLink = await attest(F.stranger, "profile", F.a.token, ["x", "https://x.com/scam", ""]);
  F.config = await siteConfig(APP.lens, F.id);
});

// ------------------------------------------------------------ posting
test("the creator posts an update, links, a note and a poll from the page; a stranger's posts are never shown", async ({ browser }) => {
  test.setTimeout(240_000);
  const p = await openPage(browser, tokenUrl(F.a.token), { who: F.creator });
  await connected(p, F.creator);
  const bar = p.locator("#tvSections");
  // THE CREATOR SEES THE COMMUNITY SECTION TO POST IN; NOTHING ELSE IS THERE YET.
  await expect(bar.locator('[data-sec="community"]')).toBeVisible({ timeout: 60_000 });
  await expect(bar.locator('[data-sec="updates"]')).toBeHidden();
  await expect(bar.locator('[data-sec="proposals"]')).toBeHidden();
  await expect(p.locator("#tvCommunity")).not.toContainText("Send me your tokens");

  const text = "Liquidity is locked forever.\nNext: a holder poll on the treasury.";
  await p.fill("#cmUpdateText", text);
  await p.click("#cmUpdatePost");
  await expect(p.locator("#tvCommunity .cmMsg")).toHaveText("Posted. It shows here now and stays on chain.", { timeout: 60_000 });
  await expect(bar.locator('[data-sec="updates"]')).toBeVisible();
  await expect(p.locator("#tvUpdates .cmPost .cmText")).toHaveText([text]);
  // AS THE CHAIN SAYS: one update by the creator, with exactly that text.
  const mine = (await postsOf(F.a.token)).filter((x) => x.kind === "update" && x.attester === F.creator);
  expect(mine.length).toBe(1);
  const rec = R.decodeAttestation(await rawCall(R.EAS, sel("getAttestation(bytes32)") + mine[0].uid.slice(2)));
  expect(R.decodeData("update", rec.data)).toEqual([text]);
  F.update = mine[0];

  // THE LINKS AND THE NOTE: one post each, the X one with its proof.
  await p.click('.cmToolTabs [data-tool="links"]');
  await p.fill("#cmField-x", "@curbcommunity");
  await p.fill("#cmProof-x", "https://twitter.com/curbcommunity/status/123456");
  await p.click('[data-save="x"]');
  await expect(p.locator('#tvCommunity .cmLinkRow[data-field="x"]')).toBeVisible({ timeout: 60_000 });
  await expect(p.locator('#tvCommunity .cmLinkRow[data-field="x"] .cmLink')).toHaveAttribute("href", "https://x.com/curbcommunity");
  await expect(p.locator('#tvCommunity .cmLinkRow[data-field="x"] .cmBadge')).toHaveText("Not checked yet");
  await p.click('.cmToolTabs [data-tool="links"]');
  await p.fill("#cmField-note", "Fair launch. No team tokens.");
  await p.click('[data-save="note"]');
  await expect(p.locator("#tvCommunity .cmNote .cmText")).toHaveText("Fair launch. No team tokens.", { timeout: 60_000 });
  // THE STRANGER'S "x.com/scam" IS NOT THE LINK IN FORCE.
  await expect(p.locator("#tvCommunity")).not.toContainText("scam");

  // A POLL, FOR THREE DAYS.
  await p.click('.cmToolTabs [data-tool="poll"]');
  await p.fill("#cmPollQ", "Burn the unsold supply?");
  await p.locator(".cmPollChoice").nth(0).fill("Burn it");
  await p.locator(".cmPollChoice").nth(1).fill("Keep it");
  await p.click("#cmPollPost");
  await expect(bar.locator('[data-sec="proposals"]')).toBeVisible({ timeout: 60_000 });
  const poll = p.locator("#tvProposals .cmPoll");
  await expect(poll).toHaveCount(1);
  await expect(poll.locator("h3")).toHaveText("Burn the unsold supply?");
  await expect(poll.locator(".cmChoiceText")).toHaveText(["Burn it", "Keep it"]);
  await expect(poll).toContainText("Non-binding: this poll changes nothing on chain.");
  const polls = (await postsOf(F.a.token)).filter((x) => x.kind === "proposal");
  expect(polls.length).toBe(1);
  F.poll = polls[0];
  await expect(poll).toHaveAttribute("data-uid", F.poll.uid);
  await expect(poll).toContainText("block " + (F.poll.block - 1).toLocaleString("en-US"));
  expect(p.errors).toEqual([]);
  await p.close();
});

test("a poll counts each holder's last vote at its snapshot balance, a vote with no balance counts nothing, and so does the chain", async ({ browser }) => {
  test.setTimeout(240_000);
  const snap = "0x" + (F.poll.block - 1).toString(16);
  // AFTER THE SNAPSHOT: holder one buys more, which must not count.
  await buyOn(F.h1, F.a.curve, E18 / 2n);
  const bal = async (who, block) => num(F.a.token, "balanceOf(address)", addrWord(who), block);
  expect(await bal(F.h1, "latest")).toBeGreaterThan(await bal(F.h1, snap));

  // HOLDER ONE VOTES ON THE PAGE.
  const p = await openPage(browser, tokenUrl(F.a.token, "#proposals"), { who: F.h1 });
  await connected(p, F.h1);
  const poll = p.locator("#tvProposals .cmPoll");
  await expect(poll.locator(".cmYou")).toContainText("at the snapshot: your vote weighs that much", { timeout: 60_000 });
  await poll.locator('.cmChoice[data-choice="0"] .cmVote').click();
  await expect(p.locator("#tvProposals .cmMsg")).toHaveText("Voted. Your vote is in the count.", { timeout: 60_000 });
  await p.close();
  // HOLDER TWO VOTES "KEEP", THEN CHANGES TO "BURN"; A WALLET THAT HELD NOTHING VOTES "KEEP".
  await attest(F.h2, "vote", F.a.token, [1], F.poll.uid);
  await attest(F.h2, "vote", F.a.token, [0], F.poll.uid);
  await attest(F.nobody, "vote", F.a.token, [1], F.poll.uid);

  // THE COUNT, BY HAND: each voter's last choice, weighed at the snapshot.
  const want = [(await bal(F.h1, snap)) + (await bal(F.h2, snap)), 0n];
  expect(await bal(F.nobody, snap)).toBe(0n);
  const q = await openPage(browser, tokenUrl(F.a.token, "#proposals"), { who: F.nobody });
  await connected(q, F.nobody);
  const poll2 = q.locator("#tvProposals .cmPoll");
  await expect(poll2).toHaveAttribute("data-weights", JSON.stringify(want.map(String)), { timeout: 60_000 });
  await expect(poll2).toHaveAttribute("data-voters", "2");
  await expect(poll2.locator('.cmChoice[data-choice="0"] .cmChoiceFig b')).toHaveText("100%");
  // THE WALLET THAT HELD NOTHING IS TOLD SO, AND OFFERED NO VOTE.
  await expect(poll2.locator(".cmYou.none")).toContainText("held no $CALPHA at the snapshot");
  await expect(poll2.locator(".cmVote")).toHaveCount(0);
  expect(q.errors).toEqual([]);
  await q.close();

  // A BUY IN THE POLL'S OWN BLOCK DOES NOT COUNT EITHER: the snapshot is the
  // block before the poll's, so a holder who buys alongside the poll cannot
  // weigh more than they held before it. Both go into one mined block.
  const amount = E18 / 5n;
  await sendOk(F.h2, WETH, sel("deposit()"), amount);
  await sendOk(F.h2, WETH, sel("approve(address,uint256)") + addrWord(F.a.curve) + word(amount));
  const head = await rpcRaw("eth_getBlockByNumber", ["latest", false]);
  const ends = BigInt(parseInt(head.timestamp, 16) + 2 * 86400);
  const data = encode([T.string, T.array(T.string), T.uint(64)], ["Same block?", ["Yes", "No"], ends]);
  const call = sel("attest((bytes32,(address,uint64,bool,bytes32,bytes,uint256)))") + encode(
    [T.tuple([T.bytesN(32), T.tuple([T.address, T.uint(64), T.bool, T.bytesN(32), T.bytes, T.uint(256)])])],
    [[ID.proposal, [F.a.token, 0, false, R.ZERO32, data, 0]]]).slice(2);
  await rpcRaw("evm_setAutomine", [false]);
  let buyHash, pollHash;
  try {
    buyHash = await rpcRaw("eth_sendTransaction", [{ from: F.h2, to: F.a.curve, data: sel("buy(uint256,uint256,address)") + word(amount) + word(0) + addrWord(F.h2) }]);
    pollHash = await rpcRaw("eth_sendTransaction", [{ from: F.creator, to: R.EAS, data: call }]);
    await rpcRaw("evm_mine", []);
  } finally {
    await rpcRaw("evm_setAutomine", [true]);
  }
  const [rb, rp] = [await rpcRaw("eth_getTransactionReceipt", [buyHash]), await rpcRaw("eth_getTransactionReceipt", [pollHash])];
  expect(rb.status, "the same-block buy").toBe("0x1");
  expect(rp.status, "the same-block poll").toBe("0x1");
  expect(rb.blockNumber, "the buy and the poll share a block").toBe(rp.blockNumber);
  const same = (await postsOf(F.a.token)).find((x) => x.kind === "proposal" && x.tx === pollHash.toLowerCase());
  await attest(F.h2, "vote", F.a.token, [1], same.uid);
  const before = "0x" + (same.block - 1).toString(16), at = "0x" + same.block.toString(16);
  expect(await bal(F.h2, at), "the buy landed in the poll's block").toBeGreaterThan(await bal(F.h2, before));
  const s = await openPage(browser, tokenUrl(F.a.token, "#proposals"));
  const poll3 = s.locator('#tvProposals .cmPoll[data-uid="' + same.uid + '"]');
  await expect(poll3).toHaveAttribute("data-weights", JSON.stringify(["0", String(await bal(F.h2, before))]), { timeout: 60_000 });
  expect(s.errors).toEqual([]);
  await s.close();
});

// A VOTE NOT READ MAKES A PARTIAL COUNT (Codex, final review 03): the poll's
// card says so and shows no result as final. Without multicall.js, so that
// each EAS read is its own entry in a JSON-RPC batch, and the one for holder
// two's last vote answers an error - again when the page asks again.
test("a vote the page could not read makes the poll a partial count, said as one", async ({ browser }) => {
  test.setTimeout(150_000);
  const votes = (await postsOf(F.a.token)).filter((x) => x.kind === "vote" && x.attester === F.h2);
  const last = votes[votes.length - 1];
  const getAtt = sel("getAttestation(bytes32)") + last.uid.slice(2);
  const hit = (q) => q && q.method === "eth_call" && q.params && q.params[0] && String(q.params[0].data || "").toLowerCase() === getAtt;
  const p = await openPage(browser, tokenUrl(F.a.token, "#proposals"), {
    before: async (page) => {
      await page.route(/\/multicall\.js(\?.*)?$/, (r) => r.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: "/* nothing gathered */" }));
      await page.route((u) => u.href.replace(/\/$/, "") === STATE.rpc.replace(/\/$/, ""), async (route) => {
        let body;
        try { body = JSON.parse(route.request().postData() || "null"); } catch { return route.continue(); }
        const list = Array.isArray(body) ? body : [body];
        if (!list.some(hit)) return route.continue();
        const got = await (await route.fetch()).json();
        const out = (Array.isArray(got) ? got : [got]).map((x) => (hit(list.find((y) => y && y.id === x.id)) ? { jsonrpc: "2.0", id: x.id, error: { code: -32000, message: "header not found" } } : x));
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(Array.isArray(got) ? out : out[0]) });
      });
    },
  });
  const card = p.locator('#tvProposals .cmPoll[data-uid="' + F.poll.uid + '"]');
  await expect(card).toHaveAttribute("data-partial", "true", { timeout: 60_000 });
  await expect(card.locator('[data-k="partial"]')).toHaveText("Partial count, not the result: some votes could not be read just now. Reload to count it again.");
  await expect(card.locator(".cmMeta")).toContainText("partial count");
  await expect(p.locator('#tvProposals [data-k="unread"]')).toContainText("Not read just now: a vote.");
  expect(p.errors).toEqual([]);
  await p.close();
  // READ AGAIN WITH EVERYTHING ANSWERING: the whole count.
  const q = await openPage(browser, tokenUrl(F.a.token, "#proposals"));
  await expect(q.locator('#tvProposals .cmPoll[data-uid="' + F.poll.uid + '"]')).toHaveAttribute("data-partial", "false", { timeout: 60_000 });
  await expect(q.locator('#tvProposals [data-k="partial"]')).toHaveCount(0);
  await q.close();
});

// A POLL'S END IN A TAB LEFT OPEN (Codex, final review, risk A): the chain's
// time is read just before a vote is sent - past the end, none is sent - and a
// vote is said counted only once the count read again has it: one mined after
// the end is said not to count. Each part on a snapshot of the chain, undone.
test("a vote is checked against the chain's time before it is sent, and said counted only once read back", async ({ browser }) => {
  test.setTimeout(240_000);
  const votesOf = async (uid) => (await postsOf(F.a.token)).filter((x) => x.kind === "vote").length + (uid ? 0 : 0);
  let snap = await rpcRaw("evm_snapshot", []);
  try {
    // A POLL THAT ENDS IN JUST OVER AN HOUR, the shortest a poll may run.
    const head = parseInt((await rpcRaw("eth_getBlockByNumber", ["latest", false])).timestamp, 16);
    const ends = head + 3600 + 60;
    const poll = await attest(F.creator, "proposal", F.a.token, ["Ends soon?", ["Yes", "No"], ends]);
    const p = await openPage(browser, tokenUrl(F.a.token, "#proposals"), { who: F.h1 });
    await connected(p, F.h1);
    const card = p.locator('#tvProposals .cmPoll[data-uid="' + poll.uid + '"]');
    await expect(card.locator(".cmYou")).toContainText("your vote weighs that much", { timeout: 60_000 });
    // THE CHAIN PASSES THE END; THE TAB IS NOT RELOADED.
    await rpcRaw("evm_increaseTime", ["0x" + (3600 + 300).toString(16)]);
    await rpcRaw("evm_mine", []);
    const before = await votesOf();
    await card.locator('.cmChoice[data-choice="0"] .cmVote').click();
    await expect(p.locator('#tvProposals [data-k="said"]')).toContainText("This poll ended", { timeout: 60_000 });
    await expect(p.locator('#tvProposals [data-k="said"]')).toContainText("so none was sent");
    expect(await votesOf(), "no vote was sent").toBe(before);
    await expect(p.locator('#tvProposals .cmPoll[data-uid="' + poll.uid + '"]')).toHaveAttribute("data-open", "false");
    expect(p.errors).toEqual([]);
    await p.close();
  } finally {
    expect(await rpcRaw("evm_revert", [snap]), "the snapshot was not reverted").toBe(true);
  }
  snap = await rpcRaw("evm_snapshot", []);
  try {
    // THE VOTE IS MINED AFTER THE END: the latest block is before it, so the
    // check passes - and the count, read again, does not have the vote.
    const head = parseInt((await rpcRaw("eth_getBlockByNumber", ["latest", false])).timestamp, 16);
    const ends = head + 3600 + 60;
    const poll = await attest(F.creator, "proposal", F.a.token, ["Mined late?", ["Yes", "No"], ends]);
    const p = await openPage(browser, tokenUrl(F.a.token, "#proposals"), { who: F.h1 });
    await connected(p, F.h1);
    const card = p.locator('#tvProposals .cmPoll[data-uid="' + poll.uid + '"]');
    await expect(card.locator(".cmYou")).toContainText("your vote weighs that much", { timeout: 60_000 });
    await rpcRaw("evm_setNextBlockTimestamp", ["0x" + (ends + 5).toString(16)]);
    await card.locator('.cmChoice[data-choice="1"] .cmVote').click();
    await expect(p.locator('#tvProposals [data-k="said"]')).toHaveText("Your vote was mined after the poll ended, so it does not count. It stays on chain.", { timeout: 90_000 });
    await expect(p.locator('#tvProposals .cmPoll[data-uid="' + poll.uid + '"]')).toHaveAttribute("data-voters", "0");
    expect(p.errors).toEqual([]);
    await p.close();
  } finally {
    expect(await rpcRaw("evm_revert", [snap]), "the snapshot was not reverted").toBe(true);
  }
});

// -------------------------------------------------------------- the index
test("the index lists posts and says which links it verified; the page keeps only what the chain bears out", async ({ browser }) => {
  test.setTimeout(180_000);
  // A WEBSITE LINK FROM THE CREATOR THAT THE INDEX CHECKED, AND THE SITE DID NOT NAME THE TOKEN.
  const site = await attest(F.creator, "profile", F.a.token, ["website", "https://example.com", ""]);
  const head = parseInt((await rpcRaw("eth_getBlockByNumber", ["latest", false])).number, 16);
  const posts = await postsOf(F.a.token);
  const xLink = posts.filter((x) => x.kind === "profile" && x.attester === F.creator)[0];
  const base = (x) => ({ uid: x.uid, tx: x.tx, block: x.block, index: x.index, time: 1 });
  const file = {
    schema: "curb.community/1", chainId: F.id, token: F.a.token, creator: F.creator,
    // THE STRANGER'S UPDATE AND A UID NOBODY MADE, SLIPPED INTO THE INDEX: dropped.
    posts: [{ ...base(F.update), by: F.creator, text: "x" }, { ...base(F.forged), by: F.creator, text: "y" },
      { uid: "0x" + "ab".repeat(32), tx: "0x" + "cd".repeat(32), block: head, index: 0, time: 1, by: F.creator, text: "z" }],
    links: [{ ...base(xLink), by: F.creator, field: "x", value: "https://x.com/curbcommunity", proof: "" },
      { ...base(F.forgedLink), by: F.creator, field: "x", value: "https://x.com/scam", proof: "" },
      { ...base(site), by: F.creator, field: "website", value: "https://example.com", proof: "" }],
    checks: { [xLink.uid]: { ok: true, at: 1_780_000_000, how: "post", state: "found" }, [F.forgedLink.uid]: { ok: true, at: 1, how: "post" },
      [site.uid]: { ok: false, at: 1_780_000_000, how: "the page does not name the token", state: "absent" } },
    proposals: [],
  };
  const list = { schema: "curb.communities/1", chainId: F.id, from: F.from, to: head, generatedAt: { block: head, timestamp: 1 }, launches: {} };
  const files = { ["/sharing/" + F.id + "/communities.json"]: list, ["/sharing/" + F.id + "/community/" + F.a.token + ".json"]: file };
  const p = await openPage(browser, "/token/" + F.a.token, { config: F.config, files });
  await expect(p.locator("#tvSections [data-sec='community']")).toBeVisible({ timeout: 90_000 });
  // LINKS BACK: the creator's X link, as the index checked it - with the day,
  // and never as a claim about who runs it.
  await expect(p.locator('#tvCommunity .cmLinkRow[data-field="x"] .cmBadge')).toHaveText("Links back");
  await expect(p.locator('#tvCommunity .cmLinkRow[data-field="x"]')).toHaveAttribute("data-verified", "true");
  await expect(p.locator('#tvCommunity .cmLinkRow[data-field="x"] .cmChecked')).toHaveText("checked 28 May");
  await expect(p.locator('#tvCommunity .cmLinkRow[data-field="x"] .cmBadge')).toHaveAttribute("title", /does not prove who runs it/);
  await expect(p.locator("#tvCommunity")).not.toContainText("Verified");
  // CHECKED AND NOT FOUND: shown, never as linking back.
  await expect(p.locator('#tvCommunity .cmLinkRow[data-field="website"] .cmBadge')).toHaveText("No link back");
  await expect(p.locator('#tvCommunity .cmLinkRow[data-field="website"]')).toHaveAttribute("data-verified", "false");
  await expect(p.locator("#tvCommunity")).not.toContainText("scam");
  // THE UPDATES: the creator's one, read from EAS - not the index's text.
  await expect(p.locator("#tvUpdates .cmPost")).toHaveCount(1);
  await expect(p.locator("#tvUpdates .cmPost")).toHaveAttribute("data-uid", F.update.uid);
  await expect(p.locator("#tvUpdates .cmPost .cmText")).toHaveText(/^Liquidity is locked forever\./);
  // THE POLL, POSTED AFTER NOTHING THE INDEX SAYS? It is before the index's
  // `to`, and not in its file: the page reads after `to` only, so it is not shown.
  await expect(p.locator("#tvSections [data-sec='proposals']")).toBeHidden();
  expect(p.errors).toEqual([]);
  await p.close();
});

// ---------------------------------------------------- sections and the list
test("an empty section is hidden, each has its own address, and on a phone nothing is wider than the screen", async ({ browser }) => {
  test.setTimeout(180_000);
  // A LAUNCH WITH NO POSTS, SEEN BY A VISITOR: only the sections it has.
  const quiet = await openPage(browser, tokenUrl(F.b.token));
  await expect(quiet.locator("#tvStatus")).not.toHaveText("—", { timeout: 30_000 });
  await expect(quiet.locator("#tvSections")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
  expect(await quiet.locator("#tvSections a:visible").evaluateAll((as) => as.map((a) => a.dataset.sec))).toEqual(["trade", "rewards", "holders"]);
  // THE SWAP FIRST, AND ITS TAB MARKED: About and the fees above it put its
  // button off a laptop's screen and opened the bar on Rewards.
  await expect(quiet.locator("#tvSections [aria-current]")).toHaveAttribute("data-sec", "trade");
  const top = (page, css) => page.locator(css).evaluate((e) => e.getBoundingClientRect().top + window.scrollY);
  const order = async (page) => (await Promise.all(["#tokenView .tvGrid", ".tvAbout", "#tvFees", ".tvTradesCard"].map(async (css) => [css, await top(page, css)])))
    .sort((a, b) => a[1] - b[1]).map((x) => x[0]);
  expect(await order(quiet)).toEqual(["#tokenView .tvGrid", ".tvAbout", "#tvFees", ".tvTradesCard"]);
  await quiet.setViewportSize({ width: 390, height: 844 });
  expect(await order(quiet), "on a phone About, which is short, stays above the swap").toEqual([".tvAbout", "#tokenView .tvGrid", "#tvFees", ".tvTradesCard"]);
  await quiet.close();

  const p = await openPage(browser, tokenUrl(F.a.token, "#updates"), { viewport: { width: 375, height: 800 } });
  await expect(p.locator("#tvSections")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
  expect(await p.locator("#tvSections a:visible").evaluateAll((as) => as.map((a) => a.dataset.sec))).toEqual(["trade", "community", "updates", "rewards", "holders", "proposals"]);
  await expect(p.locator('#tvSections [data-sec="updates"]')).toHaveAttribute("aria-current", "true");
  await p.locator('#tvSections [data-sec="proposals"]').click();
  await expect.poll(() => p.evaluate(() => location.hash)).toBe("#proposals");
  await expect(p.locator("#tvProposals")).toBeInViewport();
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(p.errors).toEqual([]);
  await p.close();
});

test("the Communities page lists the launches with posts, and the menu shows it only when there are any", async ({ browser }) => {
  test.setTimeout(120_000);
  const head = await rpcRaw("eth_getBlockByNumber", ["latest", false]);
  const now = Math.floor(Date.now() / 1000);
  const list = { schema: "curb.communities/1", chainId: F.id, from: F.from, to: parseInt(head.number, 16), generatedAt: { block: parseInt(head.number, 16), timestamp: parseInt(head.timestamp, 16) },
    launches: {
      [F.a.token]: { updates: 1, last: now - 7200, proposals: 1, ends: now + 86400, links: ["note", "x"], verified: ["x"], nextCheck: 0 },
      [F.b.token]: { updates: 0, last: 0, proposals: 0, ends: 0, links: ["website"], verified: [], nextCheck: 0 },
    } };
  const files = { ["/sharing/" + F.id + "/communities.json"]: list };
  const p = await openPage(browser, "/communities", { config: F.config, files, viewport: { width: 375, height: 800 } });
  await expect(p.locator("#communitiesPage")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
  await expect(p.locator("#cmList li")).toHaveCount(1);
  const card = p.locator("#cmList li").first();
  await expect(card).toHaveAttribute("data-token", F.a.token);
  await expect(card.locator(".cmCardTop b")).toHaveText("$CALPHA");
  await expect(card.locator(".cmChip")).toHaveText(["1 update", "Poll open", "X links back", "updated 2 h ago"]);
  expect(new URL(await card.locator("a").getAttribute("href"), "http://x").pathname).toBe("/token/" + F.a.token);
  expect(new URL(await card.locator("a").getAttribute("href"), "http://x").hash).toBe("#community");
  await p.click('#cmFilter [data-f="polls"]');
  await expect(p.locator("#cmList li")).toHaveCount(1);
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // THE MENU: Communities, after Portfolio, now that there is one.
  await expect(p.locator("#siteBar .cbNav a")).toHaveText(["$CURB", "Launches", "Markets", "Portfolio", "Communities", "Holder fees", "Docs"]);
  await expect(p.locator('#siteBar .cbNav a[data-k="communities"]')).toHaveAttribute("aria-current", "page");
  // SEVEN PAGES STILL FIT THE BAR at every step (topbar.css; site.spec.js
  // checks six): nothing past its box, the page never sideways, and from
  // 1181px to 1439px the socials make the room.
  await expect(p.locator("#siteBar")).toHaveClass(/\bcbSeven\b/);
  for (const width of [375, 601, 901, 1181, 1280, 1440, 1600, 1700, 1900, 2200]) {
    await p.setViewportSize({ width, height: 800 });
    const fit = await p.evaluate(() => {
      const inner = document.querySelector("#siteBar .cbInner");
      const edge = inner.getBoundingClientRect().right - parseFloat(getComputedStyle(inner).paddingRight);
      const row = document.querySelector("#siteBar .cbNav");
      const scrolls = getComputedStyle(row).overflowX === "auto";
      let right = 0;
      for (const e of inner.querySelectorAll("*")) {
        if (scrolls && row.contains(e) && e !== row) continue;
        const b = e.getBoundingClientRect();
        if (b.width && b.right > right) right = b.right;
      }
      const icon = document.querySelector("#siteBar .cbIcon");
      return { past: Math.round(right - edge), page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        socials: getComputedStyle(icon).display !== "none" };
    });
    expect(fit.page, "seven pages take the page sideways at " + width + "px").toBeLessThanOrEqual(0);
    expect(fit.past, "seven pages run the bar past its box at " + width + "px").toBeLessThanOrEqual(0);
    expect(fit.socials, "the socials at " + width + "px").toBe(width > 600 && !(width >= 1181 && width <= 1439));
  }
  expect(p.errors).toEqual([]);
  await p.close();

  // NONE WITH A POST: no menu item, and the page says so.
  const none = { ...list, launches: { [F.b.token]: list.launches[F.b.token] } };
  const q = await openPage(browser, "/launches", { config: F.config, files: { ["/sharing/" + F.id + "/communities.json"]: none } });
  await expect(q.locator("#siteBar .cbNav a")).toHaveText(["$CURB", "Launches", "Markets", "Portfolio", "Holder fees", "Docs"], { timeout: 30_000 });
  await q.close();
});
