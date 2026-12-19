// CURB SDK - read Curb's launches on Base, and link to them. One file, no
// dependencies, for a browser page or Node 18+.
//
//   <script src="https://curbfun.xyz/curb-sdk.js"
//           integrity="sha256-(the hash the docs publish)" crossorigin="anonymous"></script>
//   const curb = CurbSDK.connect({ rpc: "https://your-base-endpoint" });
//   const { launches } = await curb.launches({ start: 0, count: 20 });
//   const m = await curb.market(launches[0].token);   // price and market cap
//
//   // Node: const CurbSDK = require("./curb-sdk.js");
//
// READ ONLY, BY CONSTRUCTION. It asks the endpoint for three methods and no
// other - eth_chainId, eth_blockNumber and eth_call - and it has no code that
// signs, sends or asks a wallet for anything. A link it builds opens Curb's
// own page, where the person checks every field and signs in their own wallet.
//
// THE ADDRESSES are Curb's on Base (https://curbfun.xyz/agents/deployment.json
// publishes the same). connect() takes others only for a test deployment.
// Amounts are BigInt, in the token's or the asset's smallest unit.
(function (root) {
  "use strict";

  const VERSION = "1.0.0";
  const BASE = Object.freeze({
    chainId: 8453,
    site: "https://curbfun.xyz",
    registry: "0x86e9a01f3959a96469051ae1a73d5c09b0bac110",
    lens: "0xe6f85a3e97dd2f1a58acba7a68a663e1f66c52c8",
    // Uniswap v4's StateView on Base: a graduated launch's pool price.
    stateView: "0xa3c0c9b65bad0b08107aa264b0f3db444b867a71",
  });
  /// The create form's limits (web/app.js), which a launch link must keep.
  const LIMITS = Object.freeze({ nameMax: 32, symbolMax: 10, taxMinBps: 100, taxMaxBps: 500 });
  const STATUS = ["notFound", "selling", "waiting", "graduated"];
  /// Four-byte selectors, worked out once (keccak-256 of the signature).
  const SEL = Object.freeze({
    launchCount: "0x27cca59f",   // launchCount()                  registry
    launchState: "0x3cb24365",   // launchState(address)           lens
    launchPage: "0xb55ab098",    // launchPage(uint256,uint256)    lens
    name: "0x06fdde03",          // name()
    symbol: "0x95d89b41",        // symbol()
    decimals: "0x313ce567",      // decimals()
    balanceOf: "0x70a08231",     // balanceOf(address)
    tokenURI: "0x3c130d90",      // tokenURI()
    getSlot0: "0xc815641c",      // getSlot0(bytes32)              StateView
  });
  const READS = Object.freeze(["eth_chainId", "eth_blockNumber", "eth_call"]);
  const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
  const PAGE_MAX = 50;
  /// launchState's record: sixteen static words (agents/deployment.json readAbi).
  const VIEW_WORDS = 16;

  // ------------------------------------------------------------ keccak-256
  /// KECCAK-256 as the chain uses it (padding 0x01, not SHA3's 0x06), over
  /// BigInt lanes: short to read, and fast enough for the one hash it is for -
  /// a graduated launch's pool id, keccak256(abi.encode(PoolKey)). Hex in, hex
  /// out. A test holds it to the site's keccak.js.
  const M64 = (1n << 64n) - 1n;
  const RC = [0x1n, 0x8082n, 0x800000000000808an, 0x8000000080008000n, 0x808bn, 0x80000001n, 0x8000000080008081n,
    0x8000000000008009n, 0x8an, 0x88n, 0x80008009n, 0x8000000an, 0x8000808bn, 0x800000000000008bn, 0x8000000000008089n,
    0x8000000000008003n, 0x8000000000008002n, 0x8000000000000080n, 0x800an, 0x800000008000000an, 0x8000000080008081n,
    0x8000000000008080n, 0x80000001n, 0x8000000080008008n];
  /// Rotation of lane (x, y), as ROT[x][y].
  const ROT = [[0, 36, 3, 41, 18], [1, 44, 10, 45, 2], [62, 6, 43, 15, 61], [28, 55, 25, 21, 56], [27, 20, 39, 8, 14]];
  const rotl = (v, n) => (n === 0 ? v : ((v << BigInt(n)) | (v >> BigInt(64 - n))) & M64);
  function permute(A) {
    for (let round = 0; round < 24; round++) {
      const C = [0, 1, 2, 3, 4].map((x) => A[x] ^ A[x + 5] ^ A[x + 10] ^ A[x + 15] ^ A[x + 20]);
      for (let x = 0; x < 5; x++) {
        const D = C[(x + 4) % 5] ^ rotl(C[(x + 1) % 5], 1);
        for (let y = 0; y < 25; y += 5) A[y + x] ^= D;
      }
      const B = new Array(25);
      for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) B[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(A[x + 5 * y], ROT[x][y]);
      for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) A[x + 5 * y] = B[x + 5 * y] ^ (~B[((x + 1) % 5) + 5 * y] & M64 & B[((x + 2) % 5) + 5 * y]);
      A[0] ^= RC[round];
    }
  }
  function keccak256(hex) {
    const h = String(hex || "").replace(/^0x/, "");
    if (h.length % 2 || /[^0-9a-fA-F]/.test(h)) throw new Error("CurbSDK: keccak256 takes hex bytes");
    const RATE = 136;
    const n = h.length / 2;
    const bytes = new Uint8Array(Math.ceil((n + 1) / RATE) * RATE);
    for (let i = 0; i < n; i++) bytes[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
    bytes[n] ^= 0x01;
    bytes[bytes.length - 1] ^= 0x80;
    const A = new Array(25).fill(0n);
    for (let off = 0; off < bytes.length; off += RATE) {
      for (let l = 0; l < RATE / 8; l++) {
        let v = 0n;
        for (let b = 7; b >= 0; b--) v = (v << 8n) | BigInt(bytes[off + l * 8 + b]);
        A[l] ^= v;
      }
      permute(A);
    }
    let out = "";
    for (let l = 0; l < 4; l++) for (let b = 0; b < 8; b++) out += Number((A[l] >> BigInt(8 * b)) & 0xffn).toString(16).padStart(2, "0");
    return "0x" + out;
  }

  // ------------------------------------------------------------ encoding
  const isAddress = (a) => ADDRESS.test(String(a || ""));
  const lower = (a) => String(a).toLowerCase();
  function need(a, what) {
    if (!isAddress(a)) throw new Error("CurbSDK: " + what + " is not an address: " + String(a));
    return lower(a);
  }
  const word = (n) => BigInt(n).toString(16).padStart(64, "0");
  const addrWord = (a) => lower(a).slice(2).padStart(64, "0");
  function wordsOf(hex) {
    const h = String(hex || "").replace(/^0x/, "");
    const out = [];
    for (let i = 0; i + 64 <= h.length; i += 64) out.push(BigInt("0x" + h.slice(i, i + 64)));
    return out;
  }
  const addressOf = (w) => "0x" + w.toString(16).padStart(64, "0").slice(24);
  const int24 = (w) => { const v = Number(w & 0xffffffn); return v >= 0x800000 ? v - 0x1000000 : v; };
  const intWord = (n) => (BigInt(n) < 0n ? (1n << 256n) + BigInt(n) : BigInt(n)).toString(16).padStart(64, "0");
  /// A v4 POOL'S ID: keccak256(abi.encode(currency0, currency1, fee, tickSpacing, hooks)).
  const poolIdOf = (k) => keccak256(addrWord(k.currency0) + addrWord(k.currency1) + word(k.fee) + intWord(k.tickSpacing) + addrWord(k.hooks));
  /// A whole-unit number from smallest units, for display: exact enough to
  /// show, never used to send anything.
  const toFloat = (raw, dec) => Number(raw) / 10 ** dec;
  /// An ABI string answer, or a bytes32 one (an old token's name), as text.
  function textOf(hex) {
    const h = String(hex || "").replace(/^0x/, "");
    if (h.length < 64) return "";
    let bytes;
    if (h.length >= 128 && BigInt("0x" + h.slice(0, 64)) === 32n) {
      const n = Number(BigInt("0x" + h.slice(64, 128)));
      if (n > 4096 || 128 + n * 2 > h.length) return "";
      bytes = h.slice(128, 128 + n * 2);
    } else {
      bytes = h.slice(0, 64).replace(/(00)+$/, "");
    }
    const arr = new Uint8Array(bytes.length / 2);
    for (let i = 0; i < arr.length; i++) arr[i] = parseInt(bytes.slice(i * 2, i * 2 + 2), 16);
    try { return new TextDecoder("utf-8", { fatal: true }).decode(arr); } catch { return ""; }
  }
  function view(w, token) {
    const status = Number(w[0]);
    const threshold = w[7];
    return {
      token,
      status,
      statusName: STATUS[status] || "unknown",
      curve: addressOf(w[1]),
      quoteToken: addressOf(w[2]),
      creator: addressOf(w[3]),
      quoteReserve: w[4],
      tokenReserve: w[5],
      raised: w[6],
      graduationThreshold: threshold,
      totalSupply: w[8],
      // HOW FAR THE CURVE IS TO GRADUATING, in hundredths of a percent.
      progressBps: status === 3 ? 10000 : threshold > 0n ? Math.min(10000, Number((w[6] * 10000n) / threshold)) : 0,
      pool: { currency0: addressOf(w[9]), currency1: addressOf(w[10]), fee: Number(w[11]), tickSpacing: int24(w[12]), hooks: addressOf(w[13]) },
      launchedAt: Number(w[14]),
      holderDistributor: addressOf(w[15]),
    };
  }

  // ------------------------------------------------------- launch links
  // THE SITE'S RULES FOR A PREFILLED LINK (web/prefill.js), copied so this
  // file needs nothing else; services/sharer/test/site-sdk.test.ts holds the
  // two to the same answers.
  const NAME_CHARS = /^(?:(?=\p{L})\p{Script=Latin}|[0-9 .,'&!?()+#-])+$/u;
  const WEB_DOT = /[\p{L}\p{N}]\.\p{L}{2,}/u;
  const WEB_SPELLED = /[\p{L}\p{N}](?:\s+\.\s*|\s*[(\[{<]\s*(?:\.|dot)\s*[)\]}>]\s*|[\s-]+dot[\s-]+)\p{L}{2,6}(?!\p{L})/iu;
  const WEB_SPACED = /[\p{L}\p{N}]\.\s+\p{Ll}{2,6}(?!\p{L})/u;
  const TAX_TEXT = /^(0|[1-9][0-9]{0,2})(\.[0-9]{1,2})?$/;
  function checkField(key, v) {
    if (key === "name") {
      if (v.length < 1 || v.length > LIMITS.nameMax || /^ | $/.test(v)) return null;
      const looks = v.normalize("NFKC");
      if (WEB_DOT.test(looks) || WEB_SPELLED.test(looks) || WEB_SPACED.test(looks)) return null;
      return NAME_CHARS.test(v) ? v : null;
    }
    if (key === "symbol") return new RegExp("^[A-Za-z0-9]{1," + LIMITS.symbolMax + "}$").test(v) ? v : null;
    if (key === "tax") {
      const m = TAX_TEXT.exec(v);
      if (!m) return null;
      const bps = Number(m[1]) * 100 + Number(((m[2] || ".").slice(1) + "00").slice(0, 2));
      return bps >= LIMITS.taxMinBps && bps <= LIMITS.taxMaxBps ? v : null;
    }
    if (key === "earn") return v === "you" || v === "holders" ? v : null;
    return null;
  }
  /// A LINK THAT OPENS CURB'S CREATE FORM WITH THESE CHOICES FILLED IN:
  /// { factory, name, symbol, tax ("2" or "2.5", percent), earn ("you" or
  /// "holders") }. A value that breaks the site's rule is left out and named
  /// in `left`. Never a wallet, a dev buy, a recipient or slippage: there is
  /// no key for them. The site fills the form only from a factory it lists.
  function launchLink(v, site) {
    const src = v || {};
    const q = new URLSearchParams();
    const written = [], left = [];
    const given = (x) => x !== undefined && x !== null && String(x) !== "";
    if (given(src.factory)) {
      if (isAddress(src.factory)) { q.set("factory", String(src.factory)); written.push("factory"); } else left.push("factory");
    }
    for (const k of ["name", "symbol", "tax", "earn"]) {
      if (!given(src[k])) continue;
      const val = checkField(k, String(src[k]));
      if (val === null) { left.push(k); continue; }
      q.set(k, val);
      written.push(k);
    }
    const s = q.toString();
    return { url: String(site || BASE.site).replace(/\/+$/, "") + "/launchpad" + (s ? "?" + s : ""), written, left };
  }
  const escapeAttr = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

  // ------------------------------------------------------------ connect
  /// A READER FOR ONE ENDPOINT. o: { rpc (required), fetch?, chainId?,
  /// registry?, lens?, site? } - the last four only for a test deployment.
  function connect(o) {
    const opt = o || {};
    if (!/^https?:\/\//.test(String(opt.rpc || ""))) throw new Error("CurbSDK: connect({ rpc }) needs an http(s) JSON-RPC endpoint");
    const doFetch = opt.fetch || (typeof fetch === "function" ? fetch.bind(root) : null);
    if (!doFetch) throw new Error("CurbSDK: no fetch here (Node 18+ or a browser)");
    const D = {
      rpc: String(opt.rpc),
      chainId: Number(opt.chainId || BASE.chainId),
      site: String(opt.site || BASE.site).replace(/\/+$/, ""),
      registry: need(opt.registry || BASE.registry, "registry"),
      lens: need(opt.lens || BASE.lens, "lens"),
      stateView: need(opt.stateView || BASE.stateView, "stateView"),
    };
    let id = 0;
    async function rpc(method, params) {
      if (!READS.includes(method)) throw new Error("CurbSDK: " + method + " is not a read this SDK makes");
      const res = await doFetch(D.rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
      if (!res.ok) throw new Error("CurbSDK: the endpoint answered HTTP " + res.status);
      const body = await res.json();
      if (body.error) throw new Error("CurbSDK: " + (body.error.message || "the endpoint refused the read"));
      return body.result;
    }
    // THE CHAIN IS ASKED ONCE, before the first read: an endpoint for another
    // chain would answer with another chain's contracts.
    let chainChecked = null;
    function onChain() {
      if (!chainChecked) {
        chainChecked = rpc("eth_chainId", []).then((c) => {
          if (parseInt(c, 16) !== D.chainId) throw new Error("CurbSDK: the endpoint serves chain " + parseInt(c, 16) + ", not " + D.chainId);
        });
        chainChecked.catch(() => { chainChecked = null; });
      }
      return chainChecked;
    }
    async function call(to, data) {
      await onChain();
      return rpc("eth_call", [{ to, data }, "latest"]);
    }
    async function launchCount() {
      return Number(wordsOf(await call(D.registry, SEL.launchCount))[0] || 0n);
    }
    /// A PAGE OF LAUNCHES, oldest first: { total, launches[] }.
    async function launches(q) {
      const start = Math.max(0, Math.floor(Number((q && q.start) || 0)));
      const want = Math.min(PAGE_MAX, Math.max(1, Math.floor(Number((q && q.count) || 20))));
      const total = await launchCount();
      const count = Math.min(want, Math.max(0, total - start));
      if (!count) return { total, launches: [] };
      const w = wordsOf(await call(D.lens, SEL.launchPage + word(start) + word(count)));
      const at = Number(w[0]) / 32, viewsAt = Number(w[1]) / 32;
      const n = Number(w[at]), m = Number(w[viewsAt]);
      if (n !== m || w.length < viewsAt + 1 + m * VIEW_WORDS) throw new Error("CurbSDK: the lens answered a page this SDK cannot read");
      const out = [];
      for (let i = 0; i < n; i++) {
        const token = addressOf(w[at + 1 + i]);
        out.push(view(w.slice(viewsAt + 1 + i * VIEW_WORDS, viewsAt + 1 + (i + 1) * VIEW_WORDS), token));
      }
      return { total, launches: out };
    }
    /// ONE LAUNCH, with its name and symbol. null when the registry has no such launch.
    async function launch(token) {
      const t = need(token, "token");
      const w = wordsOf(await call(D.lens, SEL.launchState + addrWord(t)));
      if (w.length < VIEW_WORDS || Number(w[0]) === 0) return null;
      const [name, symbol, uri] = await Promise.all([
        call(t, SEL.name).then(textOf, () => ""), call(t, SEL.symbol).then(textOf, () => ""), call(t, SEL.tokenURI).then(textOf, () => ""),
      ]);
      // THE NAME, SYMBOL AND tokenURI ARE THE CREATOR'S TEXT: shown as text, never as markup.
      return Object.assign(view(w, t), { name, symbol, tokenURI: uri, url: tokenUrl(t) });
    }
    /// ANY TOKEN'S NAME, SYMBOL AND DECIMALS (a launch's paired asset, say).
    async function tokenInfo(token) {
      const t = need(token, "token");
      const [name, symbol, decimals] = await Promise.all([
        call(t, SEL.name).then(textOf, () => ""), call(t, SEL.symbol).then(textOf, () => ""),
        call(t, SEL.decimals).then((h) => Number(wordsOf(h)[0] || 0n), () => null),
      ]);
      return { token: t, name, symbol, decimals };
    }
    /// A LAUNCH'S PRICE AND MARKET CAP, in its paired asset's whole units:
    /// { token, statusName, quote: { token, symbol, decimals }, price,
    /// marketCap, source }. On its curve (selling or waiting): the curve's
    /// price, quoteReserve / tokenReserve, and that times the supply.
    /// Graduated: its Uniswap v4 pool's price (StateView getSlot0) - the
    /// curve's last price is never a stand-in. price and marketCap are null,
    /// and source says why, where the chain gives no price. Numbers, for
    /// showing; amounts to send are never worked out from them. Pass a launch
    /// already read as `known` to skip reading it again. null: no such launch.
    async function market(token, known) {
      const t = need(token, "token");
      const v = known && lower(known.token) === t && known.status !== undefined ? known : await launch(t);
      if (!v) return null;
      const out = { token: t, statusName: v.statusName, quote: null, price: null, marketCap: null, source: "" };
      const td = await call(t, SEL.decimals).then((h) => { const w = wordsOf(h); return w.length === 1 && w[0] <= 36n ? Number(w[0]) : null; }, () => null);
      const info = async (a) => (/^0x0{40}$/.test(a) ? { token: a, symbol: "ETH", decimals: 18 } : tokenInfo(a));
      if (v.status === 1 || v.status === 2) {
        out.quote = await info(v.quoteToken);
        const qd = out.quote.decimals;
        if (td === null || !Number.isInteger(qd) || v.tokenReserve === 0n) { out.source = "unpriced"; return out; }
        out.source = "curve";
        out.price = toFloat(v.quoteReserve, qd) / toFloat(v.tokenReserve, td);
        out.marketCap = toFloat((v.quoteReserve * v.totalSupply) / v.tokenReserve, qd);
        return out;
      }
      if (v.status === 3) {
        const k = v.pool;
        const tokenIs0 = lower(k.currency0) === t;
        if (!tokenIs0 && lower(k.currency1) !== t) { out.source = "unpriced"; return out; }
        out.quote = await info(lower(tokenIs0 ? k.currency1 : k.currency0));
        const qd = out.quote.decimals;
        const w = wordsOf(await call(D.stateView, SEL.getSlot0 + poolIdOf(k).slice(2)).catch(() => "0x"));
        const sqrt = w.length ? w[0] : 0n;
        if (td === null || !Number.isInteger(qd) || sqrt === 0n) { out.source = "unpriced"; return out; }
        const r = (Number(sqrt) / 2 ** 96) ** 2;   // currency1's smallest units per currency0's
        out.source = "pool";
        out.price = (tokenIs0 ? r : 1 / r) * 10 ** (td - qd);
        out.marketCap = out.price * toFloat(v.totalSupply, td);
        return out;
      }
      out.source = "unpriced";
      return out;
    }
    async function balanceOf(token, holder) {
      return wordsOf(await call(need(token, "token"), SEL.balanceOf + addrWord(need(holder, "holder"))))[0] || 0n;
    }
    async function blockNumber() {
      await onChain();
      return parseInt(await rpc("eth_blockNumber", []), 16);
    }
    // THE SITE'S PUBLIC DATA FILES (docs: "Data files"), read as JSON.
    async function file(path) {
      const res = await doFetch(D.site + "/sharing/" + D.chainId + "/" + path);
      if (!res.ok) throw new Error("CurbSDK: " + path + " answered HTTP " + res.status);
      return res.json();
    }
    const tokenUrl = (token) => D.site + "/token/" + need(token, "token");
    return Object.freeze({
      deployment: Object.freeze(Object.assign({}, D)),
      launchCount, launches, launch, market, tokenInfo, balanceOf, blockNumber,
      stats: () => file("stats.json"),
      launchesFile: () => file("launches.json"),
      history: (token) => file("history/" + need(token, "token") + ".json"),
      communities: () => file("communities.json"),
      tokenUrl,
      /// A LAUNCH'S PAGE TO SHARE, with a ready post for X and for Telegram
      /// (the site's own promo links): { url, x, telegram }. `text` is the
      /// post's words, as the caller writes them.
      shareLinks: (token, text) => {
        const url = tokenUrl(token), t = String(text || "");
        return { url, x: "https://x.com/intent/post?" + new URLSearchParams({ text: t, url }).toString(),
          telegram: "https://t.me/share/url?" + new URLSearchParams({ url, text: t }).toString() };
      },
      launchLink: (v) => launchLink(v, D.site),
      /// AN EMBED OF A LAUNCH'S CARD (read only), as HTML to paste in a page.
      embedCard: (token, label) => '<iframe src="' + escapeAttr(D.site + "/embed/card?token=" + need(token, "token")) +
        '" title="' + escapeAttr(label || "A launch on Curb") + '" width="360" height="200" style="border:0;max-width:100%" loading="lazy"></iframe>',
      /// A "LAUNCH YOUR COMMUNITY TOKEN" BUTTON: the link opens the create form, prefilled with `v` where the rules allow.
      embedButton: (v) => {
        const r = launchLink(v, D.site);
        const q = r.url.split("?")[1];
        return '<iframe src="' + escapeAttr(D.site + "/embed/launch-button" + (q ? "?" + q : "")) +
          '" title="Launch your community token" width="280" height="60" style="border:0" loading="lazy"></iframe>';
      },
    });
  }

  const SDK = Object.freeze({ VERSION, BASE, LIMITS, STATUS, READS, connect, launchLink: (v) => launchLink(v, BASE.site), checkField, keccak256, poolIdOf });
  if (typeof module === "object" && module && module.exports) module.exports = SDK;
  root.CurbSDK = SDK;
})(typeof window !== "undefined" ? window : globalThis);
