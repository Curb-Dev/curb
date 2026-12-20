// "DESCRIBE YOUR LAUNCH" (Sprint 5, decision K4): a sentence such as
//   NEURON, paired with VIRTUAL, 2% tax, holder sharing
// read by RULES - no model, nothing sent anywhere - into the choices of the
// create form a prefilled link may fill (prefill.js KEYS: name, symbol, tax,
// who earns) and the paired asset. app.js writes each one as typing would and
// checks it with prefill.js's own rule for that field; the person sees every
// field and signs in their own wallet.
//
// NEVER FILLED FROM A DESCRIPTION, whatever it says: the creator wallet, the
// dev buy, any recipient, slippage, the description, the links, the image.
// This file has no way to: parse() returns the five keys and nothing else;
// what the sentence asked for beyond them is only named back to the person.
//
// PURE, NO DOM: services/sharer/test/site-describe.test.ts runs it on its own.
(function (root) {
  "use strict";

  /// What a sentence may name, as the form calls it.
  const FILLS = ["name", "symbol", "asset", "tax", "earn"];
  /// What a sentence may ask for and never gets, by the words it uses.
  const NEVER = [
    ["the creator wallet", /\b(?:creator\s+wallet|wallet|beneficiary|recipient|pay(?:out)?s?\s+to|send\s+(?:the\s+)?(?:fees?|tax|it)\s+to)\b|0x[0-9a-f]{40}/i],
    ["the dev buy", /\b(?:dev[\s-]*buy|first\s+buy|initial\s+buy|buy\s+(?:the\s+)?first|i(?:'ll|\s+will)\s+buy|snipe)\b/i],
    ["slippage", /\bslippage\b/i],
    ["the description, links or image", /\b(?:description|website|twitter|telegram|logo|image|https?:\/\/|www\.)/i],
  ];
  const WORD = "[A-Za-z][A-Za-z0-9]*";

  /// The assets a sentence can name: each { symbol, factory, display, kind },
  /// matched by its symbol, its display name, and a few names people use.
  function aliases(a) {
    const out = new Set([a.symbol, a.display].filter(Boolean).map((s) => s.toLowerCase()));
    if (/^weth$/i.test(a.symbol)) ["eth", "ether", "ethereum", "weth"].forEach((x) => out.add(x));
    if (/^cbbtc$/i.test(a.symbol)) ["btc", "bitcoin"].forEach((x) => out.add(x));
    if (/^usdc$/i.test(a.symbol)) ["usd", "dollars"].forEach((x) => out.add(x));
    // A TOKENIZED STOCK BY ITS TICKER TOO: NVDAc is "NVDA".
    if (a.kind === "stock" && /c$/.test(a.symbol)) out.add(a.symbol.slice(0, -1).toLowerCase());
    return out;
  }
  function assetNamed(word, assets) {
    const w = String(word || "").replace(/^\$/, "").toLowerCase();
    return assets.find((a) => aliases(a).has(w)) || null;
  }
  const title = (s) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

  /// A NUMBER AS WRITTEN, WHOLE: never the tail of a longer one ("102" is not
  /// "02", "2.999" not "2.99"), with any sign before it and any second
  /// separator kept, so that what is not a rate can be said to be one.
  const NUM = "(?<![\\w.,])([+\\-\u2212]?\\d+(?:[.,]\\d+)*)(?![\\w.,]*\\d)";
  /// A RATE THE FORM COULD TAKE AS WRITTEN: digits, at most two decimals, no sign.
  const RATE = /^\d{1,3}(?:\.\d{1,2})?$/;
  /// THE TAX, SAID AS THE TAX: "2% tax", "2.5% creator tax", "a 1.5% fee",
  /// "tax of 3%", "tax: 2%", "fee 2%".
  const TAX_AFTER = new RegExp(NUM + "\\s*%\\s*(?:creator\\s+)?(?:tax|fee)\\b", "gi");
  /// Before the number, a "%" or nothing that reads as a unit: "fee 2 ETH" is
  /// not a 2% fee.
  const TAX_BEFORE = new RegExp("\\b(?:creator\\s+)?(?:tax|fee)\\s*(?:rate\\s*)?(?:of|is|at|=|:)?\\s*" + NUM + "(?:\\s*%|(?!\\s*[A-Za-z$\u20ac\u00a3]))", "gi");
  const ANY_PCT = new RegExp(NUM + "\\s*%", "g");
  /// A percentage said for something else: what it was said for, by the word
  /// beside it (before it, or straight after it).
  const OTHER = /(buy|dev|snipe|supply|slippage)\W*(?:\w+\W+){0,2}$/i;
  const OTHER_AFTER = /^\s*(?:of\s+(?:the\s+)?(supply)|(slippage)|(dev)\b|(?:initial\s+|first\s+)?(buy))/i;
  const FOR = { buy: "the dev buy", dev: "the dev buy", snipe: "the dev buy", supply: "a share of the supply", slippage: "slippage" };

  /// THE SENTENCE, READ. Returns { values, filled, never, unknownAsset,
  /// skipped } - values holds only keys of FILLS; app.js checks each before it
  /// writes it. skipped: each percentage not taken as the tax, { said, why }.
  function parse(text, assets) {
    const out = { values: {}, filled: [], never: [], unknownAsset: "", skipped: [] };
    const t = String(text || "").replace(/\s+/g, " ").trim().slice(0, 500);
    if (!t) return out;
    for (const [label, re] of NEVER) if (re.test(t)) out.never.push(label);
    const list = Array.isArray(assets) ? assets : [];

    // THE PAIRED ASSET: "paired with X", "on X", "X pair", "/X" - only an
    // asset the form offers; a named one it does not is said back.
    let asset = null;
    const pairRe = new RegExp("\\b(?:paired|pair|pairing|quoted|backed)\\s+(?:with|against|to|in|on|by)?\\s*\\$?(" + WORD + ")", "i");
    const m1 = t.match(pairRe);
    if (m1) {
      asset = assetNamed(m1[1], list);
      if (!asset) out.unknownAsset = m1[1];
    }
    if (!asset) {
      const m2 = t.match(new RegExp("(?:\\b(?:on|with|against|vs\\.?|in)\\s+|\\/\\s*)\\$?(" + WORD + ")(?:\\s+pair)?\\b", "gi")) || [];
      for (const s of m2) {
        const w = s.replace(/^(?:on|with|against|vs\.?|in)\s+|^\/\s*/i, "").replace(/\s+pair$/i, "");
        const a = assetNamed(w, list);
        if (a) { asset = a; out.unknownAsset = ""; break; }
      }
      const m3 = t.match(new RegExp("\\$?(" + WORD + ")\\s+pair\\b", "i"));
      if (!asset && m3) asset = assetNamed(m3[1], list);
    }
    if (asset) { out.values.asset = asset.symbol; out.values.factory = asset.factory; }

    // THE TAX, A PERMANENT TERM OF THE LAUNCH: only a percentage the sentence
    // says is the tax, read whole. One said for something else, one the form
    // could not take as written, or two different taxes fill nothing - the
    // form keeps the tax it had - and each is named back (Codex, final review
    // 01: "2% initial buy", "102% tax", "-2% tax" and "tax 2.999%" each became
    // a 2% or 2.99% tax).
    const said = [];
    for (const re of [TAX_AFTER, TAX_BEFORE]) {
      for (const m of t.matchAll(re)) {
        const at = m.index + m[0].indexOf(m[1]);
        if (!said.some((x) => x.at === at)) said.push({ at, num: m[1] });
      }
    }
    said.sort((a, b) => a.at - b.at);
    const asPct = (n) => n.replace(/\u2212/g, "-") + "%";
    const rates = said.filter((x) => RATE.test(x.num));
    const skip = [];
    for (const x of said) if (!RATE.test(x.num)) skip.push({ at: x.at, said: asPct(x.num), why: "not a rate as written" });
    const distinct = [...new Set(rates.map((x) => String(Number(x.num))))];
    if (distinct.length === 1) out.values.tax = distinct[0];
    else if (distinct.length > 1) for (const x of rates) skip.push({ at: x.at, said: asPct(x.num), why: "more than one tax said" });
    // ANY OTHER PERCENTAGE IS NOT THE TAX, and is said back with what it was
    // said for: a dev buy's, slippage's, a snipe's, a share of the supply - or
    // nothing the sentence says.
    for (const m of t.matchAll(ANY_PCT)) {
      if (said.some((x) => x.at === m.index)) continue;
      const b = OTHER.exec(t.slice(Math.max(0, m.index - 24), m.index));
      const a = OTHER_AFTER.exec(t.slice(m.index + m[0].length));
      const word = ((a && (a[1] || a[2] || a[3] || a[4])) || (b && b[1]) || "").toLowerCase();
      skip.push({ at: m.index, said: asPct(m[1]), why: word ? "said for " + FOR[word] : "not said to be the tax" });
    }
    out.skipped = skip.sort((a, b) => a.at - b.at).map(({ said: x, why }) => ({ said: x, why }));

    // WHO EARNS IT: the holders, or the creator.
    if (/\bno\s+holder\s+(?:fee\s+)?sharing\b|\bwithout\s+holder\s+sharing\b|\b(?:i|me|creator)\s+(?:earn|keep|get)s?\b|\bto\s+me\b/i.test(t)) out.values.earn = "you";
    else if (/\bholders?\s+(?:fee\s+)?shar(?:ing|e)\b|\bshared?\s+with\s+(?:the\s+|my\s+)?holders\b|\bshar(?:e|ing)\s+(?:the\s+)?(?:fees?|tax(?:es)?|revenue|earnings)\s+with\s+(?:the\s+|my\s+)?holders\b|\bholders\s+(?:earn|get|receive)\b|\bfor\s+(?:the\s+)?holders\b/i.test(t)) out.values.earn = "holders";

    // THE NAME AND THE SYMBOL: said ("named Moon Cat", "ticker MCAT", "$MCAT",
    // "Moon Cat (MCAT)"), or the sentence's first words before a comma.
    const named = t.match(/\b(?:named|called|name\s*[:=]?)\s+["“']?([A-Za-z0-9][A-Za-z0-9 .'&!?+#-]{0,40}?)["”']?(?=\s*(?:,|;|\.|\(|$|\b(?:with|paired|ticker|symbol|on|and)\b))/i);
    if (named) out.values.name = named[1].trim();
    const sym = t.match(/\b(?:ticker|symbol)\s*[:=]?\s*\$?([A-Za-z0-9]{1,10})\b/i) ||
      [...t.matchAll(/\$([A-Za-z][A-Za-z0-9]{0,9})\b/g)].find((m) => !assetNamed(m[1], list));
    if (sym) out.values.symbol = sym[1].toUpperCase();
    const paren = t.match(/^([A-Za-z0-9][A-Za-z0-9 .'&!?+#-]{0,40}?)\s*\(\s*\$?([A-Za-z0-9]{1,10})\s*\)/);
    if (paren) {
      if (!out.values.name) out.values.name = paren[1].trim();
      if (!out.values.symbol) out.values.symbol = paren[2].toUpperCase();
    }
    // THE FIRST WORDS ARE A NAME ONLY BEFORE A COMMA: "to the moon" alone is no name.
    if (!out.values.name && !out.values.symbol && /[,;]/.test(t)) {
      const first = t.split(/[,;]/)[0].trim().replace(/^(?:launch|create|make)\s+(?:a\s+)?(?:token\s+)?/i, "");
      const looksLikeClause = /%|\b(?:paired|pair|tax|fee|holders?|sharing|ticker|symbol)\b/i.test(first) || assetNamed(first, list);
      if (first && !looksLikeClause) {
        if (/^[A-Z0-9]{2,10}$/.test(first)) { out.values.symbol = first; out.values.name = title(first); }
        else if (/^[A-Za-z0-9][A-Za-z0-9 .'&!?+#-]{0,31}$/.test(first) && first.split(" ").length <= 4) out.values.name = first;
      }
    }
    if (out.values.name && !out.values.symbol && /^[A-Za-z0-9]{2,10}$/.test(out.values.name) && out.values.name === out.values.name.toUpperCase()) out.values.symbol = out.values.name;
    for (const k of FILLS) if (out.values[k] !== undefined) out.filled.push(k);
    return out;
  }

  /// "ASK YOUR AI" (S5.2): a prompt to paste into an assistant of the
  /// person's choosing, which reads the site's guide for agents and answers
  /// with a prefilled link - never with anything to sign.
  function prompt(site, assets) {
    const base = String(site || "https://curbfun.xyz").replace(/\/+$/, "");
    const names = (assets || []).map((a) => a.display || a.symbol).join(", ");
    return [
      "Help me launch a token on Curb (" + base + "), a token launchpad on Base.",
      "First read " + base + "/agents/curb.md - it says how Curb works and how to build a prefilled launch link.",
      "Ask me what the token is for, then suggest a name (up to 32 characters), a symbol (up to 10 letters or digits),",
      "the asset to pair it with" + (names ? " (one of: " + names + ")" : "") + ", a creator tax within the range curb.md gives,",
      "and whether the tax should go to me or be shared with the holders.",
      "Answer with a link of the form " + base + "/launchpad?factory=...&name=...&symbol=...&tax=...&earn=you|holders, using only the factory curb.md lists for that asset.",
      "Never ask for my seed phrase, private key or wallet address, and never suggest a dev buy: I check every field on the form and sign in my own wallet.",
    ].join("\n");
  }

  root.CurbDescribe = { FILLS, NEVER, parse, prompt, aliases };
})(typeof window !== "undefined" ? window : globalThis);
