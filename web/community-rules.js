// THE RULES OF A LAUNCH'S COMMUNITY POSTS (Sprint 4), in one place for the
// site (web/community.js) and for the index the data repo keeps
// (services/sharer/scripts/index-community.ts), so that both accept, refuse
// and count exactly the same things and anyone can count them again.
//
// WHERE THE POSTS ARE: on Base, as attestations of the Ethereum Attestation
// Service every OP Stack chain carries at a fixed address (EAS, below). A post
// is a transaction to EAS.attest from the poster's own wallet: the chain says
// who sent it and when, and nothing can delete it (every schema here is
// registered not revocable). No server, no key, no account: the attestation is
// the signature. Each is made out to the launch's token (its `recipient`), so
// a token's posts are one indexed log filter away.
//
//   update     a creator's announcement              "string curbUpdate"
//   profile    a link or the pinned note, by field   "string curbField,string curbValue,string curbProof"
//   proposal   a poll, non-binding                   "string curbQuestion,string[] curbChoices,uint64 curbEnds"
//   vote       a holder's choice in a poll           "uint8 curbChoice"   (refUID = the poll)
//
// WHO MAY POST WHAT. Updates, links, the note and polls: only the address the
// launch's registry record names its creator (beneficiary) now; any other
// attester's post is not shown, whatever it says. Votes: anyone, but a vote
// weighs the voter's token balance at the block before the poll was posted
// (its snapshot), so a vote without a balance there counts for nothing. A
// voter's last vote before the poll ends is the one counted.
//
// Nothing here reads the chain or the network: each function takes what was
// read and answers. Pure, so the index's tests and the site's run it as is.
(function (root) {
  "use strict";

  const EAS = "0x4200000000000000000000000000000000000021";
  const SCHEMA_REGISTRY = "0x4200000000000000000000000000000000000020";
  const SCHEMAS = {
    update: "string curbUpdate",
    profile: "string curbField,string curbValue,string curbProof",
    proposal: "string curbQuestion,string[] curbChoices,uint64 curbEnds",
    vote: "uint8 curbChoice",
  };
  const KINDS = ["update", "profile", "proposal", "vote"];
  const FIELDS = ["website", "x", "telegram", "note"];
  const LIMITS = {
    update: 1000, note: 280, url: 200, question: 200, choice: 60,
    choicesMin: 2, choicesMax: 6, minSeconds: 3600, maxSeconds: 30 * 86400,
  };
  const ZERO32 = "0x" + "0".repeat(64);

  const strip = (h) => String(h || "").replace(/^0x/, "").toLowerCase();
  const same = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();
  const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a || ""));

  // ------------------------------------------------------------- the schemas
  function utf8Hex(s) {
    return Array.from(new TextEncoder().encode(s)).map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  /// EAS's own uid of a schema: keccak256(abi.encodePacked(schema, resolver,
  /// revocable)), here with no resolver and not revocable. `keccak` takes and
  /// returns 0x hex (web/keccak.js keccak256, viem's keccak256).
  function schemaUid(schema, keccak) {
    return String(keccak("0x" + utf8Hex(schema) + "00".repeat(20) + "00")).toLowerCase();
  }
  /// The four uids, the Attested topic, and which kind each uid is.
  function ids(keccak) {
    const out = { attested: String(keccak("0x" + utf8Hex("Attested(address,address,bytes32,bytes32)"))).toLowerCase(), kindOf: {} };
    for (const k of KINDS) {
      out[k] = schemaUid(SCHEMAS[k], keccak);
      out.kindOf[out[k]] = k;
    }
    return out;
  }

  // ------------------------------------------------------------ the decoding
  // Strict: a word out of range, a length past the end or bytes that are not
  // UTF-8 throw, and the caller drops the post.
  function reader(hex) {
    const h = strip(hex);
    if (h.length % 64) throw new Error("not whole words");
    const n = h.length / 64;
    const word = (i) => {
      if (!Number.isInteger(i) || i < 0 || i >= n) throw new Error("past the end");
      return h.slice(i * 64, i * 64 + 64);
    };
    const big = (i) => BigInt("0x" + word(i));
    const small = (i, max) => {
      const v = big(i);
      if (v > BigInt(max)) throw new Error("out of range");
      return Number(v);
    };
    const bytesAt = (start) => {
      // `start` is a word index holding the length; the bytes follow.
      const len = small(start, h.length / 2);
      const from = (start + 1) * 64;
      if (from + len * 2 > h.length) throw new Error("bytes past the end");
      return h.slice(from, from + len * 2);
    };
    return { n, word, big, small, bytesAt };
  }
  function utf8(hexBytes) {
    const bytes = new Uint8Array(hexBytes.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hexBytes.slice(i * 2, i * 2 + 2), 16);
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  }
  /// THE RETURN OF EAS.getAttestation(uid): one tuple, behind an offset.
  function decodeAttestation(hex) {
    const r = reader(hex);
    const base = r.small(0, r.n * 32) / 32;
    if (!Number.isInteger(base)) throw new Error("misaligned");
    const at = (i) => base + i;
    const dataOff = r.small(at(9), r.n * 32) / 32;
    if (!Number.isInteger(dataOff)) throw new Error("misaligned");
    return {
      uid: "0x" + r.word(at(0)),
      schema: "0x" + r.word(at(1)),
      time: r.small(at(2), Number.MAX_SAFE_INTEGER),
      expirationTime: r.small(at(3), Number.MAX_SAFE_INTEGER),
      revocationTime: r.small(at(4), Number.MAX_SAFE_INTEGER),
      refUID: "0x" + r.word(at(5)),
      recipient: "0x" + r.word(at(6)).slice(24),
      attester: "0x" + r.word(at(7)).slice(24),
      revocable: r.big(at(8)) !== 0n,
      data: "0x" + r.bytesAt(base + dataOff),
    };
  }
  /// A post's own data, by its kind's schema.
  function decodeData(kind, hex) {
    const r = reader(hex);
    const str = (headWord) => {
      const off = r.small(headWord, r.n * 32) / 32;
      if (!Number.isInteger(off)) throw new Error("misaligned");
      return utf8(r.bytesAt(off));
    };
    if (kind === "update") return [str(0)];
    if (kind === "profile") return [str(0), str(1), str(2)];
    if (kind === "vote") return [r.small(0, 255)];
    if (kind === "proposal") {
      const q = str(0);
      const arr = r.small(1, r.n * 32) / 32;
      if (!Number.isInteger(arr)) throw new Error("misaligned");
      const count = r.small(arr, 64);
      const choices = [];
      for (let i = 0; i < count; i++) {
        const off = r.small(arr + 1 + i, r.n * 32) / 32;
        if (!Number.isInteger(off)) throw new Error("misaligned");
        choices.push(utf8(r.bytesAt(arr + 1 + off)));
      }
      const ends = r.small(2, Number.MAX_SAFE_INTEGER);
      return [q, choices, ends];
    }
    throw new Error("no such kind: " + kind);
  }

  // ---------------------------------------------------------- the checking
  // TEXT a person reads: trimmed, carriage returns dropped, at most `max`
  // characters (code points), and no control or direction-overriding
  // characters - those could make a post read as something it does not say.
  // Null when it is none of that.
  const BAD = /[\u0000-\u0008\u000b-\u001f\u007f‎‏‪-‮⁦-⁩]/;
  function cleanText(s, max, multiline = true) {
    if (typeof s !== "string") return null;
    const t = s.replace(/\r/g, "").trim();
    if (!t || BAD.test(t) || (!multiline && /[\n\t]/.test(t))) return null;
    if ([...t].length > max) return null;
    return t;
  }
  const NAME = { x: /^[A-Za-z0-9_]{1,15}$/, telegram: /^[A-Za-z][A-Za-z0-9_]{4,31}$/ };
  /// A LINK, AS IT IS SHOWN AND CHECKED: one spelling per account or page, so
  /// two spellings of one link are one link. Null when it is not one.
  function normalize(field, value, proof) {
    if (typeof value !== "string" || typeof proof !== "string") return null;
    const v = value.trim(), p = proof.trim();
    if (!v) return p ? null : { value: "", proof: "" }; // an empty value takes the field down
    if (field === "note") {
      const t = cleanText(v, LIMITS.note);
      return t && !p ? { value: t, proof: "" } : null;
    }
    if (v.length > LIMITS.url || p.length > LIMITS.url) return null;
    if (field === "website") {
      if (p) return null;
      let u;
      try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : "https://" + v); } catch { return null; }
      if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
      const host = u.hostname.toLowerCase();
      if (!/^[a-z0-9.-]+$/.test(host) || !host.includes(".") || /^[0-9.]+$/.test(host) || host.endsWith(".local") ||
        host === "localhost" || host.endsWith(".localhost")) return null;
      return { value: "https://" + host + (u.pathname === "/" ? "" : u.pathname) + u.search, proof: "" };
    }
    if (field === "x") {
      const m = v.match(/^@?([A-Za-z0-9_]{1,15})$/) || v.match(/^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/?$/i);
      if (!m || !NAME.x.test(m[1])) return null;
      const handle = m[1];
      let pr = "";
      if (p) {
        const q = p.match(/^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status\/(\d{1,25})\/?(?:\?.*)?$/i);
        if (!q || !same(q[1], handle)) return null;
        pr = "https://x.com/" + q[1] + "/status/" + q[2];
      }
      return { value: "https://x.com/" + handle, proof: pr };
    }
    if (field === "telegram") {
      const m = v.match(/^@([A-Za-z][A-Za-z0-9_]{4,31})$/) || v.match(/^(?:https?:\/\/)?(?:t|telegram)\.me\/([A-Za-z][A-Za-z0-9_]{4,31})\/?$/i) ||
        v.match(/^([A-Za-z][A-Za-z0-9_]{4,31})$/);
      if (!m) return null;
      const name = m[1];
      let pr = "";
      if (p) {
        const q = p.match(/^(?:https?:\/\/)?(?:t|telegram)\.me\/([A-Za-z][A-Za-z0-9_]{4,31})\/(\d{1,12})\/?$/i);
        if (!q || !same(q[1], name)) return null;
        pr = "https://t.me/" + q[1] + "/" + q[2];
      }
      return { value: "https://t.me/" + name, proof: pr };
    }
    return null;
  }

  /// IS THIS POST ONE THE PAGE SHOWS? `a` is the attestation as decoded (with
  /// its kind), `ctx` { token, creator, proposals: Map(uid -> accepted poll) }.
  /// Answers { ok: true, item } with what the page shows, or { ok: false, why }.
  function check(kind, a, values, ctx) {
    const no = (why) => ({ ok: false, why });
    if (!a || !same(a.recipient, ctx.token)) return no("made out to another token");
    if (a.revocable || a.revocationTime) return no("revocable");
    if (a.expirationTime) return no("expires");
    const byCreator = isAddr(ctx.creator) && same(a.attester, ctx.creator);
    if (kind === "update") {
      if (!byCreator) return no("not the creator");
      if (a.refUID !== ZERO32) return no("refers to another post");
      const text = cleanText(values[0], LIMITS.update);
      return text ? { ok: true, item: { text } } : no("text");
    }
    if (kind === "profile") {
      if (!byCreator) return no("not the creator");
      if (a.refUID !== ZERO32) return no("refers to another post");
      const field = values[0];
      if (!FIELDS.includes(field)) return no("no such field");
      const n = normalize(field, values[1], values[2]);
      return n ? { ok: true, item: { field, value: n.value, proof: n.proof } } : no("link");
    }
    if (kind === "proposal") {
      if (!byCreator) return no("not the creator");
      if (a.refUID !== ZERO32) return no("refers to another post");
      const question = cleanText(values[0], LIMITS.question, false);
      if (!question) return no("question");
      const raw = values[1];
      if (!Array.isArray(raw) || raw.length < LIMITS.choicesMin || raw.length > LIMITS.choicesMax) return no("choices");
      const choices = raw.map((c) => cleanText(c, LIMITS.choice, false));
      if (choices.some((c) => !c)) return no("choices");
      if (new Set(choices.map((c) => c.toLowerCase())).size !== choices.length) return no("choices repeat");
      const ends = Number(values[2]);
      if (!Number.isSafeInteger(ends) || ends < a.time + LIMITS.minSeconds || ends > a.time + LIMITS.maxSeconds) return no("ends");
      return { ok: true, item: { question, choices, ends } };
    }
    if (kind === "vote") {
      const poll = ctx.proposals && ctx.proposals.get(String(a.refUID).toLowerCase());
      if (!poll) return no("no such poll");
      const choice = Number(values[0]);
      if (!Number.isInteger(choice) || choice < 0 || choice >= poll.choices.length) return no("no such choice");
      if (a.time > poll.ends) return no("after the poll ended");
      return { ok: true, item: { proposal: String(a.refUID).toLowerCase(), voter: String(a.attester).toLowerCase(), choice } };
    }
    return no("no such kind");
  }

  // ---------------------------------------------------------- the counting
  const order = (x, y) => (x.block - y.block) || (x.index - y.index);
  /// THE LINKS AND THE NOTE IN FORCE: each field's latest post; an empty
  /// value takes the field down. `links` are accepted profile posts.
  function profileOf(links) {
    const out = {};
    for (const l of [...links].sort(order)) {
      if (l.value) out[l.field] = l;
      else delete out[l.field];
    }
    return out;
  }
  /// EACH VOTER'S LAST VOTE in a poll, from the accepted votes for it.
  function ballotsOf(votes) {
    const last = new Map();
    for (const v of [...votes].sort(order)) last.set(v.voter, v);
    return [...last.values()].sort(order);
  }
  /// THE COUNT: each choice's weight, the voters with any, the total.
  /// `weightOf(voter)` is the voter's balance at the snapshot (a bigint).
  function tally(poll, ballots, weightOf) {
    const weights = poll.choices.map(() => 0n);
    let voters = 0, total = 0n;
    for (const b of ballots) {
      const w = BigInt(weightOf(b.voter) || 0n);
      if (w <= 0n) continue;
      weights[b.choice] += w;
      total += w;
      voters++;
    }
    return { weights, voters, total };
  }
  /// The block whose balances count: the one before the poll's own.
  const snapshotOf = (poll) => poll.block - 1;
  const isOpen = (poll, now) => now <= poll.ends;

  root.CurbCommunityRules = {
    EAS, SCHEMA_REGISTRY, SCHEMAS, KINDS, FIELDS, LIMITS, ZERO32,
    schemaUid, ids, decodeAttestation, decodeData, cleanText, normalize, check,
    profileOf, ballotsOf, tally, snapshotOf, isOpen, order,
  };
})(typeof window !== "undefined" ? window : globalThis);
