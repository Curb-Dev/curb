// THE LAUNCHES' COMMUNITY POSTS, INDEXED FOR THE SITE (Sprint 4).
//
// A creator's updates, links, pinned note and polls, and the holders' votes,
// are attestations on Base's Ethereum Attestation Service (web/community-rules.js
// says which, and what each may say). Read from the visitor's endpoint they
// would be a log search over the whole chain since the first launch; this
// reads them once, keeps what the rules accept, and writes them to the data
// repo, which the site serves under /sharing/<chain>/:
//
//   communities.json            every launch with a post, and how far the
//                               index has read (`to`): the Communities page
//                               and the menu item read it
//   community/<token>.json      one launch's accepted posts, links, polls and
//                               votes - with each vote's weight and each poll's
//                               count - and whether each link was checked
//
// NOTHING HERE IS TAKEN ON TRUST BY THE SITE: a page reads each post again
// from EAS (getAttestation) and drops any the chain does not bear out, counts
// every poll again from the balances at its snapshot, and reads the chain
// itself after the index's last block. What only this can do is the other
// half of a link's check: that the linked website, X post or Telegram channel
// names the token - a page cannot fetch those without telling them who looks.
//
// INCREMENTAL, ONE CURSOR. Each run reads EAS's Attested logs for the four
// CURB schemas from the block after the list's `to` to a safe block. Each
// post is keyed by its uid, so reading a window twice adds nothing; a run in
// which any launch failed keeps the cursor where it was, and the next reads
// the window again.
//
//   node scripts/index-community.ts            read and write
//   node scripts/index-community.ts --dry DIR  write under DIR instead
//
// Reads CURB_SHARER_CONFIG and the secrets rpc_urls and data_repo_token, as
// scripts/index-history.ts does.

import { lookup as dnsLookupCb, type LookupAddress } from 'node:dns';
import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { keccak256, toFunctionSelector } from 'viem';
import { getLogsAdaptive, LogWindow, type RawLog } from '../src/chain/logs.ts';
import { patientRpc } from '../src/chain/patient.ts';
import { httpRpc, type Rpc } from '../src/chain/rpc.ts';
import { annotate } from '../src/ops/annotate.ts';
import { loadOpsConfig } from '../src/ops/config.ts';
import { DataRepo } from '../src/ops/github.ts';
import { readRpcUrls, readSecret } from '../src/ops/secrets.ts';
import { firstBlockAt } from './index-history.ts';

export const SCHEMA = 'curb.community/1';
export const LIST_SCHEMA = 'curb.communities/1';
export const communityPath = (chainId: number, token: string): string => `sharing/${chainId}/community/${token.toLowerCase()}.json`;
export const listPath = (chainId: number): string => `sharing/${chainId}/communities.json`;
/** A link is checked again this long after its last check. */
export const RECHECK_AFTER = 7 * 86400;
/** A link whose other side could not be read is tried again this long after. */
export const RETRY_UNREAD = 3600;
/** At most this many links are checked in one run; the rest wait. */
export const CHECKS_PER_RUN = 25;
/** The list is rewritten with nothing new once its cursor is this far behind
 *  (about seventeen minutes of Base), so a page reads a few windows at most. */
export const REWRITE_AFTER = 5_000n;
/** The most a checked page may weigh. */
export const MAX_BODY = 2_000_000;

// ---------------------------------------------------------------- the rules
/** web/community-rules.js, as the site runs it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Rules = any;
const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'web');
export function loadRules(): Rules {
  const sandbox: Record<string, unknown> = { TextEncoder, TextDecoder, URL };
  vm.runInNewContext(readFileSync(join(WEB, 'community-rules.js'), 'utf8'), sandbox);
  return sandbox.CurbCommunityRules;
}

// ---------------------------------------------------------------- the files
interface Base { uid: string; tx: string; block: number; index: number; time: number }
export interface Post extends Base { by: string; text: string }
export interface Link extends Base { by: string; field: string; value: string; proof: string }
export interface Vote extends Base { voter: string; choice: number; weight: string }
export interface Poll extends Base { by: string; question: string; choices: string[]; ends: number; snapshot: number; votes: Vote[]; tally: string[]; voters: number }
/** WHAT A CHECK FOUND (Codex, final review, risk C): the other side read and
 *  naming the token, read and not naming it, or not read at all - three
 *  things, not two. */
export type CheckState = 'found' | 'absent' | 'unread';
/** `at`: when the result was found; `tried`: the last try that could not
 *  read the other side, which changes no earlier result. */
export interface Check { ok: boolean; at: number; how: string; state?: CheckState; tried?: number }
export interface LinkResult { ok: boolean; state: CheckState; how: string }
/** A LINK DUE A CHECK, for the step that reads other sites (`--check`). */
export interface DueLink { token: string; uid: string; field: string; value: string; proof: string }
/** WHEN A LINK IS NEXT DUE: a week after a result; an hour after a try that
 *  could not read the other side. */
export const nextCheckOf = (c: Check | undefined): number =>
  !c ? 0 : c.tried !== undefined && c.tried >= c.at ? c.tried + RETRY_UNREAD : c.at + RECHECK_AFTER;
/** A CHECK'S RESULT, KEPT: a page that could not be read is no evidence - it
 *  leaves an earlier result standing, and is tried again within the hour
 *  rather than taken as a week's "does not name it". */
export function settle(was: Check | undefined, v: LinkResult, now: number): Check {
  if (v.state !== 'unread') return { ok: v.ok, at: now, how: v.how, state: v.state };
  if (was && was.state !== 'unread') return { ...was, tried: now };
  return { ok: false, at: now, how: v.how, state: 'unread', tried: now };
}
export interface CommunityFile {
  schema: string;
  chainId: number;
  token: string;
  /** The creator the posts were accepted for (the registry's beneficiary). */
  creator: string;
  posts: Post[];
  links: Link[];
  /** The last check of each link in force, by its post's uid. */
  checks: Record<string, Check>;
  proposals: Poll[];
  /** Every post of this launch up to and including this block is in this
   *  file, as it was written. The list's entry names it (fileTo), so the site
   *  can tell a file older than the list from the one the list describes. */
  to?: number;
}
export interface ListEntry {
  updates: number;
  /** The newest update's time, 0 with none. */
  last: number;
  proposals: number;
  /** The latest poll's end, 0 with none. */
  ends: number;
  /** The links and the note in force, by field; those whose check passed. */
  links: string[];
  verified: string[];
  /** When a link in force is next due a check, 0 with none. */
  nextCheck: number;
  /** The `to` of the launch's file this entry was made from (Codex, final
   *  review 04): a file with an older one is a stale copy, missing posts. */
  fileTo?: number;
}
export interface ListFile {
  schema: string;
  chainId: number;
  /** The block the index started reading from. */
  from: number;
  /** Every post up to and including this block is in the files. */
  to: number;
  generatedAt: { block: number; timestamp: number };
  launches: Record<string, ListEntry>;
}

const isAddr = (a: unknown): a is string => typeof a === 'string' && /^0x[0-9a-f]{40}$/.test(a);
const isUid = (a: unknown): a is string => typeof a === 'string' && /^0x[0-9a-f]{64}$/.test(a);
const isNat = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
function baseOk(x: Base): boolean {
  return isUid(x.uid) && isUid(x.tx) && isNat(x.block) && isNat(x.index) && isNat(x.time);
}

/** A file this run wrote before, or null: anything off and it is read again
 *  from the chain (see indexCommunity). */
export function parseCommunity(bytes: Uint8Array | null, chainId: number, token: string): CommunityFile | null {
  if (!bytes) return null;
  try {
    const f = JSON.parse(Buffer.from(bytes).toString('utf8')) as CommunityFile;
    if (f.schema !== SCHEMA || f.chainId !== chainId || f.token !== token.toLowerCase() || !isAddr(f.creator)) return null;
    if (![f.posts, f.links, f.proposals].every(Array.isArray) || typeof f.checks !== 'object' || !f.checks) return null;
    if (f.to !== undefined && !isNat(f.to)) return null;
    if (!f.posts.every((p) => baseOk(p) && isAddr(p.by) && typeof p.text === 'string')) return null;
    if (!f.links.every((l) => baseOk(l) && isAddr(l.by) && typeof l.field === 'string' && typeof l.value === 'string' && typeof l.proof === 'string')) return null;
    for (const p of f.proposals) {
      if (!baseOk(p) || !isAddr(p.by) || typeof p.question !== 'string' || !Array.isArray(p.choices) || !isNat(p.ends) || !isNat(p.snapshot)) return null;
      if (!Array.isArray(p.votes) || !p.votes.every((v) => baseOk(v) && isAddr(v.voter) && isNat(v.choice) && /^\d+$/.test(v.weight))) return null;
    }
    return f;
  } catch {
    return null;
  }
}
export function parseList(bytes: Uint8Array | null, chainId: number): ListFile | null {
  if (!bytes) return null;
  try {
    const f = JSON.parse(Buffer.from(bytes).toString('utf8')) as ListFile;
    if (f.schema !== LIST_SCHEMA || f.chainId !== chainId || !isNat(f.from) || !isNat(f.to) || typeof f.launches !== 'object' || !f.launches) return null;
    return f;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------- the checking
export interface CheckDeps {
  fetch: typeof fetch;
  /** Every address `host` resolves to. */
  lookup(host: string): Promise<string[]>;
}
/** NOT ON THE RUNNER'S OWN NETWORK: a link is a stranger's URL, and the
 *  runner must not be made to ask its own cloud's addresses. */
export function publicAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && (b === 168 || b === 0)) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    return true;
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s === '::' || s === '::1' || /^f[cd]/.test(s) || /^fe[89ab]/.test(s) || /^ff/.test(s)) return false;
    const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return publicAddress(mapped[1]);
    return true;
  }
  return false;
}
/** THE ADDRESS IS CHECKED WHERE THE CONNECTION IS MADE (Codex, final review,
 *  risk B): the socket connects only to what this lookup answers, and it
 *  answers only public addresses - a host that resolves to a public address
 *  for the check before and a private one for the connection (DNS
 *  rebinding) is refused by the connection itself. */
export type Lookup = (hostname: string, options: { all?: boolean } | number | undefined,
  cb: (err: NodeJS.ErrnoException | null, address?: string | LookupAddress[], family?: number) => void) => void;
type Resolve = (hostname: string, options: { all: true; verbatim: true }, cb: (err: NodeJS.ErrnoException | null, addrs: LookupAddress[]) => void) => void;
export const publicLookup: Lookup = publicLookupWith(dnsLookupCb as unknown as Resolve);
/** publicLookup over the given resolver (a test's own). */
export function publicLookupWith(resolve: Resolve): Lookup {
  return (hostname, options, cb) => resolve(hostname, { all: true, verbatim: true }, (err, addrs) => {
    if (err) return cb(err);
    const list = addrs as LookupAddress[];
    if (!list.length || !list.every((a) => publicAddress(a.address))) {
      return cb(Object.assign(new Error('not a public address: ' + hostname), { code: 'ENOTPUBLIC' }));
    }
    if (typeof options === 'object' && options && options.all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}
/** fetch, over https, through publicLookup: GET only, no redirect followed
 *  (fetchText follows them itself, each checked again). */
export function pinnedFetch(lookup: Lookup = publicLookup): typeof fetch {
  return (async (input: string | URL, init: { headers?: Record<string, string>; signal?: AbortSignal } = {}) => {
    const u = new URL(String(input));
    if (u.protocol !== 'https:') throw new Error('https only');
    return await new Promise<Response>((resolve, reject) => {
      const req = httpsRequest({
        host: u.hostname, port: 443, path: u.pathname + u.search, method: 'GET', headers: init.headers, servername: u.hostname,
        lookup: lookup as never, timeout: 10_000,
      }, (res) => {
        const status = res.statusCode || 0;
        const headers = new Headers();
        for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : String(v));
        const none = status === 204 || status === 304 || (status >= 300 && status < 400);
        if (none) res.resume();
        try {
          resolve(new Response(none ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), { status, headers }));
        } catch (e) {
          res.destroy();
          reject(e);
        }
      });
      req.on('timeout', () => req.destroy(new Error('timed out')));
      req.on('error', reject);
      if (init.signal) init.signal.addEventListener('abort', () => req.destroy(new Error('aborted')), { once: true });
      req.end();
    });
  }) as unknown as typeof fetch;
}
async function body(res: Response): Promise<string | null> {
  const said = Number(res.headers.get('content-length') || 0);
  if (said > MAX_BODY) return null;
  if (!res.body) return '';
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BODY) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString('utf8');
}
/** A page's text, over https only, from a public host, after at most three
 *  redirects; null when it is none of that or does not answer in ten seconds. */
export async function fetchText(d: CheckDeps, url: string): Promise<string | null> {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  for (let hop = 0; hop < 4; hop++) {
    if (u.protocol !== 'https:' || u.port || u.username || u.password) return null;
    if (isIP(u.hostname.replace(/^\[|\]$/g, ''))) return null;
    let addrs: string[];
    try { addrs = await d.lookup(u.hostname); } catch { return null; }
    if (!addrs.length || !addrs.every(publicAddress)) return null;
    let res: Response;
    try {
      res = await d.fetch(u.href, {
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
        headers: { 'user-agent': 'curb-link-check/1', accept: 'text/html,application/json,text/plain;q=0.9,*/*;q=0.1' },
      });
    } catch {
      return null;
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return null;
      try { u = new URL(loc, u); } catch { return null; }
      continue;
    }
    if (!res.ok) return null;
    return body(res);
  }
  return null;
}
const has = (text: string | null, token: string): boolean => !!text && text.toLowerCase().includes(token.toLowerCase());
/** DOES THE OTHER SIDE NAME THE TOKEN? The website's page (or its
 *  /.well-known/curb.txt); the X post the creator named, by the account
 *  linked (X's public oEmbed); the Telegram post named, in the channel linked,
 *  or else the channel's own description. */
export async function verifyLink(d: CheckDeps, l: Pick<Link, 'field' | 'value' | 'proof'>, token: string): Promise<LinkResult> {
  const found = (how: string): LinkResult => ({ ok: true, state: 'found', how });
  const absent = (how: string): LinkResult => ({ ok: false, state: 'absent', how });
  const unread = (how: string): LinkResult => ({ ok: false, state: 'unread', how });
  if (l.field === 'website') {
    const page = await fetchText(d, l.value);
    if (has(page, token)) return found('page');
    const origin = new URL(l.value).origin;
    const known = await fetchText(d, origin + '/.well-known/curb.txt');
    if (has(known, token)) return found('well-known');
    return page === null ? unread('the page could not be read') : absent('the page does not name the token');
  }
  if (l.field === 'x') {
    if (!l.proof) return absent('no post named');
    const text = await fetchText(d, 'https://publish.twitter.com/oembed?omit_script=true&dnt=true&url=' + encodeURIComponent(l.proof));
    if (!text) return unread('the post could not be read');
    try {
      const j = JSON.parse(text) as { author_url?: string; html?: string };
      const handle = l.value.split('/').pop()!.toLowerCase();
      const author = String(j.author_url || '').toLowerCase().replace(/\/+$/, '').split('/').pop();
      if (author !== handle) return absent('the post is by another account');
      return has(String(j.html || ''), token) ? found('post') : absent('the post does not name the token');
    } catch {
      return unread('the post could not be read');
    }
  }
  if (l.field === 'telegram') {
    const name = l.value.split('/').pop()!;
    if (l.proof) {
      const post = l.proof.split('/').slice(-2).join('/');
      const text = await fetchText(d, l.proof + '?embed=1&mode=tme');
      if (text === null) return unread('the post could not be read');
      if (text.toLowerCase().includes(('data-post="' + post + '"').toLowerCase()) && has(text, token)) return found('post');
      return absent('the post does not name the token');
    }
    const page = await fetchText(d, 'https://t.me/' + name);
    if (page === null) return unread('the channel could not be read');
    const m = page.match(/<meta property="og:description" content="([^"]*)"/i) || page.match(/class="tgme_page_description[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    return m && has(m[1], token) ? found('description') : absent('the channel does not name the token');
  }
  return absent('not checked');
}

/** THE STEP THAT READS OTHER SITES (`--check`): each due link checked, with
 *  no endpoint, no data repo and no secret in reach. */
export async function checkLinks(d: CheckDeps, due: DueLink[]): Promise<Record<string, LinkResult>> {
  const out: Record<string, LinkResult> = {};
  for (const l of due.slice(0, CHECKS_PER_RUN)) {
    try {
      out[l.uid] = await verifyLink(d, l, l.token);
    } catch {
      out[l.uid] = { ok: false, state: 'unread', how: 'the check failed' };
    }
  }
  return out;
}

// ------------------------------------------------------------- the indexing
const SEL = {
  launchCount: toFunctionSelector('launchCount()'),
  launchAt: toFunctionSelector('launchAt(uint256)'),
  launchOf: toFunctionSelector('launchOf(address)'),
  getAttestation: toFunctionSelector('getAttestation(bytes32)'),
  balanceOf: toFunctionSelector('balanceOf(address)'),
};
const pad = (a: string): string => a.toLowerCase().replace(/^0x/, '').padStart(64, '0');
const word = (hex: string, i: number): string => hex.replace(/^0x/, '').slice(64 * i, 64 * (i + 1));
const addrAt = (hex: string, i: number): string => '0x' + word(hex, i).slice(24);
const numAt = (hex: string, i: number): bigint => BigInt('0x' + (word(hex, i) || '0'));
async function call(rpc: Rpc, to: string, data: string, block: string = 'latest'): Promise<string> {
  return String(await rpc.request({ method: 'eth_call', params: [{ to, data }, block] }));
}

export interface CommunityDeps extends CheckDeps {
  rpc: Rpc;
  chainId: number;
  registry: string;
  read(path: string): Promise<Uint8Array | null>;
  write(path: string, bytes: Uint8Array, message: string): Promise<void>;
  log(line: string): void;
  /** Unix seconds now. */
  now(): number;
  /** false: no other site is read here - the links due are returned (`due`)
   *  for the step that reads them (`--check`), which holds no secret. */
  checkLinks?: boolean;
}

const empty = (chainId: number, token: string, creator: string): CommunityFile =>
  ({ schema: SCHEMA, chainId, token, creator, posts: [], links: [], checks: {}, proposals: [] });

/** THE LIST'S ENTRY FOR A LAUNCH, from its file. */
export function entryOf(R: Rules, f: CommunityFile): ListEntry {
  const profile = R.profileOf(f.links) as Record<string, Link>;
  const fields = Object.keys(profile).sort();
  const verified = fields.filter((k) => f.checks[profile[k].uid]?.ok).sort();
  const due = fields.filter((k) => k !== 'note').map((k) => nextCheckOf(f.checks[profile[k].uid]));
  return {
    updates: f.posts.length,
    last: f.posts.reduce((m, p) => Math.max(m, p.time), 0),
    proposals: f.proposals.length,
    ends: f.proposals.reduce((m, p) => Math.max(m, p.ends), 0),
    links: fields,
    verified,
    nextCheck: due.length ? Math.min(...due) : 0,
    ...(isNat(f.to) ? { fileTo: f.to } : {}),
  };
}

/** One pass: the new posts, then the links due a check. */
export async function indexCommunity(d: CommunityDeps): Promise<{ posts: number; written: number; failed: number; checked: number; due: DueLink[] }> {
  const R = loadRules();
  const ID = R.ids((h: string) => keccak256(h as `0x${string}`));
  const uids = [ID.update, ID.profile, ID.proposal, ID.vote];
  const safe = (await d.rpc.request({ method: 'eth_getBlockByNumber', params: ['safe', false] })) as { number: string; timestamp: string } | null;
  if (!safe) throw new Error('the endpoint has no safe block');
  const to = BigInt(safe.number);
  const toTs = BigInt(safe.timestamp);

  // THE LAUNCHES AND THEIR CREATORS, as the registry names them now.
  const count = Number(numAt(await call(d.rpc, d.registry, SEL.launchCount), 0));
  if (!Number.isInteger(count) || count < 0 || count > 100_000) throw new Error(`the registry reports ${count} launches`);
  const creators = new Map<string, string>();
  let firstLaunched = -1n;
  for (let i = 0; i < count; i++) {
    const token = addrAt(await call(d.rpc, d.registry, SEL.launchAt + pad('0x' + i.toString(16))), 0).toLowerCase();
    const rec = await call(d.rpc, d.registry, SEL.launchOf + pad(token));
    creators.set(token, addrAt(rec, 2).toLowerCase());
    const at = numAt(rec, 11);
    if (firstLaunched < 0n || at < firstLaunched) firstLaunched = at;
  }
  if (!count) return { posts: 0, written: 0, failed: 0, checked: 0, due: [] };

  const listBefore = parseList(await d.read(listPath(d.chainId)), d.chainId);
  const fromBlock = listBefore ? BigInt(listBefore.to) + 1n : await firstBlockAt(d.rpc, firstLaunched, to, toTs);
  const startBlock = listBefore ? BigInt(listBefore.from) : fromBlock;
  const launches: Record<string, ListEntry> = { ...(listBefore ? listBefore.launches : {}) };
  const win = new LogWindow();
  const filter = (token: string | null) => ({ address: R.EAS, topics: [ID.attested, token ? '0x' + pad(token) : null, null, uids] });
  const logs = fromBlock <= to ? await getLogsAdaptive(d.rpc, filter(null), fromBlock, to, win) : [];

  // EACH LAUNCH'S NEW LOGS, in the chain's order.
  const byToken = new Map<string, RawLog[]>();
  for (const l of logs) {
    const t = l.topics?.[1] ? addrAt(l.topics[1], 0).toLowerCase() : '';
    if (!creators.has(t)) continue;
    if (!byToken.has(t)) byToken.set(t, []);
    byToken.get(t)!.push(l);
  }
  const files = new Map<string, CommunityFile>();
  const dirty = new Set<string>();
  let posts = 0, failed = 0;
  // A LAUNCH WHOSE NEW POSTS WERE NOT ALL READ: its file is not written this
  // run, not even for a link check - it would say it is complete to `to`.
  const unread = new Set<string>();
  const now = d.now();
  for (const [token, own] of byToken) {
    try {
      const path = communityPath(d.chainId, token);
      const creator = creators.get(token)!;
      let f = parseCommunity(await d.read(path), d.chainId, token);
      let todo = own;
      // A FILE THAT SHOULD BE THERE AND IS NOT (or is not one): this launch
      // is read again from where the index began, its posts only.
      if (!f && launches[token]) todo = await getLogsAdaptive(d.rpc, filter(token), startBlock, to, win);
      if (!f) f = empty(d.chainId, token, creator);
      // ANOTHER CREATOR NOW: what the last one posted is no longer theirs to show.
      if (f.creator !== creator) {
        f = { ...f, creator, posts: f.posts.filter((p) => p.by === creator), links: f.links.filter((l) => l.by === creator), proposals: f.proposals.filter((p) => p.by === creator) };
        dirty.add(token);
      }
      const known = new Set<string>([...f.posts, ...f.links, ...f.proposals, ...f.proposals.flatMap((p) => p.votes)].map((x) => x.uid));
      const polls = new Map<string, Poll>(f.proposals.map((p) => [p.uid, p]));
      const weights = new Map<string, bigint>();
      const sorted = [...todo].sort((a, b) => Number(BigInt(a.blockNumber) - BigInt(b.blockNumber)) || Number(BigInt(a.logIndex) - BigInt(b.logIndex)));
      for (const l of sorted) {
        const uid = String(l.data).toLowerCase();
        if (!isUid(uid) || known.has(uid) || String(l.address).toLowerCase() !== R.EAS.toLowerCase()) continue;
        const kind = ID.kindOf[String(l.topics[3]).toLowerCase()];
        if (!kind) continue;
        const a = R.decodeAttestation(await call(d.rpc, R.EAS, SEL.getAttestation + uid.slice(2)));
        // THE LOG AND THE RECORD SAY THE SAME, or neither is believed.
        if (a.uid !== uid || a.schema !== String(l.topics[3]).toLowerCase() || a.attester !== addrAt(l.topics[2], 0).toLowerCase() || a.recipient !== token) continue;
        let values: unknown[];
        try { values = R.decodeData(kind, a.data); } catch { continue; }
        const ok = R.check(kind, a, values, { token, creator, proposals: polls });
        if (!ok.ok) continue;
        const base: Base = { uid, tx: String(l.transactionHash).toLowerCase(), block: Number(BigInt(l.blockNumber)), index: Number(BigInt(l.logIndex)), time: a.time };
        known.add(uid);
        posts++;
        dirty.add(token);
        if (kind === 'update') f.posts.push({ ...base, by: a.attester, text: ok.item.text });
        else if (kind === 'profile') f.links.push({ ...base, by: a.attester, field: ok.item.field, value: ok.item.value, proof: ok.item.proof });
        else if (kind === 'proposal') {
          const p: Poll = { ...base, by: a.attester, question: ok.item.question, choices: [...ok.item.choices], ends: ok.item.ends, snapshot: base.block - 1, votes: [], tally: ok.item.choices.map(() => '0'), voters: 0 };
          f.proposals.push(p);
          polls.set(uid, p);
        } else {
          const p = polls.get(ok.item.proposal)!;
          // THE VOTER'S BALANCE AT THE POLL'S SNAPSHOT: its weight, once per voter.
          const k = p.uid + ':' + ok.item.voter;
          let w = weights.get(k) ?? p.votes.find((v) => v.voter === ok.item.voter)?.weight;
          if (w === undefined) {
            const r = await call(d.rpc, token, SEL.balanceOf + pad(ok.item.voter), '0x' + p.snapshot.toString(16));
            if (!/^0x[0-9a-fA-F]{64,}$/.test(r)) throw new Error(`no balance for ${ok.item.voter} at ${p.snapshot}`);
            w = numAt(r, 0);
          }
          weights.set(k, BigInt(w));
          p.votes.push({ ...base, voter: ok.item.voter, choice: ok.item.choice, weight: BigInt(w).toString() });
          const t = R.tally(p, R.ballotsOf(p.votes), (v: string) => BigInt(p.votes.find((x) => x.voter === v)!.weight));
          p.tally = t.weights.map((x: bigint) => x.toString());
          p.voters = t.voters;
        }
      }
      files.set(token, f);
    } catch (e) {
      failed++;
      unread.add(token);
      d.log(`${token}: ${(e as Error).message}`);
    }
  }

  // THE LINKS DUE A CHECK, oldest due first, at most CHECKS_PER_RUN.
  let checked = 0, slots = 0;
  const pending: DueLink[] = [];
  const due = [...new Set([...files.keys(), ...Object.keys(launches)])]
    .filter((t) => creators.has(t) && !unread.has(t))
    .map((t) => ({ t, at: files.has(t) ? entryOf(R, files.get(t)!).nextCheck : launches[t].nextCheck, any: files.has(t) ? entryOf(R, files.get(t)!).links.some((k) => k !== 'note') : launches[t].links.some((k) => k !== 'note') }))
    .filter((x) => x.any && x.at <= now)
    .sort((a, b) => a.at - b.at);
  for (const { t } of due) {
    if (slots >= CHECKS_PER_RUN) break;
    try {
      let f = files.get(t) ?? parseCommunity(await d.read(communityPath(d.chainId, t)), d.chainId, t);
      if (!f) continue;
      const profile = R.profileOf(f.links) as Record<string, Link>;
      const checks: Record<string, Check> = {};
      for (const [field, l] of Object.entries(profile)) {
        if (field === 'note') continue;
        const was = f.checks[l.uid];
        if (was && nextCheckOf(was) > now) { checks[l.uid] = was; continue; }
        if (slots >= CHECKS_PER_RUN) { if (was) checks[l.uid] = was; continue; }
        slots++;
        // NO OTHER SITE READ HERE: queued for the step that reads them.
        if (d.checkLinks === false) {
          if (was) checks[l.uid] = was;
          pending.push({ token: t, uid: l.uid, field, value: l.value, proof: l.proof });
          continue;
        }
        const v = await verifyLink(d, l, t);
        checked++;
        checks[l.uid] = settle(was, v, now);
      }
      if (JSON.stringify(checks) !== JSON.stringify(f.checks)) {
        f = { ...f, checks };
        dirty.add(t);
      }
      files.set(t, f);
    } catch (e) {
      failed++;
      d.log(`${t} links: ${(e as Error).message}`);
    }
  }

  let written = 0;
  for (const t of dirty) {
    const f0 = files.get(t);
    if (!f0) continue;
    // THE BLOCK THIS FILE IS COMPLETE TO, in the file and in its list entry.
    const f = { ...f0, to: Number(to) };
    files.set(t, f);
    await d.write(communityPath(d.chainId, t), new Uint8Array(Buffer.from(JSON.stringify(f))), `community ${t} to ${to}`);
    launches[t] = entryOf(R, f);
    written++;
  }
  // THE CURSOR MOVES ONLY WHEN EVERY LAUNCH WAS READ: a failed one is read
  // again next run, and what it already has is not added twice.
  const cursor = failed ? (listBefore ? BigInt(listBefore.to) : fromBlock - 1n) : to;
  const changed = JSON.stringify(launches) !== JSON.stringify(listBefore ? listBefore.launches : {});
  if (changed || !listBefore || cursor - BigInt(listBefore.to) >= REWRITE_AFTER) {
    const body: ListFile = { schema: LIST_SCHEMA, chainId: d.chainId, from: Number(startBlock), to: Number(cursor), generatedAt: { block: Number(to), timestamp: Number(toTs) }, launches };
    await d.write(listPath(d.chainId), new Uint8Array(Buffer.from(JSON.stringify(body))), `communities to ${cursor}`);
  }
  return { posts, written, failed, checked, due: pending };
}

/** THE CHECKS' RESULTS, RECORDED (`--record`): into each launch's file and
 *  its list entry, for the links still in force - no endpoint and no other
 *  site read here. A file keeps its `to` (only its checks change), so the
 *  list's entry still names it. */
export async function recordChecks(d: Pick<CommunityDeps, 'chainId' | 'read' | 'write' | 'log' | 'now'>, due: DueLink[], results: Record<string, LinkResult>): Promise<{ written: number }> {
  const R = loadRules();
  const now = d.now();
  const list = parseList(await d.read(listPath(d.chainId)), d.chainId);
  if (!list) return { written: 0 };
  let written = 0;
  for (const t of [...new Set(due.map((x) => x.token))]) {
    const f = parseCommunity(await d.read(communityPath(d.chainId, t)), d.chainId, t);
    if (!f) continue;
    const inForce = new Set(Object.values(R.profileOf(f.links) as Record<string, Link>).map((l) => l.uid));
    const checks = { ...f.checks };
    for (const x of due.filter((y) => y.token === t)) {
      const v = results[x.uid];
      if (!v || !inForce.has(x.uid) || !['found', 'absent', 'unread'].includes(v.state)) continue;
      checks[x.uid] = settle(f.checks[x.uid], { ok: v.state === 'found', state: v.state, how: String(v.how || '').slice(0, 80) }, now);
    }
    if (JSON.stringify(checks) === JSON.stringify(f.checks)) continue;
    const next = { ...f, checks };
    await d.write(communityPath(d.chainId, t), new Uint8Array(Buffer.from(JSON.stringify(next))), `community ${t} checks`);
    list.launches[t] = entryOf(R, next);
    written++;
  }
  if (written) await d.write(listPath(d.chainId), new Uint8Array(Buffer.from(JSON.stringify(list))), `communities checks`);
  return { written };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  // THE STEP THAT READS OTHER SITES: the due links in, their results out -
  // run with no secret in its environment (history-index.yml).
  // A STEP BEFORE THAT WROTE NOTHING (it failed, or had nothing due): nothing to do.
  const given = (p: string | undefined) => !!p && existsSync(p);
  if (argv[0] === '--check') {
    if (!given(argv[1])) { console.log(JSON.stringify({ mode: 'community-check', checked: 0 })); return; }
    const due = JSON.parse(readFileSync(argv[1], 'utf8')) as DueLink[];
    const results = await checkLinks({ fetch: pinnedFetch(), lookup: async (host) => (await dnsLookup(host, { all: true })).map((x) => x.address) }, due);
    writeFileSync(argv[2], JSON.stringify(results));
    console.log(JSON.stringify({ mode: 'community-check', checked: Object.keys(results).length }));
    return;
  }
  const posts = argv[0] === '--posts' ? argv[1] : '';
  const record = argv[0] === '--record' ? argv : null;
  const dry = argv[0] === '--dry' ? argv[1] : '';
  const cfg = loadOpsConfig(process.env.CURB_SHARER_CONFIG || 'deploy/sharer.json');
  const chainId = Number(cfg.sharing.chainId);
  if (!cfg.registry) throw new Error('the config names no registry');
  let read: CommunityDeps['read'];
  let write: CommunityDeps['write'];
  if (dry) {
    read = async () => null;
    write = async (path, bytes) => {
      const p = join(dry, path);
      mkdirSync(join(p, '..'), { recursive: true });
      writeFileSync(p, bytes);
    };
  } else {
    const token = readSecret('data_repo_token');
    if (!token || !cfg.dataRepo) throw new Error('no data repo: set config.dataRepo and the data_repo_token secret');
    const repo = new DataRepo({ owner: cfg.dataRepo.owner, repo: cfg.dataRepo.repo, branch: cfg.dataRepo.branch, token });
    read = async (path) => {
      const f = await repo.get(path);
      return f ? f.bytes : null;
    };
    write = async (path, bytes, message) => {
      await repo.upsert(path, bytes, message);
    };
  }
  // THE RESULTS RECORDED: the data repo only - no endpoint, no other site.
  if (record) {
    if (!given(record[1]) || !given(record[2])) { console.log(JSON.stringify({ mode: 'community-record', written: 0 })); return; }
    const due = JSON.parse(readFileSync(record[1], 'utf8')) as DueLink[];
    const results = JSON.parse(readFileSync(record[2], 'utf8')) as Record<string, LinkResult>;
    const w = await recordChecks({ chainId, read, write, log: (l) => console.log(l), now: () => Math.floor(Date.now() / 1000) }, due, results);
    console.log(JSON.stringify({ mode: 'community-record', ...w }));
    return;
  }
  const urls = readRpcUrls('rpc_urls');
  if (!urls.length) throw new Error('no RPC: set the rpc_urls secret');
  const rpc = patientRpc(httpRpc(urls[0].reveal(), { label: 'a' }));
  const r = await indexCommunity({
    rpc, chainId, registry: cfg.registry, read, write,
    log: (l) => console.log(l),
    now: () => Math.floor(Date.now() / 1000),
    // WITH --posts NO OTHER SITE IS READ in this step, which holds the
    // endpoint and the data repo's token: the due links go to a file.
    checkLinks: !posts,
    fetch: pinnedFetch(),
    lookup: async (host) => (await dnsLookup(host, { all: true })).map((x) => x.address),
  });
  if (posts) writeFileSync(posts, JSON.stringify(r.due));
  console.log(JSON.stringify({ mode: 'community', ...r, due: r.due.length, refused: rpc.refused() }));
  if (r.failed) process.exitCode = 1;
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/index-community.ts')) {
  main().catch((e) => {
    console.error((e as Error).message);
    annotate('warning', 'communities.json', (e as Error).message);
    process.exit(1);
  });
}
