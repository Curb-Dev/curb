// The index jobs' reads through an endpoint that refuses a burst
// (src/chain/patient.ts), and the failure note GitHub shows on the run's page
// (src/ops/annotate.ts). What is held, from the runs of 25 December 2026 that
// went red on the first "rate limit exceeded":
//   - an eth_call or a header refused as busy is asked again, on the same
//     endpoint, and the run ends as if it had been answered at once;
//   - a revert is an answer and is not asked again;
//   - eth_getLogs keeps its own waits (logs.ts): it is not waited for twice;
//   - an endpoint that stays down is not waited for launch by launch;
//   - the note names no endpoint and no secret.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { patientRpc } from '../src/chain/patient.ts';
import { RpcError, type Rpc } from '../src/chain/rpc.ts';
import { annotate, annotation } from '../src/ops/annotate.ts';
import { readRpcUrls } from '../src/ops/secrets.ts';
import { indexAll } from '../scripts/index-history.ts';
import { ROOT } from './helpers.ts';

/** The gateway's own refusal, as it was recorded (HTTP 429, code -32005). */
const busy = () => new RpcError('rate limit exceeded', { status: 429, code: -32005 });
const w = (x: bigint | string): string => (typeof x === 'bigint' ? x.toString(16) : x.toLowerCase().replace(/^0x/, '')).padStart(64, '0');

function scripted(answers: (Error | unknown)[]) {
  const asked: string[] = [], waits: number[] = [];
  const rpc: Rpc = { label: 'a', async request({ method }) {
    asked.push(method);
    const a = answers.shift();
    if (a instanceof Error) throw a;
    return a;
  } };
  return { asked, waits, rpc: patientRpc(rpc, { sleep: async (ms) => void waits.push(ms) }) };
}

test('a request refused as busy is asked again after a growing pause, and answers', async () => {
  const s = scripted([busy(), new RpcError('eth_call: request timed out'), new RpcError('bad gateway', { status: 502 }), '0x12']);
  assert.equal(await s.rpc.request({ method: 'eth_call' }), '0x12');
  assert.equal(s.asked.length, 4);
  assert.deepEqual(s.waits, [500, 1000, 2000]);
  assert.equal(s.rpc.refused(), 3);
  assert.equal(s.rpc.label, 'a');
});

test('a revert and a bad request are answers: neither is asked again', async () => {
  for (const e of [new RpcError('execution reverted: rate limit exceeded', { code: 3 }), new RpcError('invalid params', { code: -32602, status: 200 })]) {
    const s = scripted([e, '0x1']);
    await assert.rejects(s.rpc.request({ method: 'eth_call' }), e);
    assert.equal(s.asked.length, 1);
    assert.equal(s.rpc.refused(), 0);
  }
});

test('eth_getLogs is passed through: its reader waits for it, and is not made to wait twice; its refusals are counted', async () => {
  const s = scripted([busy(), new RpcError('invalid params', { code: -32602, status: 200 }), []]);
  await assert.rejects(s.rpc.request({ method: 'eth_getLogs' }), /rate limit/);
  assert.deepEqual([s.asked.length, s.waits.length, s.rpc.refused()], [1, 0, 1]);
  await assert.rejects(s.rpc.request({ method: 'eth_getLogs' }), /invalid params/);
  assert.equal(s.rpc.refused(), 1);
});

test('an endpoint that stays down costs one full wait, not one for every launch; one answer brings the patience back', async () => {
  const s = scripted([...Array(7).fill(0).map(busy), busy(), busy(), '0x1', busy(), '0x2']);
  await assert.rejects(s.rpc.request({ method: 'eth_call' }), /rate limit/);
  assert.deepEqual(s.waits, [500, 1000, 2000, 4000, 8000, 16000]);
  await assert.rejects(s.rpc.request({ method: 'eth_call' }), /rate limit/);
  await assert.rejects(s.rpc.request({ method: 'eth_getBlockByNumber' }), /rate limit/);
  assert.equal(s.waits.length, 6, 'a request to an endpoint known to be down was waited for');
  assert.equal(await s.rpc.request({ method: 'eth_call' }), '0x1');
  assert.equal(await s.rpc.request({ method: 'eth_call' }), '0x2');
  assert.equal(s.waits.length, 7);
});

/** A chain of one new launch that refuses the requests `refuse` picks. */
function gateway(refuse: (method: string, data: string, n: number) => boolean): Rpc {
  const REG = '0x86e9a01f3959a96469051ae1a73d5c09b0bac110', LENS = '0xe6f85a3e97dd2f1a58acba7a68a663e1f66c52c8';
  const TOKEN = '0xf8bdcd06f7a5939c8b2340e27419facdf16a407e', CURVE = '0x65cff633da0f81924242467d0c1404c6e0fea7e4', QUOTE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
  const n: Record<string, number> = {};
  return { label: 'a', async request({ method, params = [] }) {
    const data = method === 'eth_call' ? (params as any)[0].data.slice(0, 10) : '';
    const k = method + data;
    n[k] = (n[k] ?? 0) + 1;
    if (refuse(method, data, n[k])) throw busy();
    if (method === 'eth_getLogs') return [];
    if (method === 'eth_getBlockByNumber') {
      const b = (params as any)[0] === 'safe' ? 5000n : BigInt((params as any)[0]);
      return { number: '0x' + b.toString(16), timestamp: '0x' + (b * 2n).toString(16) };
    }
    const to = (params as any)[0].to;
    if (to === REG && data === '0x27cca59f') return '0x' + w(1n);
    if (to === REG && data === '0x7f5780c4') return '0x' + w(TOKEN);
    if (to === REG) return '0x' + [w(CURVE), ...Array(10).fill(w(0n)), w(2000n)].join('');
    if (to === LENS) return '0x' + [w(1n), w(CURVE), w(QUOTE), ...Array(13).fill(w(0n))].join('');
    if (to === QUOTE) return '0x' + w(6n);
    throw new Error('unexpected call');
  } };
}
const pass = (rpc: Rpc) => {
  const files = new Map<string, Uint8Array>(), said: string[] = [];
  return indexAll({ rpc, chainId: 8453, registry: '0x86e9a01f3959a96469051ae1a73d5c09b0bac110', lens: '0xe6f85a3e97dd2f1a58acba7a68a663e1f66c52c8',
    read: async (p) => files.get(p) ?? null, write: async (p, b) => void files.set(p, b), log: (l) => void said.push(l) }).then((r) => ({ r, files, said }));
};

test("the run that went red: decimals() refused after the logs were read. Now asked again, and the launch's numbers are written", async () => {
  const refuse = (_m: string, data: string, n: number) => data === '0x313ce567' && n <= 3;
  // AS IT WAS, so the test shows the failure it is about.
  const was = await pass(gateway(refuse));
  assert.deepEqual([was.r.failed, was.files.has('sharing/8453/history/checked.json'), was.files.has('sharing/8453/stats.json')], [1, true, false]);
  assert.match(was.said.join('\n'), /rate limit exceeded/);
  const now = await pass(patientRpc(gateway(refuse), { sleep: async () => {} }));
  assert.equal(now.r.failed, 0);
  assert.ok(now.files.has('sharing/8453/stats.json'));
});

test("a new launch's first block is found though the endpoint refuses one header in three", async () => {
  const refuse = (m: string, _d: string, n: number) => m === 'eth_getBlockByNumber' && n % 3 === 0;
  assert.equal((await pass(gateway(refuse))).r.failed, 1);
  const now = await pass(patientRpc(gateway(refuse), { sleep: async () => {} }));
  assert.equal(now.r.failed, 0);
  const file = JSON.parse(Buffer.from([...now.files].find(([p]) => /history\/0x/.test(p))![1]).toString());
  assert.equal(file.from, 1000, 'the launch at t=2000 on 2 s blocks starts at block 1,000');
});

test('every index job reads through it', () => {
  for (const f of ['index-history.ts', 'index-launches.ts', 'index-community.ts']) {
    const src = readFileSync(join(ROOT, 'scripts', f), 'utf8');
    const made = [...src.matchAll(/^.*\b(?:httpRpc|patientRpc)\(.*$/gm)].map((m) => m[0].trim());
    // THE HISTORY JOB keeps the endpoint without its waits as well, for the
    // blocks' times alone.
    assert.deepEqual(made, f === 'index-history.ts'
      ? ["const quick = httpRpc(urls[0].reveal(), { label: 'a' });", 'const rpc = patientRpc(quick);']
      : ["const rpc = patientRpc(httpRpc(urls[0].reveal(), { label: 'a' }));"], f);
    assert.equal((src.match(/\bquick\b(?!:|\?)/g) ?? []).length, f === 'index-history.ts' ? 4 : 0, f);
  }
});

test("the failure note is one line in GitHub's form, and holds no secret", () => {
  readRpcUrls('rpc_urls', { dir: '/nonexistent', env: { CURB_SHARER_RPC_URLS: 'https://rpc.example/v2/PATIENTKEY123' } });
  const line = annotation('error', 'history-index, a: b', 'launch 0: https://rpc.example/v2/PATIENTKEY123 said\r\n::error::50% off');
  assert.ok(!line.includes('PATIENTKEY123') && !/[\r\n]/.test(line), line);
  assert.match(line, /^::error title=history-index%2C a%3A b::launch 0: \S+ said%0D%0A::error::50%25 off$/);
  const said: string[] = [], was = console.log;
  console.log = (l: string) => void said.push(l);
  try {
    annotate('warning', 't', 'm', {});
    annotate('warning', 't', 'm', { GITHUB_ACTIONS: 'true' });
  } finally { console.log = was; }
  assert.deepEqual(said, ['::warning title=t::m']);
});
