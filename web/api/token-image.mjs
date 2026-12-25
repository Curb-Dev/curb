// A LAUNCH'S PREVIEW PICTURE, at /token-image/0x....png?v=<version>
// (_lib/draw.mjs draws it). Its version is a hash of everything in it, so what
// an address answers never changes and the host's cache may keep it.
//
// ONE ADDRESS PER PICTURE. Any other query, or an old version, is sent on to
// the one address: otherwise every ?x=1, ?x=2 would be drawn anew. What still
// means the same address spelled another way (?&v=...) is answered from the last
// pictures drawn. An address that is no launch, or cannot be read, is sent to
// the site's own picture.

import { draw } from "./_lib/draw.mjs";
import { asked, imagePath, isAddress, launchOf } from "./_lib/preview.mjs";

const KEEP = 20;
const drawn = new Map();
function picture(launch) {
  const key = launch.token + launch.version;
  const was = drawn.get(key);
  if (was) return was;
  const png = draw(launch).then((b) => Buffer.from(b));
  drawn.set(key, png);
  if (drawn.size > KEEP) drawn.delete(drawn.keys().next().value);
  png.catch(() => drawn.delete(key));
  return png;
}

export default async function handler(req, res) {
  const go = (to) => {
    res.statusCode = 302;
    res.setHeader("location", to);
    res.setHeader("cache-control", "no-store");
    res.end();
  };
  try {
    const { address, rest } = asked(req);
    const launch = isAddress(address) ? await launchOf(address) : null;
    if (!launch) return go("/og.png");
    if (Object.keys(rest).join() !== "v" || rest.v !== launch.version || address !== launch.token) return go(imagePath(launch));
    const png = await picture(launch);
    res.statusCode = 200;
    res.setHeader("content-type", "image/png");
    res.setHeader("content-length", png.length);
    res.setHeader("cache-control", "public, max-age=86400, s-maxage=31536000");
    res.end(png);
  } catch (e) {
    console.error("token-image: " + e.message);
    go("/og.png");
  }
}
