// A TOKEN LINK AS A PREVIEW CRAWLER READS IT (vercel.json sends only those here;
// every visitor gets app.html as a file, as before): app.html with the launch's
// name, symbol, picture and paired asset in its head. _lib/preview.mjs says how
// each is read and cleaned. Anything that goes wrong leaves app.html as it is.
//
// NEVER CACHED: the same address answers a visitor with the plain file, and a
// shared cache must not hand one the other's.

import { readFileSync } from "node:fs";
import { asked, isAddress, launchOf, pageFor } from "./_lib/preview.mjs";

const APP = readFileSync(new URL("../app.html", import.meta.url), "utf8");

export default async function handler(req, res) {
  let page = APP;
  try {
    const { address } = asked(req);
    const launch = isAddress(address) ? await launchOf(address) : null;
    if (launch) page = pageFor(APP, launch);
  } catch (e) {
    console.error("token-card: " + e.message);
  }
  res.statusCode = 200;
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(page);
}
