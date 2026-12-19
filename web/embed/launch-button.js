// /embed/launch-button (launch-button.html): the button's link, built by
// curb-sdk.js launchLink from the embed's query - only the keys a launch link
// may carry, each only as the site's rules take it - and pointed at this
// site's own create form. Nothing else is read; nothing is sent.
(function () {
  "use strict";
  const q = new URLSearchParams(location.search);
  const theme = q.get("theme");
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  if (!window.CurbSDK) return;
  const pick = {};
  for (const k of ["factory", "name", "symbol", "tax", "earn"]) if (q.getAll(k).length === 1) pick[k] = q.get(k);
  const r = window.CurbSDK.launchLink(pick);
  const query = r.url.split("?")[1] || "";
  const a = document.getElementById("ebLaunch");
  a.href = location.origin + "/launchpad" + (query ? "?" + query : "");
  a.dataset.ready = "true";
})();
