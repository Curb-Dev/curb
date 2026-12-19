// /sdk (sdk.html): the code the page shows, run - the ten
// newest launches through curb-sdk.js, on this site's own endpoint and
// contracts (config.js). The creator's name and symbol are shown as text.
(async function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const SITE = window.CURB_SITE || {};
  const page = $("sdkPage");
  const say = (text, state) => { $("sdkMsg").textContent = text; if (state) page.dataset.ready = state; };
  if (!window.CurbSDK || !SITE.rpc || !SITE.lens || !SITE.registry) { say("This site names no chain to read.", "none"); return; }
  const STATUS = { selling: "On its curve", waiting: "Graduating", graduated: "Graduated" };
  try {
    const curb = window.CurbSDK.connect({ rpc: SITE.rpc, chainId: SITE.chainId || 8453, lens: SITE.lens, registry: SITE.registry, site: location.origin });
    const total = await curb.launchCount();
    if (!total) { say("No launches yet.", "true"); return; }
    const { launches } = await curb.launches({ start: Math.max(0, total - 10), count: 10 });
    const list = $("sdkList");
    for (const l of launches.reverse()) {
      const info = await curb.tokenInfo(l.token).catch(() => ({ name: "", symbol: "" }));
      const li = document.createElement("li");
      li.dataset.token = l.token;
      const sym = document.createElement("b");
      const a = document.createElement("a");
      a.href = curb.tokenUrl(l.token);
      a.textContent = "$" + (info.symbol || "?").slice(0, 20);
      sym.appendChild(a);
      const nm = document.createElement("span");
      nm.className = "nm";
      nm.textContent = (info.name || "").slice(0, 60);
      const bar = document.createElement("span");
      bar.className = "bar";
      const fill = document.createElement("i");
      fill.style.width = l.progressBps / 100 + "%";
      bar.appendChild(fill);
      const st = document.createElement("span");
      st.className = "st";
      st.textContent = (STATUS[l.statusName] || l.statusName) + (l.statusName === "selling" ? " · " + (l.progressBps / 100).toFixed(1) + "%" : "");
      li.append(sym, nm, bar, st);
      list.appendChild(li);
    }
    say(total + " launches in all; the newest " + launches.length + ", read just now:", "true");
  } catch (e) {
    say("The chain did not answer: " + String((e && e.message) || e).replace(/^CurbSDK: /, ""), "bad");
  }
})();
