// What search engines read of the site: robots.txt, sitemap.xml, each page's
// canonical address, and the one host (vercel.json).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { ROOT } from './helpers.ts';

const web = (f: string): string => readFileSync(join(ROOT, '..', '..', 'web', f), 'utf8');
const D = JSON.parse(web('agents/deployment.json'));
const VERCEL = JSON.parse(web('vercel.json'));

test('robots.txt lets everyone in, the preview crawlers included, and names the sitemap', () => {
  const lines = web('robots.txt').split(/\r?\n/).filter((l) => l && !l.startsWith('#'));
  assert.deepEqual(lines, ['User-agent: *', 'Allow: /', 'Sitemap: https://curbfun.xyz/sitemap.xml']);
});

test("the sitemap names the site's pages and every asset's market, each an address the host answers", () => {
  const urls = [...web('sitemap.xml').matchAll(/<loc>https:\/\/curbfun\.xyz(\/[^<]*)<\/loc>/g)].map((m) => m[1]);
  assert.equal((web('sitemap.xml').match(/<loc>/g) ?? []).length, urls.length);
  assert.equal(new Set(urls).size, urls.length);
  const markets = D.assets.filter((a: any) => !a.hidden).map((a: any) => '/markets/' + a.symbol.toLowerCase());
  assert.deepEqual(urls.filter((u) => u.startsWith('/markets/')).sort(), markets.sort());
  for (const u of urls.filter((x) => !x.startsWith('/markets/'))) assert.ok(VERCEL.rewrites.some((r: any) => r.source === u), u + ' is no page');
  // EVERY NAMED PAGE IS IN IT, but the two that are empty without a wallet and
  // the second name of the root.
  const named = VERCEL.rewrites.filter((r: any) => /^\/[a-z]*$/.test(r.source) && !r.has && !r.missing).map((r: any) => r.source);
  assert.deepEqual(named.filter((n: string) => !urls.includes(n)).sort(), ['/creator', '/launches', '/portfolio']);
});

test('each page names one address as its own, and the pages with many read theirs off the path', () => {
  for (const r of VERCEL.rewrites.filter((x: any) => /^\/[a-z]*$/.test(x.source) && !x.has && !x.missing)) {
    const html = web(r.destination.slice(1));
    const own = [...html.matchAll(/<link rel="canonical" href="([^"]+)" \/>/g)].map((m) => m[1]);
    // A PAGE WHOSE QUERY MEANS SOMETHING (a creator, a filter, a filled-in form)
    // gets its address from topbar.js.
    if (['/app.html', '/markets.html', '/browse.html', '/creator.html', '/portfolio.html', '/migrate.html'].includes(r.destination)) { assert.deepEqual(own, [], r.destination); continue; }
    assert.deepEqual(own, ['https://curbfun.xyz' + r.source], r.destination);
  }
  const src = web('topbar.js');
  const from = src.indexOf(`if (!location.search && !document.querySelector('link[rel="canonical"]')) {`);
  assert.ok(from > 0);
  const block = src.slice(from, src.indexOf('\n}\n', from) + 3);
  const at = (pathname: string, has = false, search = ''): string | null => {
    const made: any[] = [];
    vm.runInNewContext(block, { location: { pathname, search }, document: { querySelector: () => (has ? {} : null), createElement: () => ({}), head: { append: (l: any) => made.push(l) } } });
    return made.length ? made[0].href : null;
  };
  const T = '0xF8bdcd06f7a5939c8b2340e27419facdf16a407e';
  const S = 'https://curbfun.xyz';
  for (const [path, want] of Object.entries({ ['/token/' + T]: S + '/token/' + T.toLowerCase(), '/launchpad': S + '/launchpad', '/app.html': S + '/launchpad', '/markets': S + '/markets',
    '/markets.html': S + '/markets', '/markets/NVDAc': S + '/markets/nvdac', '/': S + '/', '/launches': S + '/', '/browse.html': S + '/', '/creator': S + '/creator', '/portfolio': S + '/portfolio',
    '/migrate': S + '/migrate', '/no/such/page': null, '/token/0x12': null, '/docs': null, '/constructor': null })) assert.equal(at(path), want, path);
  assert.equal(at('/launchpad', true), null, 'the page names its own');
  // A PHONE'S SHARE BUTTON TAKES THE CANONICAL ADDRESS: with a query there is
  // none, or what the link is for would be lost.
  for (const p of ['/creator', '/portfolio', '/launchpad', '/', '/markets', '/migrate']) assert.equal(at(p, false, '?a=' + T), null, p);
  // AND EVERY PAGE IN THE LIST ABOVE LOADS IT.
  for (const f of ['app', 'browse', 'creator', 'portfolio', 'migrate', 'markets']) assert.match(web(f + '.html'), /<script src="\/?topbar\.js"/, f);
});

test('www is sent to the one host, the root included, but for the files another site loads', () => {
  assert.equal(VERCEL.redirects.length, 1);
  const { source, ...rest } = VERCEL.redirects[0];
  assert.deepEqual(rest, { has: [{ type: 'host', value: 'www\\.curbfun\\.xyz' }], destination: 'https://curbfun.xyz/$1', permanent: true });
  const re = new RegExp('^' + source + '$');
  for (const p of ['/', '/docs', '/token/0xab', '/launchpad', '/agents', '/sharing', '/curb-sdk.js.map', '/og.png']) assert.equal(re.exec(p)?.[1], p.slice(1), p);
  // A REDIRECT CARRIES NO Access-Control-Allow-Origin, so another site's fetch
  // of these, or its script tag with an integrity, would be refused.
  for (const p of ['/curb-sdk.js', '/llms.txt', '/agents/deployment.json', '/agents/curb.md', '/sharing/8453/stats.json']) assert.equal(re.test(p), false, p);
});
