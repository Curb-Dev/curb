// THE COMMUNITIES PAGE (communities.html, Sprint 4): every launch with an
// update or a poll, as the site's index lists them
// (sharing/<chain>/communities.json, services/sharer/scripts/index-community.ts).
//
// A DIRECTORY, NOT A VERDICT: the list says where there are posts; each card
// leads to the launch's own Community tab, which reads every post again from
// the chain (web/community.js). The index is the site's own deployment's:
// read through another endpoint or lens the page says so and lists nothing.
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const Sh = window.CurbSharing;
  const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a || ""));
  const lc = (s) => String(s || "").toLowerCase();
  const str = (x) => { try { return window.CurbMeta.decodeString(x || "0x"); } catch { return ""; } };
  const SEL = { symbol: "0x95d89b41", name: "0x06fdde03" };
  function el(tag, attrs = {}, kids = []) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "text") e.textContent = v;
      else if (k === "class") e.className = v;
      else e.setAttribute(k, String(v));
    }
    for (const c of [].concat(kids)) if (c) e.append(c);
    return e;
  }
  function ago(s) {
    if (s < 3600) return Math.max(1, Math.round(s / 60)) + " min ago";
    if (s < 86400) return Math.round(s / 3600) + " h ago";
    return Math.round(s / 86400) + " d ago";
  }
  function say(text, kind = "") {
    const m = $("msg");
    m.className = kind;
    m.textContent = text;
    m.hidden = !text;
  }
  const S = { rows: [], filter: "all" };

  /// THE LIST, READ: { rows: [{ token, entry, symbol, name }], asOf }.
  async function read() {
    const site = window.CurbBar.site();
    const cfg = window.CurbBar.config();
    if (!isAddr(cfg.lens)) return { off: cfg.halfLink ? "This link names only half of what the page needs (an endpoint and a lens)." : "No lens is set." };
    const r = Sh.reader(cfg.rpc);
    const chainId = parseInt(await r.rpc("eth_chainId", []), 16);
    const own = !!site.rpc && String(cfg.rpc).trim() === String(site.rpc).trim() && lc(cfg.lens) === lc(site.lens) && chainId === site.chainId;
    if (!own) return { off: "The Communities list is kept for Curb's own deployment; this page reads another endpoint or lens. Each launch's Community tab still reads its posts from the chain." };
    let list = null;
    try {
      const res = await fetch("/sharing/" + chainId + "/communities.json", { signal: AbortSignal.timeout(10000) });
      list = res.ok ? await res.json() : null;
    } catch { list = null; }
    if (!list || list.schema !== "curb.communities/1" || list.chainId !== chainId || typeof list.launches !== "object" || !list.launches) return { rows: [], asOf: null };
    const hidden = new Set((site.hiddenLaunches || []).map(lc));
    const tokens = Object.keys(list.launches).filter((t) => isAddr(t) && !hidden.has(lc(t)))
      .filter((t) => (list.launches[t].updates | 0) > 0 || (list.launches[t].proposals | 0) > 0);
    const got = await r.calls(tokens.flatMap((t) => [{ to: t, data: SEL.symbol }, { to: t, data: SEL.name }]));
    const rows = tokens.map((t, i) => ({ token: lc(t), entry: list.launches[t], symbol: str(got[2 * i]), name: str(got[2 * i + 1]) }));
    return { rows, asOf: list.generatedAt || null };
  }
  function card(x, now) {
    const e = x.entry;
    const open = (e.ends | 0) > now;
    const bits = [];
    if (e.updates > 0) bits.push(el("span", { class: "cmChip", text: e.updates + (e.updates === 1 ? " update" : " updates") }));
    if (open) bits.push(el("span", { class: "cmChip open", text: "Poll open" }));
    else if (e.proposals > 0) bits.push(el("span", { class: "cmChip", text: e.proposals + (e.proposals === 1 ? " poll" : " polls") }));
    const verified = Array.isArray(e.verified) ? e.verified.filter((f) => f !== "note") : [];
    // WHICH OF ITS LINKS SHOWED THE TOKEN'S ADDRESS when Curb last read them -
    // not who runs them (Codex, final review, risk C).
    if (verified.length) bits.push(el("span", { class: "cmChip ok", title: "The linked X post, Telegram channel or website showed this token's address when Curb last read it. That does not prove who runs it.",
      text: verified.map((f) => ({ x: "X", telegram: "Telegram", website: "Website" }[f] || f)).join(" · ") + " links back" }));
    if (e.last > 0) bits.push(el("span", { class: "cmChip", text: "updated " + ago(Math.max(0, now - e.last)) }));
    const sym = x.symbol || x.token.slice(0, 6);
    const a = el("a", { class: "cmCard", href: window.CurbBar.withConfig("token/" + x.token) + "#community" }, [
      el("span", { class: "cmMono", "aria-hidden": "true", text: sym.replace(/^\$/, "").slice(0, 2).toUpperCase() }),
      el("span", { class: "cmCardTop" }, [el("b", { text: "$" + sym }), el("span", { text: x.name })]),
      el("span", { class: "cmCardBits" }, bits),
    ]);
    return el("li", { "data-token": x.token, "data-open": open ? "true" : "false", "data-verified": verified.join(",") }, [a]);
  }
  function draw() {
    const now = Math.floor(Date.now() / 1000);
    const rows = S.rows
      .filter((x) => S.filter === "all" || (S.filter === "polls" ? (x.entry.ends | 0) > now : (x.entry.verified || []).some((f) => f !== "note")))
      .sort((a, b) => (((b.entry.ends | 0) > now) - ((a.entry.ends | 0) > now)) || Math.max(b.entry.last | 0, 0) - Math.max(a.entry.last | 0, 0));
    $("cmList").replaceChildren(...rows.map((x) => card(x, now)));
    if (!S.rows.length) say("No launch has posted an update or a poll yet.");
    else if (!rows.length) say("None of these yet.");
    else say("");
    for (const b of $("cmFilter").querySelectorAll("button")) b.setAttribute("aria-pressed", b.dataset.f === S.filter ? "true" : "false");
  }
  $("cmFilter").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-f]");
    if (!b) return;
    S.filter = b.dataset.f;
    draw();
  });
  async function main() {
    say("Reading…");
    try {
      const got = await read();
      if (got.off) { say(got.off); return; }
      S.rows = got.rows;
      $("cmFilter").hidden = !S.rows.length;
      draw();
      if (got.asOf && got.asOf.block) $("cmAsOf").textContent = "As of block " + Number(got.asOf.block).toLocaleString("en-US") + ".";
    } catch (e) {
      say("The list could not be read just now.", "err");
      console.warn(e);
    } finally {
      $("communitiesPage").dataset.ready = "true";
    }
  }
  main();
  window.CurbCommunities = { read, state: () => S };
})();
