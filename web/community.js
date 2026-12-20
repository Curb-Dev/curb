// A LAUNCH'S COMMUNITY, ON ITS PAGE (Sprint 4): the Community, Updates and
// Proposals tabs of token.js, and the creator's own posting tools.
//
// WHAT IS SHOWN IS WHAT THE CHAIN BEARS OUT. The posts are attestations on
// Base's Ethereum Attestation Service (web/community-rules.js: which, who may
// post them, what they may say). The site's index (sharing/<chain>/community/
// <token>.json, services/sharer/scripts/index-community.ts) says which there
// are; this page reads every one of them again from EAS, keeps only those the
// rules accept for the creator the lens names now, reads the chain itself for
// any posted after the index's last block, and counts every poll again from
// the voters' balances at its snapshot. The one thing taken from the index is
// a link's check: whether the linked X post, Telegram channel or website named
// the token when Curb last read it - which a page could only find out by
// asking those sites, telling them who is looking. It says the other side
// named the token, not who runs it (Codex, final review, risk C).
//
// CHAT STAYS ON THE PROJECT'S OWN CHANNELS (decision K1): the page shows the
// creator's links and announcements, never a chat of its own.
//
// POSTING is a transaction from the creator's wallet (a vote, from a
// holder's), through the bar's chosen wallet, the same checks every send on
// the site makes, and CURB's builder code. Nothing is signed off chain and
// nothing is sent anywhere but the chain.
(function () {
  "use strict";
  if (!window.CurbAbi || !window.CurbKeccak || !window.CurbCommunityRules || !window.CurbSharing) return;
  const R = window.CurbCommunityRules;
  const Sh = window.CurbSharing;
  const { encode, T, utf8Hex } = window.CurbAbi;
  const { keccak256 } = window.CurbKeccak;
  const ID = R.ids(keccak256);
  const EAS = R.EAS.toLowerCase();
  const KIND_UIDS = [ID.update, ID.profile, ID.proposal, ID.vote];
  const sel = (sig) => keccak256("0x" + utf8Hex(sig)).slice(0, 10);
  const SEL = {
    attest: sel("attest((bytes32,(address,uint64,bool,bytes32,bytes,uint256)))"),
    getAttestation: sel("getAttestation(bytes32)"),
    getSchema: sel("getSchema(bytes32)"),
    balanceOf: sel("balanceOf(address)"),
  };
  /// Without the index, how far back a page reads for posts, at most (a
  /// launch's own first block, when the page knows it, is the floor).
  const FRESH_BLOCKS = 50000;
  const GAP_BUDGET = 30;

  const lc = (s) => String(s || "").toLowerCase();
  const pad = (a) => lc(a).replace(/^0x/, "").padStart(64, "0");
  const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a || ""));
  const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const shortAddr = (a) => (isAddr(a) ? a.slice(0, 6) + "…" + a.slice(-4) : String(a || ""));
  function el(tag, attrs = {}, kids = []) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "text") e.textContent = v;
      else if (k === "class") e.className = v;
      else e.setAttribute(k, v === true ? "" : String(v));
    }
    for (const c of [].concat(kids)) if (c !== null && c !== undefined && c !== false) e.append(c);
    return e;
  }
  /// A time as people read it, in UTC (the chain's clock).
  function when(t) {
    const d = new Date(t * 1000);
    return d.toLocaleString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) + " UTC";
  }
  function inWords(s) {
    const a = Math.abs(s);
    if (a < 3600) return Math.max(1, Math.round(a / 60)) + " min";
    if (a < 86400) return Math.round(a / 3600) + " h";
    return Math.round(a / 86400) + " d";
  }
  /// A token amount (its smallest units), shortened.
  function units(raw, decimals) {
    const v = Number(raw) / 10 ** decimals;
    if (!Number.isFinite(v) || v === 0) return "0";
    const f = (x, s) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2)).replace(/\.0+$|(\.\d*?)0+$/, "$1") + s;
    if (v >= 1e9) return f(v / 1e9, "B");
    if (v >= 1e6) return f(v / 1e6, "M");
    if (v >= 1e3) return f(v / 1e3, "K");
    return v < 0.01 ? "<0.01" : f(v, "");
  }
  async function fetchJson(path) {
    try {
      const res = await fetch(path, { signal: AbortSignal.timeout(10000) });
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------- reading
  /// EVERYTHING THE TABS SHOW, as the chain bears it out.
  ///   r          a reader (sharing.js reader) on the page's endpoint
  ///   chainId    the endpoint's chain
  ///   token      the launch
  ///   creator    the beneficiary the lens names now
  ///   since      the launch's first block, when known (no post is older)
  ///   useIndex   whether the site's index speaks for this chain and endpoint
  async function load({ r, chainId, token, creator, since = 0, useIndex = false }) {
    token = lc(token);
    creator = lc(creator);
    const [list, file, head] = await Promise.all([
      useIndex ? fetchJson("/sharing/" + chainId + "/communities.json") : null,
      useIndex ? fetchJson("/sharing/" + chainId + "/community/" + token + ".json") : null,
      r.head(),
    ]);
    const listOk = !!(list && list.schema === "curb.communities/1" && list.chainId === chainId && Number.isSafeInteger(list.to) && list.to <= head.number);
    const fileOk = listOk && !!(file && file.schema === "curb.community/1" && file.chainId === chainId && file.token === token);
    // THE LIST'S ENTRY FOR THIS LAUNCH names the file it was made from
    // (fileTo). The list and the file are fetched apart, and either may be an
    // older copy (Codex, final review 04): a file missing, or older than the
    // entry, is not all of the launch's posts up to the list's block.
    const entry = listOk && list.launches && typeof list.launches === "object" && Object.prototype.hasOwnProperty.call(list.launches, token) ? list.launches[token] : null;
    const fileTo = fileOk && Number.isSafeInteger(file.to) ? file.to : null;
    const named = entry && Number.isSafeInteger(entry.fileTo) ? entry.fileTo : null;
    /// The block up to which the index has every post of this launch, or null.
    let indexTo = null, stale = false;
    if (listOk) {
      // NO ENTRY: no post up to the list's block (a file is a newer copy).
      if (!entry) indexTo = list.to;
      // THE FILE THE ENTRY NAMES, OR A NEWER ONE.
      else if (fileTo !== null && named !== null && fileTo >= named) indexTo = list.to;
      // AN OLDER COPY: complete up to its own block.
      else if (fileTo !== null) { indexTo = Math.min(fileTo, list.to); stale = true; }
      // NO FILE, OR ONE THAT DOES NOT SAY ITS BLOCK: read from the launch.
      else stale = true;
    }
    // FROM THE INDEX: which posts there are, and where (its order only).
    const cands = new Map();
    const add = (kind, x, poll) => {
      if (!x || !/^0x[0-9a-f]{64}$/.test(lc(x.uid)) || cands.has(lc(x.uid))) return;
      cands.set(lc(x.uid), { kind, uid: lc(x.uid), tx: lc(x.tx), block: Number(x.block) || 0, index: Number(x.index) || 0, indexed: true, poll: poll || "" });
    };
    if (fileOk) {
      for (const p of file.posts || []) add("update", p);
      for (const l of file.links || []) add("profile", l);
      for (const p of file.proposals || []) {
        add("proposal", p);
        for (const v of p.votes || []) add("vote", v, lc(p.uid));
      }
    }
    // AND THE CHAIN AFTER IT: from the block the index is complete to; with
    // no such block, from the launch; without the index (or the launch's
    // block), the last FRESH_BLOCKS - and an index that should have had this
    // launch then says what is not read (gapBefore).
    const sinceN = Number(since) || 0;
    let from, gapBefore = 0;
    if (indexTo !== null) from = Math.max(indexTo + 1, sinceN, 0);
    else if (stale && sinceN > 0) from = sinceN;
    else {
      from = Math.max(head.number - FRESH_BLOCKS, sinceN, 0);
      if (stale && from > 0) gapBefore = from;
    }
    let scanned = true, reached = head.number;
    if (from <= head.number) {
      const got = await Sh.getLogs(r, { address: R.EAS, topics: [ID.attested, "0x" + pad(token), null, KIND_UIDS] }, from, head.number, GAP_BUDGET);
      scanned = got.complete;
      reached = got.reached;
      for (const l of got.logs) {
        const uid = lc(l.data);
        const kind = ID.kindOf[lc(l.topics && l.topics[3])];
        if (!kind || lc(l.address) !== EAS || !/^0x[0-9a-f]{64}$/.test(uid)) continue;
        cands.set(uid, { kind, uid, tx: lc(l.transactionHash), block: parseInt(l.blockNumber, 16), index: parseInt(l.logIndex, 16), indexed: false });
      }
    }
    const all = [...cands.values()];
    // EVERY POST, READ AGAIN FROM EAS - once more for any that did not answer.
    const recs = await r.calls(all.map((c) => ({ to: R.EAS, data: SEL.getAttestation + c.uid.slice(2) })));
    const again = all.map((_, i) => i).filter((i) => !recs[i]);
    if (again.length) {
      const got = await r.calls(again.map((i) => ({ to: R.EAS, data: SEL.getAttestation + all[i].uid.slice(2) })));
      again.forEach((i, j) => { recs[i] = got[j]; });
    }
    /// WHERE A POST IS IN THE CHAIN, from its transaction's receipt: { block,
    /// index }, or null where the receipt could not be read or does not bear it.
    const placeOf = async (c) => {
      let rec = null;
      for (let k = 0; k < 2 && !rec; k++) rec = await r.rpc("eth_getTransactionReceipt", [c.tx]).catch(() => null);
      const l = rec && Array.isArray(rec.logs) && rec.logs.find((x) => lc(x.address) === EAS && lc(x.topics && x.topics[0]) === ID.attested && lc(x.data) === c.uid);
      return l ? { block: parseInt(l.blockNumber, 16), index: parseInt(l.logIndex, 16) } : null;
    };
    // A POLL'S OWN BLOCK, from its transaction's receipt when the index said
    // it: its snapshot is the block before, and a block the index got wrong
    // would weigh every vote at the wrong time. A poll whose block is not
    // confirmed is not shown - and is said to be not read, not "refused".
    await Promise.all(all.map(async (c, i) => {
      if (c.kind !== "proposal" || !c.indexed || !recs[i]) return;
      const at = await placeOf(c);
      if (!at) { c.unread = true; return; }
      c.block = at.block;
      c.index = at.index;
    }));
    // A POST NOT READ (its record, or a poll's receipt) IS NOT A POST NOT THERE
    // (Codex, final review 03): it is counted, and what it could change - a
    // poll's count, the links in force, the polls listed - is said to be partial.
    const missing = all.filter((c, i) => !recs[i] || c.unread);
    const missingUid = new Set(missing.map((c) => c.uid));
    // THE POLLS FIRST, so that a vote is checked against its poll whatever
    // place the index gave it; then the chain's order.
    const first = (c) => (c.kind === "proposal" ? 0 : 1);
    const order = all.map((c, i) => ({ c, rec: recs[i] })).filter((x) => x.rec && !x.c.unread).sort((x, y) => first(x.c) - first(y.c) || R.order(x.c, y.c));
    const polls = new Map();
    const posts = [], links = [], votes = [];
    let refused = 0, orphans = 0;
    const refusedWhy = {};
    for (const { c, rec } of order) {
      let a, values;
      try {
        a = R.decodeAttestation(rec);
        values = R.decodeData(c.kind, a.data);
      } catch { refused++; continue; }
      if (lc(a.uid) !== c.uid || lc(a.schema) !== ID[c.kind]) { refused++; continue; }
      const ok = R.check(c.kind, a, values, { token, creator, proposals: polls });
      if (!ok.ok) {
        // A VOTE FOR A POLL THAT WAS NOT READ may be that poll's: not refused.
        if (c.kind === "vote" && missingUid.has(lc(a.refUID))) { orphans++; continue; }
        refused++;
        refusedWhy[c.uid] = ok.why || "";
        continue;
      }
      const base = { uid: c.uid, tx: c.tx, block: c.block, index: c.index, time: a.time, by: lc(a.attester), indexed: !!c.indexed };
      if (c.kind === "update") posts.push({ ...base, text: ok.item.text });
      else if (c.kind === "profile") links.push({ ...base, ...ok.item });
      else if (c.kind === "proposal") {
        const p = { ...base, ...ok.item, snapshot: c.block - 1, votes: [] };
        polls.set(c.uid, p);
      } else {
        const v = { ...base, ...ok.item };
        polls.get(v.proposal).votes.push(v);
        votes.push(v);
      }
    }
    // WHICH CAME LAST, WHERE IT DECIDES - a voter's votes in a poll, a field's
    // links - is the chain's order: an indexed post's place is the index's
    // word until its receipt says it (Codex, final review 05). A post from the
    // chain's own logs is placed by them.
    const groups = new Map();
    const join = (k, x) => { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); };
    for (const v of votes) join("v|" + v.proposal + "|" + v.voter, v);
    for (const l of links) join("l|" + l.field, l);
    const toPlace = [...groups.values()].filter((g) => g.length > 1).flat().filter((x) => x.indexed);
    await Promise.all(toPlace.map(async (x) => {
      const at = await placeOf(x);
      if (at) { x.block = at.block; x.index = at.index; } else x.unplaced = true;
    }));
    // EACH POLL, COUNTED AGAIN: every voter's balance at the snapshot.
    const list2 = [...polls.values()];
    // A VOTE NOT READ: its poll's, as the index said it, or - from the chain's
    // logs, whose poll is in the record not read - any poll's.
    const lostVotes = missing.filter((c) => c.kind === "vote");
    const asks = [];
    for (const p of list2) {
      p.why = [];
      if (lostVotes.some((c) => !c.poll || c.poll === p.uid)) p.why.push("votes");
      if (p.votes.some((v) => v.unplaced)) p.why.push("order");
      p.ballots = R.ballotsOf(p.votes);
      for (const b of p.ballots) asks.push({ p, voter: b.voter });
    }
    const bal = await r.calls(asks.map((x) => ({ to: token, data: SEL.balanceOf + pad(x.voter), block: "0x" + x.p.snapshot.toString(16) })));
    for (const p of list2) p.weights = new Map();
    asks.forEach((x, i) => {
      if (bal[i] === null || !/^0x[0-9a-fA-F]{64}/.test(bal[i])) { if (!x.p.why.includes("balances")) x.p.why.push("balances"); }
      else x.p.weights.set(x.voter, BigInt("0x" + bal[i].slice(2, 66)));
    });
    for (const p of list2) {
      const t = R.tally(p, p.ballots, (v) => p.weights.get(v) || 0n);
      p.tally = t.weights;
      p.voters = t.voters;
      p.total = t.total;
      p.open = R.isOpen(p, head.ts);
      // A PARTIAL COUNT IS NOT A RESULT: the page says so beside it.
      p.partial = p.why.length > 0;
    }
    // THE LINKS IN FORCE, and which the index found named the token. A field
    // whose posts' order could not be read has none in force here.
    const unsure = [...new Set(links.filter((l) => l.unplaced).map((l) => l.field))];
    const profile = R.profileOf(links.filter((l) => !unsure.includes(l.field)));
    // EACH LINK'S CHECK, as the index last found it: "found" (the other side
    // named the token), "absent" (read, and did not), "unread" (could not be
    // read) - with when. A check from before the states says found or absent.
    for (const [field, l] of Object.entries(profile)) {
      const check = fileOk && file.checks && typeof file.checks === "object" ? file.checks[l.uid] : null;
      const state = !check ? "" : ["found", "absent", "unread"].includes(check.state) ? check.state : check.ok === true ? "found" : "absent";
      l.state = state;
      l.verified = state === "found";
      l.checked = state === "found" || state === "absent";
      l.at = check && Number.isSafeInteger(check.at) && check.at > 0 ? check.at : 0;
      l.tried = check && Number.isSafeInteger(check.tried) && check.tried > 0 ? check.tried : 0;
      l.how = check ? String(check.how || "").slice(0, 80) : "";
      void field;
    }
    return {
      token, creator, head,
      posts: posts.sort((a, b) => R.order(b, a)),
      profile,
      polls: list2.sort((a, b) => R.order(b, a)),
      votes: votes.length,
      refused, refusedWhy, orphans,
      // NOT READ: how many posts, of each kind; the fields with no link in force here.
      unread: missing.length,
      unreadKinds: { update: missing.filter((c) => c.kind === "update").length, profile: missing.filter((c) => c.kind === "profile").length,
        proposal: missing.filter((c) => c.kind === "proposal").length, vote: lostVotes.length },
      unsure,
      // COMPLETE ONLY WHEN NOTHING WAS LEFT OUT: the chain read to its head
      // (scanned), no post or receipt not read, no order not confirmed, no poll
      // counted in part, no blocks before the read that should have been in an
      // index. Anything less is said, and is not complete.
      complete: scanned && !missing.length && !unsure.length && !list2.some((p) => p.partial) && !gapBefore,
      scanned, reached, from, gapBefore, stale, indexed: listOk,
    };
  }

  /// Which of the four post formats are registered on this chain: a post in
  /// one that is not would be refused by EAS.
  async function formats(r) {
    const got = await r.calls(KIND_UIDS.map((u) => ({ to: R.SCHEMA_REGISTRY, data: SEL.getSchema + u.slice(2) })));
    const out = {};
    R.KINDS.forEach((k, i) => {
      const h = String(got[i] || "").replace(/^0x/, "");
      // (SchemaRecord) behind an offset: its uid is the first word, zero when none.
      out[k] = h.length >= 128 && /[1-9a-f]/.test(h.slice(64, 128));
    });
    return out;
  }

  // ---------------------------------------------------------------- writing
  function dataOf(kind, values) {
    if (kind === "update") return encode([T.string], values);
    if (kind === "profile") return encode([T.string, T.string, T.string], values);
    if (kind === "proposal") return encode([T.string, T.array(T.string), T.uint(64)], values);
    if (kind === "vote") return encode([T.uint(8)], values);
    throw new Error("no such kind: " + kind);
  }
  /// THE CALL A POST IS: EAS.attest, made out to the token, not revocable.
  function attestCall(kind, token, values, ref) {
    const req = [ID[kind], [lc(token), 0, false, ref || R.ZERO32, dataOf(kind, values), 0]];
    const data = SEL.attest + encode([T.tuple([T.bytesN(32), T.tuple([T.address, T.uint(64), T.bool, T.bytesN(32), T.bytes, T.uint(256)])])], [req]).slice(2);
    return { to: R.EAS, data };
  }
  async function receiptOf(r, hash) {
    for (let i = 0; i < 240; i++) {
      const rec = await r.rpc("eth_getTransactionReceipt", [hash]).catch(() => null);
      if (rec) return rec;
      await new Promise((res) => setTimeout(res, 1500));
    }
    return null;
  }
  /// SENDS ONE POST from the bar's wallet. `say(kind, text)` reports; answers
  /// true once the post is on chain.
  /// Answers the post's uid (truthy) once it is on chain, or false.
  async function send({ r, chainId, kind, token, values, ref, say }) {
    const Bar = window.CurbBar;
    const eth = Bar && Bar.wallet();
    const who = Bar && Bar.account();
    if (!eth || !who) { say("err", "Connect a wallet first."); return false; }
    const [walletChain, nodeChain] = await Promise.all([eth.request({ method: "eth_chainId" }), r.rpc("eth_chainId", [])]);
    const offChain = Bar.chainRefusal ? Bar.chainRefusal(walletChain) : null;
    if (offChain) { say("err", offChain); return false; }
    if (parseInt(walletChain, 16) !== parseInt(nodeChain, 16)) { say("err", "Your wallet is on another network than this page reads."); return false; }
    const offEndpoint = Bar.endpointRefusal ? Bar.endpointRefusal(Bar.config().rpc) : null;
    if (offEndpoint) { say("err", offEndpoint); return false; }
    const call = attestCall(kind, token, values, ref);
    try {
      await r.rpc("eth_call", [{ from: who, to: call.to, data: call.data }, "latest"]);
    } catch {
      say("err", "This post would be refused on chain. If no post was ever made on Curb on this network, its post formats may not be registered yet.");
      return false;
    }
    // CURB'S BUILDER CODE ON EVERY POST, as on every transaction the site sends
    // (builder-code.js, loaded before this file; site.spec checks each sender).
    const signed = window.CurbBuilder.attribute({ from: who, to: call.to, data: call.data });
    say("wait", "Confirm in your wallet…");
    let hash;
    try {
      hash = await eth.request({ method: "eth_sendTransaction", params: [signed] });
    } catch (e) {
      say("err", e && e.code === 4001 ? "Cancelled." : String((e && e.message) || e));
      return false;
    }
    say("wait", "Posting…");
    const rec = await receiptOf(r, hash);
    // NO RECEIPT SEEN IS NOT A FAILED POST (Codex, final review 07): it may
    // still be mined. The transaction is named, and posting again is not asked for.
    if (!rec) {
      say("wait", "Sent, not confirmed yet: no receipt for transaction " + hash + " was seen on this endpoint. Look it up in your wallet's activity before posting again - it may still go through.");
      return false;
    }
    const verdict = window.CurbTx ? window.CurbTx.receiptVerdict(rec, who) : { ok: rec.status === "0x1" };
    if (!verdict || !verdict.ok) { say("err", "The post failed on chain (transaction " + hash + ")."); return false; }
    const logs = window.CurbTx ? window.CurbTx.ownLogs(rec, who) : rec.logs || [];
    const made = logs.find((l) => lc(l.address) === EAS && Array.isArray(l.topics) && lc(l.topics[0]) === ID.attested &&
      lc(l.topics[1]) === "0x" + pad(token) && lc(l.topics[3]) === ID[kind]);
    if (!made) { say("err", "The transaction was mined but carries no post. Look it up in your wallet's activity before posting again."); return false; }
    void chainId;
    return /^0x[0-9a-f]{64}$/.test(lc(made.data)) ? lc(made.data) : true;
  }

  // ---------------------------------------------------------------- drawing
  const ICON = {
    website: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M1.8 8h12.4M8 1.8c1.9 2 1.9 10.4 0 12.4M8 1.8c-1.9 2-1.9 10.4 0 12.4" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>',
    x: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2.5 2.5h3.2l7.8 11H10.3zM13.2 2.5 9 7.3M2.8 13.5 7 8.7" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
    telegram: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M14 2.6 1.9 7.3c-.6.2-.6 1 0 1.2l3 1 1.2 3.6c.2.5.8.6 1.1.2l1.7-1.7 3 2.2c.4.3 1 .1 1.1-.4L14.9 3.4c.1-.6-.4-1-.9-.8zM5 9.4l6.6-4.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
  };
  const LABEL = { website: "Website", x: "X", telegram: "Telegram", note: "note" };
  const PARTIAL = { votes: "some votes could not be read", order: "the order of a voter's votes could not be confirmed", balances: "some balances could not be read" };
  const OTHER_SIDE = { website: "the website", x: "the X post", telegram: "the Telegram channel" };
  function linkRow(field, l, token) {
    const shown = field === "website" ? l.value.replace(/^https:\/\//, "") : "@" + l.value.split("/").pop();
    // WHAT CURB FOUND WHEN IT LAST READ THE OTHER SIDE, AND WHEN - never that
    // the creator runs it (Codex, final review, risk C).
    const day = (t) => new Date(t * 1000).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });
    const side = OTHER_SIDE[field];
    const BADGE = {
      found: ["Links back", "ok", "When Curb last read " + side + " (" + (l.at ? when(l.at) : "") + "), it showed this token's address (" + token + "). That does not prove who runs it."],
      absent: ["No link back", "", "When Curb last read " + side + " (" + (l.at ? when(l.at) : "") + "), it did not show this token's address."],
      unread: ["Not checked", "", "Curb could not read " + side + " when it last tried (" + (l.tried || l.at ? when(l.tried || l.at) : "") + "). It tries again within the hour."],
      "": ["Not checked yet", "", "Curb has not read " + side + " yet."],
    }[l.state || ""];
    const badge = el("span", { class: "cmBadge" + (BADGE[1] ? " " + BADGE[1] : ""), "data-state": l.state || "none", title: "Posted from the creator wallet. " + BADGE[2], text: BADGE[0] });
    const seen = l.state === "unread" ? l.tried || l.at : l.at;
    const checked = seen ? el("span", { class: "cmChecked", title: when(seen), text: (l.state === "unread" ? "tried " : "checked ") + day(seen) }) : null;
    const a = el("a", { class: "cmLink", href: l.value, target: "_blank", rel: "noopener noreferrer nofollow ugc" });
    a.innerHTML = ICON[field];
    a.append(el("span", { class: "cmLinkText" }, [el("b", { text: LABEL[field] }), el("span", { text: shown })]));
    return el("li", { class: "cmLinkRow", "data-field": field, "data-verified": l.verified ? "true" : "false" }, [a, el("span", { class: "cmLinkCheck" }, [badge, checked])]);
  }
  function postEl(p, chainId) {
    const meta = el("header", { class: "cmPostHead" }, [el("time", { datetime: new Date(p.time * 1000).toISOString(), text: when(p.time) }), txLink(p.tx, chainId)]);
    return el("article", { class: "cmPost", "data-uid": p.uid }, [meta, el("p", { class: "cmText", text: p.text })]);
  }
  function txLink(hash, chainId) {
    if (!/^0x[0-9a-f]{64}$/.test(hash)) return el("span");
    return chainId === 8453
      ? el("a", { class: "cmTx", href: "https://basescan.org/tx/" + hash, target: "_blank", rel: "noopener", text: "on chain ↗" })
      : el("span", { class: "cmTx", title: hash, text: "tx " + hash.slice(0, 6) + "…" + hash.slice(-4) });
  }

  /// THE TABS' CONTENT, into `panes` { community, updates, proposals }.
  /// `o`: { r, chainId, token, creator, symbol, decimals, since, useIndex,
  ///        panes, onCounts(counts) } - counts say which tabs have anything.
  function mount(o) {
    const S = { data: null, formats: null, seq: 0, mine: new Map(), msg: null };
    const account = () => lc(window.CurbBar && window.CurbBar.account());
    const isCreator = () => isAddr(o.creator) && account() === lc(o.creator);
    async function reload() {
      const seq = ++S.seq;
      try {
        const data = await load(o);
        if (seq !== S.seq) return;
        S.data = data;
        draw();
        if (isCreator() && !S.formats) {
          S.formats = await formats(o.r).catch(() => null);
          if (seq === S.seq) draw();
        }
        await readMine();
      } catch (e) {
        if (seq !== S.seq) return;
        S.data = S.data || null;
        for (const p of Object.values(o.panes)) if (p) p.replaceChildren(el("p", { class: "cmEmpty", text: "The community posts could not be read just now." }));
        console.warn("community", e);
      }
    }
    /// THE CONNECTED WALLET'S BALANCE AT EACH OPEN POLL'S SNAPSHOT, so a vote
    /// that would weigh nothing is said before it is sent.
    async function readMine() {
      const who = account();
      if (!who || !S.data) return;
      const open = S.data.polls.filter((p) => p.open);
      const got = await o.r.calls(open.map((p) => ({ to: o.token, data: SEL.balanceOf + pad(who), block: "0x" + p.snapshot.toString(16) })));
      open.forEach((p, i) => S.mine.set(p.uid + ":" + who, got[i] && /^0x[0-9a-fA-F]{64}/.test(got[i]) ? BigInt("0x" + got[i].slice(2, 66)) : null));
      drawPolls();
    }
    function counts() {
      const d = S.data;
      const profileCount = d ? Object.keys(d.profile).length : 0;
      return {
        community: !!d && (profileCount > 0 || d.posts.length > 0 || d.polls.length > 0 || isCreator()),
        updates: !!d && d.posts.length > 0,
        proposals: !!d && d.polls.length > 0,
      };
    }
    function draw() {
      drawCommunity();
      drawUpdates();
      drawPolls();
      if (o.onCounts) o.onCounts(counts());
    }
    // WHAT WAS LAST SAID STAYS SAID through the redraw a post's own reload makes.
    function say(kind, text) {
      S.said = { kind, text };
      if (!S.msg) return;
      S.msg.className = "cmMsg " + kind;
      S.msg.textContent = text;
      S.msg.hidden = false;
    }
    function notes() {
      const d = S.data;
      const out = [];
      // THE SCAN GOES FORWARD from the index's last block (sharing.js getLogs), so
      // what a cut-short read leaves out is what came AFTER the block it reached.
      if (!d.scanned) out.push(el("p", { class: "cmFine", text: "Posts after block " + d.reached.toLocaleString("en-US") + " are not read on this page yet." }));
      else if (!d.indexed) out.push(el("p", { class: "cmFine", text: "Read from the chain since block " + d.from.toLocaleString("en-US") + "." }));
      // THE INDEX'S FILE FOR THIS LAUNCH WAS MISSING OR OLDER than its list.
      if (d.gapBefore) out.push(el("p", { class: "cmFine", "data-k": "gap", text: "Curb's index for this launch could not be read just now: posts before block " + d.gapBefore.toLocaleString("en-US") + " are not shown." }));
      // WHAT COULD NOT BE READ, AND WHAT IT LEAVES OPEN.
      const u = d.unreadKinds || {};
      const bits = [];
      if (u.update) bits.push(u.update === 1 ? "an update" : u.update + " updates");
      if (u.proposal) bits.push(u.proposal === 1 ? "a poll" : u.proposal + " polls");
      if (u.vote) bits.push(u.vote === 1 ? "a vote" : u.vote + " votes");
      if (u.profile) bits.push(u.profile === 1 ? "a link post" : u.profile + " link posts");
      if (bits.length) out.push(el("p", { class: "cmMsg wait", "data-k": "unread", text: "Not read just now: " + bits.join(", ") + (u.profile ? ", so the links shown may not be the latest" : "") + ". Reload to read them again." }));
      if (d.unsure && d.unsure.length) out.push(el("p", { class: "cmMsg wait", "data-k": "unsure", text: "Which of the creator's " + d.unsure.map((f) => LABEL[f] || f).join(" and ") + " posts came last could not be read just now, so none is shown." }));
      return out;
    }

    function drawCommunity() {
      const pane = o.panes.community;
      if (!pane) return;
      const d = S.data;
      const kids = [];
      const note = d.profile.note;
      if (note) kids.push(el("section", { class: "cmNote", "data-uid": note.uid }, [el("span", { class: "cmPin", text: "Pinned by the creator · " + when(note.time) }), el("p", { class: "cmText", text: note.value })]));
      const fields = ["x", "telegram", "website"].filter((f) => d.profile[f]);
      if (fields.length) {
        kids.push(el("section", { class: "cmSection" }, [
          el("h3", { text: "Links" }),
          el("ul", { class: "cmLinks" }, fields.map((f) => linkRow(f, d.profile[f], o.token))),
          el("p", { class: "cmFine", text: "Posted from the creator wallet. \u201cLinks back\u201d means the X post, Telegram channel or website itself showed this token's address when Curb last read it, on the date beside it. It does not prove who runs it." }),
        ]));
      }
      if (d.posts.length) {
        kids.push(el("section", { class: "cmSection" }, [
          el("h3", {}, ["Latest updates", d.posts.length > 3 ? el("a", { class: "cmMore", href: "#updates", text: "All " + d.posts.length + " →" }) : null]),
          ...d.posts.slice(0, 3).map((p) => postEl(p, o.chainId)),
        ]));
      }
      const open = d.polls.filter((p) => p.open);
      if (open.length) {
        kids.push(el("section", { class: "cmSection" }, [
          el("h3", { text: open.length === 1 ? "Open poll" : "Open polls" }),
          ...open.map((p) => el("a", { class: "cmTeaser", href: "#proposals" }, [el("b", { text: p.question }), el("span", { text: "ends in " + inWords(p.ends - d.head.ts) + " · " + p.voters + (p.voters === 1 ? " voter" : " voters") + (p.partial ? " · partial count" : "") })])),
        ]));
      }
      if (!kids.length) kids.push(el("p", { class: "cmEmpty", text: "Nothing posted yet." }));
      kids.push(el("p", { class: "cmFine", text: "Chat happens on the project's own channels. Curb shows what the creator posts from the creator wallet, and nothing else." }));
      kids.push(...notes());
      if (isCreator()) kids.push(tools());
      pane.replaceChildren(...kids);
    }
    function drawUpdates() {
      const pane = o.panes.updates;
      if (!pane) return;
      const d = S.data;
      pane.replaceChildren(
        ...(d.posts.length ? d.posts.map((p) => postEl(p, o.chainId)) : [el("p", { class: "cmEmpty", text: "No updates yet." })]),
        el("p", { class: "cmFine", text: "Updates are posted from the creator wallet (" + shortAddr(o.creator) + ") and stay on chain: they cannot be edited or deleted, only followed by a new one." }),
        ...notes(),
      );
    }
    function drawPolls() {
      const pane = o.panes.proposals;
      if (!pane || !S.data) return;
      const d = S.data;
      const who = account();
      const sym = "$" + (o.symbol || "token");
      const cards = d.polls.map((p) => {
        const total = p.total;
        const mine = p.ballots.find((b) => b.voter === who);
        const held = S.mine.get(p.uid + ":" + who);
        const rows = p.choices.map((c, i) => {
          const w = p.tally[i];
          const pct = total > 0n ? Number((w * 10000n) / total) / 100 : 0;
          const btn = p.open && who && held !== undefined && held !== null && held > 0n
            ? el("button", { type: "button", class: "cmVote", "data-choice": i, "aria-label": "Vote " + c, text: mine && mine.choice === i ? "Your vote" : "Vote" })
            : null;
          if (btn) {
            if (mine && mine.choice === i) btn.disabled = true;
            btn.addEventListener("click", () => vote(p, i, btn));
          }
          const li = el("li", { class: "cmChoice" + (mine && mine.choice === i ? " mine" : ""), "data-choice": i, "data-weight": w.toString() }, [
            el("div", { class: "cmBar", style: "--w:" + pct + "%" }),
            el("span", { class: "cmChoiceText", text: c }),
            el("span", { class: "cmChoiceFig" }, [el("b", { text: pct.toFixed(pct >= 10 || pct === 0 ? 0 : 1) + "%" }), el("small", { text: units(w, o.decimals) + " " + sym })]),
            btn,
          ]);
          return li;
        });
        const state = p.open ? "Open · ends " + when(p.ends) + " (in " + inWords(p.ends - d.head.ts) + ")" : "Ended " + when(p.ends);
        // A PARTIAL COUNT IS NOT THE RESULT, and says why (Codex, final review 03, 05).
        const partial = p.partial ? el("p", { class: "cmMsg wait", "data-k": "partial", text: "Partial count, not the result: " +
          p.why.map((w) => PARTIAL[w] || w).join("; ") + " just now. Reload to count it again." }) : null;
        let you = null;
        if (p.open && who) {
          if (held === undefined) you = el("p", { class: "cmFine", text: "Reading your balance at the snapshot…" });
          else if (held === null) you = el("p", { class: "cmFine", text: "Your balance at the snapshot could not be read on this endpoint." });
          else if (held > 0n) you = el("p", { class: "cmYou", text: "You held " + units(held, o.decimals) + " " + sym + " at the snapshot: your vote weighs that much." + (mine ? " Voting again replaces your vote." : "") });
          else you = el("p", { class: "cmYou none", text: "This wallet held no " + sym + " at the snapshot, so its vote would count for nothing." });
        } else if (p.open) you = el("p", { class: "cmFine", text: "Connect a wallet that held " + sym + " at the snapshot to vote." });
        return el("article", { class: "cmPoll", "data-uid": p.uid, "data-open": p.open ? "true" : "false", "data-partial": p.partial ? "true" : "false", "data-voters": p.voters, "data-weights": JSON.stringify(p.tally.map(String)) }, [
          el("h3", { text: p.question }),
          el("p", { class: "cmMeta", text: state + " · " + p.voters + (p.voters === 1 ? " voter" : " voters") + (p.partial ? " · partial count" : "") }),
          partial,
          el("ul", { class: "cmChoices" }, rows),
          you,
          el("p", { class: "cmFine", text: "Non-binding: this poll changes nothing on chain. Each vote weighs the voter's " + sym + " balance at block " +
            p.snapshot.toLocaleString("en-US") + ", the block before the poll was posted; a voter's last vote before it ends counts. Anyone can count it again from the chain." }),
        ]);
      });
      const msg = el("p", { class: S.pollSaid ? "cmMsg " + S.pollSaid.kind : "cmMsg", "data-k": "said", hidden: !S.pollSaid, role: "status", "aria-live": "polite", text: S.pollSaid ? S.pollSaid.text : "" });
      pane.replaceChildren(...(cards.length ? cards : [el("p", { class: "cmEmpty", text: "No polls yet." })]), msg, ...notes());
      S.pollMsg = msg;
    }
    async function vote(p, choice, btn) {
      btn.disabled = true;
      const sayPoll = (kind, text) => { S.pollSaid = { kind, text }; const m = S.pollMsg; if (!m) return; m.className = "cmMsg " + kind; m.textContent = text; m.hidden = false; };
      try {
        // THE CHAIN'S TIME, JUST BEFORE SENDING (Codex, final review, risk A):
        // a tab left open past the poll's end sends no vote that would not count.
        const now = await o.r.head().catch(() => null);
        if (now && !R.isOpen(p, now.ts)) {
          sayPoll("err", "This poll ended " + when(p.ends) + ". A vote now would not count, so none was sent.");
          await reload();
          return;
        }
        const uid = await send({ r: o.r, chainId: o.chainId, kind: "vote", token: o.token, values: [choice], ref: p.uid, say: sayPoll });
        if (uid) {
          sayPoll("wait", "On chain. Reading the count again…");
          await reload();
          // COUNTED ONLY ONCE THE COUNT, READ AGAIN, HAS IT.
          const d = S.data;
          const q = d && d.polls.find((x) => x.uid === p.uid);
          const mine = q && q.ballots.find((b) => b.voter === account());
          const why = d && typeof uid === "string" ? d.refusedWhy[uid] : undefined;
          if (mine && (typeof uid !== "string" || mine.uid === uid)) sayPoll("ok", q.partial ? "Voted. Your vote is in the count, which is partial just now." : "Voted. Your vote is in the count.");
          else if (why === "after the poll ended") sayPoll("err", "Your vote was mined after the poll ended, so it does not count. It stays on chain.");
          else if (why !== undefined) sayPoll("err", "Your vote is on chain but does not count" + (why ? ": " + why : "") + ".");
          else sayPoll("wait", "Your vote is on chain; this page could not read it back yet. Reload in a moment to see it counted.");
        }
      } catch (e) {
        sayPoll("err", String((e && e.message) || e));
      } finally {
        btn.disabled = false;
      }
    }

    // ------------------------------------------------ the creator's tools
    let toolTab = "update";
    function tools() {
      const box = el("section", { class: "cmTools", "aria-label": "Post as the creator" });
      const f = S.formats;
      const tabs = el("div", { class: "cmToolTabs", role: "tablist" }, [["update", "Update"], ["links", "Links & note"], ["poll", "Poll"]].map(([k, label]) => {
        const b = el("button", { type: "button", role: "tab", "aria-selected": toolTab === k ? "true" : "false", "data-tool": k, text: label });
        b.addEventListener("click", () => { toolTab = k; S.said = null; drawCommunity(); });
        return b;
      }));
      const msg = el("p", { class: S.said ? "cmMsg " + S.said.kind : "cmMsg", hidden: !S.said, role: "status", "aria-live": "polite", text: S.said ? S.said.text : "" });
      S.msg = msg;
      const body = toolTab === "update" ? updateForm() : toolTab === "links" ? linksForm() : pollForm();
      const off = f && Object.values(f).some((x) => !x)
        ? el("p", { class: "cmMsg err", text: "Curb's post formats are not registered on this network yet, so EAS would refuse a post. Posting opens once they are." })
        : null;
      box.append(el("h3", { text: "Post as the creator" }), tabs, off, body, msg,
        el("p", { class: "cmFine", text: "Each post is a transaction from your creator wallet to the Ethereum Attestation Service on Base, for a small network fee. It stays on chain: it cannot be edited or deleted, only followed by a new one." }));
      return box;
    }
    function counter(input, max) {
      const c = el("span", { class: "cmCount", text: "0/" + max });
      const upd = () => { const n = [...input.value].length; c.textContent = n + "/" + max; c.classList.toggle("over", n > max); };
      input.addEventListener("input", upd);
      upd();
      return c;
    }
    async function post(kind, values, btn, done) {
      btn.disabled = true;
      try {
        const ok = await send({ r: o.r, chainId: o.chainId, kind, token: o.token, values, say });
        if (ok) { say("ok", "Posted. It shows here now and stays on chain."); if (done) done(); await reload(); }
      } catch (e) {
        say("err", String((e && e.message) || e));
      } finally {
        btn.disabled = false;
      }
    }
    function updateForm() {
      const ta = el("textarea", { id: "cmUpdateText", rows: 5, maxlength: R.LIMITS.update + 50, placeholder: "What's new? Plain text; links are shown as text." });
      const btn = el("button", { type: "button", class: "btn", id: "cmUpdatePost", text: "Post update" });
      btn.addEventListener("click", () => {
        const text = R.cleanText(ta.value, R.LIMITS.update);
        if (!text) { say("err", "Write up to " + R.LIMITS.update + " characters of plain text."); return; }
        post("update", [text], btn, () => { ta.value = ""; });
      });
      return el("div", { class: "cmForm" }, [el("label", { for: "cmUpdateText", text: "Update" }), ta, el("div", { class: "cmFormFoot" }, [counter(ta, R.LIMITS.update), btn])]);
    }
    function linksForm() {
      const d = S.data;
      const rows = [
        ["website", "Website", "yourproject.xyz", null],
        ["x", "X account", "@yourproject", "Link to an X post by that account that names this token's address (verifies it)"],
        ["telegram", "Telegram", "t.me/yourproject", "Optional: a post in that channel naming the address (else its description must)"],
        ["note", "Pinned note", "Shown at the top of the Community tab", null],
      ].map(([field, label, ph, proofLabel]) => {
        const cur = d.profile[field];
        const input = field === "note"
          ? el("textarea", { id: "cmField-" + field, rows: 3, placeholder: ph })
          : el("input", { id: "cmField-" + field, type: "text", placeholder: ph, autocomplete: "off", spellcheck: "false" });
        input.value = cur ? (field === "note" ? cur.value : cur.value.replace(/^https:\/\//, "")) : "";
        const proof = proofLabel ? el("input", { id: "cmProof-" + field, type: "text", placeholder: proofLabel, autocomplete: "off", spellcheck: "false" }) : null;
        if (proof && cur) proof.value = cur.proof || "";
        const btn = el("button", { type: "button", class: "btn ghost", "data-save": field, text: cur ? "Update" : "Save" });
        btn.addEventListener("click", () => {
          const n = R.normalize(field, input.value, proof ? proof.value : "");
          if (!n) { say("err", field === "x" ? "Give an X account (@name) and, to verify it, a post by that same account." : field === "telegram" ? "Give a public Telegram channel or group (t.me/name), and optionally a post in it." : field === "website" ? "Give an https website address." : "Write up to " + R.LIMITS.note + " characters."); return; }
          if (!n.value && !cur) { say("err", "Nothing to take down."); return; }
          post("profile", [field, n.value, n.proof], btn);
        });
        return el("div", { class: "cmField" }, [el("label", { for: "cmField-" + field, text: label + (cur && cur.verified ? " · links back" : "") }), input, proof, el("div", { class: "cmFormFoot" }, [field === "note" ? counter(input, R.LIMITS.note) : el("span"), btn])]);
      });
      return el("div", { class: "cmForm" }, [...rows, el("p", { class: "cmFine", text: "Save an empty field to take it down. Curb checks each link within the hour it reaches the index, and again every week." })]);
    }
    function pollForm() {
      const q = el("input", { id: "cmPollQ", type: "text", placeholder: "Question", maxlength: R.LIMITS.question + 20 });
      const box = el("div", { class: "cmPollChoices" });
      const addChoice = (v = "") => {
        if (box.children.length >= R.LIMITS.choicesMax) return;
        const i = el("input", { type: "text", class: "cmPollChoice", placeholder: "Choice " + (box.children.length + 1), maxlength: R.LIMITS.choice + 10 });
        i.value = v;
        box.append(i);
      };
      addChoice("Yes");
      addChoice("No");
      const more = el("button", { type: "button", class: "btn ghost", text: "+ Choice" });
      more.addEventListener("click", () => addChoice());
      const days = el("select", { id: "cmPollDays" }, [1, 3, 7, 14, 30].map((n) => el("option", { value: n, text: n + (n === 1 ? " day" : " days"), selected: n === 3 })));
      const btn = el("button", { type: "button", class: "btn", id: "cmPollPost", text: "Start poll" });
      btn.addEventListener("click", () => {
        const question = R.cleanText(q.value, R.LIMITS.question, false);
        const choices = [...box.querySelectorAll("input")].map((x) => R.cleanText(x.value, R.LIMITS.choice, false)).filter(Boolean);
        if (!question) { say("err", "Write a question of up to " + R.LIMITS.question + " characters."); return; }
        if (choices.length < 2 || new Set(choices.map((c) => c.toLowerCase())).size !== choices.length) { say("err", "Give two to six different choices."); return; }
        const ends = S.data.head.ts + Number(days.value) * 86400;
        post("proposal", [question, choices, ends], btn);
      });
      return el("div", { class: "cmForm" }, [
        el("label", { for: "cmPollQ", text: "Question" }), q,
        el("label", { text: "Choices" }), box,
        el("div", { class: "cmFormFoot" }, [more, el("label", { class: "cmInline" }, ["Runs for ", days]), btn]),
        el("p", { class: "cmFine", text: "Holders vote with their balance at the block before the poll is posted. The result changes nothing on chain." }),
      ]);
    }

    const off = window.CurbBar && window.CurbBar.onAccount ? window.CurbBar.onAccount(() => { if (S.data) { draw(); readMine(); } }) : null;
    reload();
    return { reload, destroy() { S.seq++; if (off) off(); }, state: () => S };
  }

  window.CurbCommunity = { ID, SEL, load, formats, attestCall, dataOf, send, mount, units, when };
})();
