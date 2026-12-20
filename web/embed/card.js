// /embed/card?token=0x... (card.html): one launch - its status, price, market
// cap and progress - read through curb-sdk.js (launch, market) from THIS
// SITE'S endpoint and lens (config.js) - a query naming another
// endpoint is not read, so an embedder cannot make Curb's card show another
// chain's figures. Its name and symbol are the creator's text: textContent
// only, clipped. Read only: nothing here signs or sends.
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const SITE = window.CURB_SITE || {};
  const q = new URLSearchParams(location.search);
  const theme = q.get("theme");
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  const card = $("ebCard");
  const token = String(q.get("token") || "");
  const clip = (s, n) => { const t = String(s || "").replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, "").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
  /// A FIGURE FOR SHOWING: K, M, B above a thousand; small prices with their
  /// leading zeros written out and three figures after them.
  function figure(x) {
    if (!Number.isFinite(x) || x < 0) return "—";
    if (x === 0) return "0";
    const trim = (t) => (t.includes(".") ? t.replace(/\.?0+$/, "") : t);
    for (const [n, unit] of [[1e9, "B"], [1e6, "M"], [1e3, "K"]]) if (x >= n) return trim((x / n).toFixed(2)) + unit;
    if (x >= 1) return trim(x.toFixed(2));
    return trim(x.toFixed(Math.min(20, Math.ceil(-Math.log10(x)) + 2)));
  }
  function done(state, head, line) {
    $("ebSymbol").textContent = head;
    $("ebLine").textContent = line || " ";
    card.dataset.ready = state;
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(token)) { done("bad", "No launch named", "This card needs ?token=0x…"); return; }
  card.href = location.origin + "/token/" + token.toLowerCase();
  if (!window.CurbSDK || !SITE.rpc || !SITE.lens || !SITE.registry) { done("bad", "Not readable here", "This site names no chain to read."); return; }
  const STATUS = { selling: "Bonding curve", waiting: "Graduating", graduated: "Graduated" };
  (async () => {
    try {
      const curb = window.CurbSDK.connect({ rpc: SITE.rpc, chainId: SITE.chainId || 8453, lens: SITE.lens, registry: SITE.registry, site: location.origin });
      const l = await curb.launch(token);
      if (!l) { done("bad", "Not a Curb launch", "No launch at this address."); return; }
      const m = await curb.market(token, l).catch(() => null);
      const quote = (m && m.quote) || await curb.tokenInfo(l.quoteToken).catch(() => ({ symbol: "" }));
      const unit = quote.symbol === "WETH" ? "ETH" : clip(quote.symbol, 10);
      // THE FIGURES, in the paired asset; "—" where the chain gave no price.
      if (m && m.price !== null) {
        $("ebPrice").textContent = figure(m.price) + " " + unit;
        $("ebCap").textContent = figure(m.marketCap) + " " + unit;
        card.dataset.price = String(m.price);
        card.dataset.cap = String(m.marketCap);
        card.dataset.source = m.source;
      }
      const sym = clip(l.symbol, 14) || "?";
      $("ebMark").textContent = sym.replace(/[^A-Za-z0-9]/g, "").slice(0, 2).toUpperCase() || "?";
      $("ebName").textContent = clip(l.name, 40) || "A launch on Curb";
      const st = $("ebStatus");
      st.textContent = STATUS[l.statusName] || l.statusName;
      st.dataset.s = l.statusName;
      st.hidden = false;
      $("ebFill").style.width = (l.progressBps / 100).toFixed(1) + "%";
      card.setAttribute("aria-label", "$" + sym + " on Curb");
      const paired = unit ? " · paired with " + unit : "";
      // WHERE IT TRADES, BY ITS STATUS (Codex, final review 08): only a
      // graduated launch trades on Uniswap; a waiting one has reached its
      // target and is still on its curve until it is moved into its pool.
      const LINE = {
        selling: (l.progressBps / 100).toFixed(1) + "% to graduation",
        waiting: "Target reached · moves to Uniswap next",
        graduated: "Trading on Uniswap",
      };
      done("true", "$" + sym, (LINE[l.statusName] || "") + paired);
    } catch {
      done("bad", "Could not read", "The chain did not answer. Try again later.");
    }
  })();
})();
