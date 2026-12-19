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

import { lookup as dnsLookup } from 'node:dns/promises';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { keccak256, toFunctionSelector } from 'viem';
import { getLogsAdaptive, LogWindow, type RawLog } from '../src/chain/logs.ts';
import { httpRpc, type Rpc } from '../src/chain/rpc.ts';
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
export interface Check { ok: boolean; at: number; how: string }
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
export async function verifyLink(d: CheckDeps, l: Pick<Link, 'field' | 'value' | 'proof'>, token: string): Promise<{ ok: boolean; how: string }> {
  if (l.field === 'website') {
    if (has(await fetchText(d, l.value), token)) return { ok: true, how: 'page' };
    const origin = new URL(l.value).origin;
    if (has(await fetchText(d, origin + '/.well-known/curb.txt'), token)) return { ok: true, how: 'well-known' };
    return { ok: false, how: 'the page does not name the token' };
  }
  if (l.field === 'x') {
    if (!l.proof) return { ok: false, how: 'no post named' };
    const text = await fetchText(d, 'https://publish.twitter.com/oembed?omit_script=true&dnt=true&url=' + encodeURIComponent(l.proof));
    if (!text) return { ok: false, how: 'the post could not be read' };
    try {
      const j = JSON.parse(text) as { author_url?: string; html?: string };
      const handle = l.value.split('/').pop()!.toLowerCase();
      const author = String(j.author_url || '').toLowerCase().replace(/\/+$/, '').split('/').pop();
      if (author !== handle) return { ok: false, how: 'the post is by another account' };
      return has(String(j.html || ''), token) ? { ok: true, how: 'post' } : { ok: false, how: 'the post does not name the token' };
    } catch {
      return { ok: false, how: 'the post could not be read' };
    }
  }
  if (l.field === 'telegram') {
    const name = l.value.split('/').pop()!;
    if (l.proof) {
      const post = l.proof.split('/').slice(-2).join('/');
      const text = await fetchText(d, l.proof + '?embed=1&mode=tme');
      if (text && text.toLowerCase().includes(('data-post="' + post + '"').toLowerCase()) && has(text, token)) return { ok: true, how: 'post' };
      return { ok: false, how: 'the post does not name the token' };
    }
    const page = await fetchText(d, 'https://t.me/' + name);
    const m = page && (page.match(/<meta property="og:description" content="([^"]*)"/i) || page.match(/class="tgme_page_description[^"]*"[^>]*>([\s\S]*?)<\/div>/i));
    return m && has(m[1], token) ? { ok: true, how: 'description' } : { ok: false, how: 'the channel does not name the token' };
  }
  return { ok: false, how: 'not checked' };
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
}

const empty = (chainId: number, token: string, creator: string): CommunityFile =>
  ({ schema: SCHEMA, chainId, token, creator, posts: [], links: [], checks: {}, proposals: [] });

/** THE LIST'S ENTRY FOR A LAUNCH, from its file. */
export function entryOf(R: Rules, f: CommunityFile): ListEntry {
  const profile = R.profileOf(f.links) as Record<string, Link>;
  const fields = Object.keys(profile).sort();
  const verified = fields.filter((k) => f.checks[profile[k].uid]?.ok).sort();
  const due = fields.filter((k) => k !== 'note').map((k) => (f.checks[profile[k].uid]?.at ?? 0) + (f.checks[profile[k].uid] ? RECHECK_AFTER : 0));
  return {
    updates: f.posts.length,
    last: f.posts.reduce((m, p) => Math.max(m, p.time), 0),
    proposals: f.proposals.length,
    ends: f.proposals.reduce((m, p) => Math.max(m, p.ends), 0),
    links: fields,
    verified,
    nextCheck: due.length ? Math.min(...due) : 0,
  };
}

/** One pass: the new posts, then the links due a check. */
export async function indexCommunity(d: CommunityDeps): Promise<{ posts: number; written: number; failed: number; checked: number }> {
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
  if (!count) return { posts: 0, written: 0, failed: 0, checked: 0 };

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
      d.log(`${token}: ${(e as Error).message}`);
    }
  }

  // THE LINKS DUE A CHECK, oldest due first, at most CHECKS_PER_RUN.
  let checked = 0;
  const due = [...new Set([...files.keys(), ...Object.keys(launches)])]
    .filter((t) => creators.has(t))
    .map((t) => ({ t, at: files.has(t) ? entryOf(R, files.get(t)!).nextCheck : launches[t].nextCheck, any: files.has(t) ? entryOf(R, files.get(t)!).links.some((k) => k !== 'note') : launches[t].links.some((k) => k !== 'note') }))
    .filter((x) => x.any && x.at <= now)
    .sort((a, b) => a.at - b.at);
  for (const { t } of due) {
    if (checked >= CHECKS_PER_RUN) break;
    try {
      let f = files.get(t) ?? parseCommunity(await d.read(communityPath(d.chainId, t)), d.chainId, t);
      if (!f) continue;
      const profile = R.profileOf(f.links) as Record<string, Link>;
      const checks: Record<string, Check> = {};
      for (const [field, l] of Object.entries(profile)) {
        if (field === 'note') continue;
        const was = f.checks[l.uid];
        if (was && was.at + RECHECK_AFTER > now) { checks[l.uid] = was; continue; }
        if (checked >= CHECKS_PER_RUN) { if (was) checks[l.uid] = was; continue; }
        const v = await verifyLink(d, l, t);
        checked++;
        checks[l.uid] = { ok: v.ok, at: now, how: v.how };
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
    const f = files.get(t);
    if (!f) continue;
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
  return { posts, written, failed, checked };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const dry = argv[0] === '--dry' ? argv[1] : '';
  const cfg = loadOpsConfig(process.env.CURB_SHARER_CONFIG || 'deploy/sharer.json');
  const urls = readRpcUrls('rpc_urls');
  if (!urls.length) throw new Error('no RPC: set the rpc_urls secret');
  const rpc = httpRpc(urls[0].reveal(), { label: 'a' });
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
  const r = await indexCommunity({
    rpc, chainId, registry: cfg.registry, read, write,
    log: (l) => console.log(l),
    now: () => Math.floor(Date.now() / 1000),
    fetch: globalThis.fetch,
    lookup: async (host) => (await dnsLookup(host, { all: true })).map((x) => x.address),
  });
  console.log(JSON.stringify({ mode: 'community', ...r }));
  if (r.failed) process.exitCode = 1;
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/index-community.ts')) {
  main().catch((e) => {
    console.error((e as Error).message);
    process.exit(1);
  });
}
