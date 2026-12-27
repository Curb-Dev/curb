// The deployment files hold rules too: the image (non-root, tini, the
// healthcheck, a pinned base), the compose file (read-only, no privileges,
// the keys only where they belong, separate data volumes) and the two
// GitHub workflows (main only, never on pull requests, pinned actions, one
// run at a time, environment-scoped secrets, the verifier without keys).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT } from './helpers.ts';

const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8');
const REPO = join(ROOT, '..', '..');
const wf = (name: string) => readFileSync(join(REPO, '.github', 'workflows', name), 'utf8');

/** Every secret file the service reads (secrets.ts, docker-compose.yml, RUNBOOK 8.2). */
const SECRET_FILES = ['publisher_key', 'pusher_key', 'guardian_key', 'rpc_urls', 'verifier_rpc_urls', 'data_repo_token', 'pin_tokens', 'alert_webhooks'];

function git(args: string[]): { status: number | null; out: string } | null {
  const r = spawnSync('git', args, { cwd: REPO, encoding: 'utf8' });
  if (r.error) return null; // no git here (not a checkout): nothing to hold
  return { status: r.status, out: r.stdout };
}

test('secrets are never committed: secrets/ and every secret file name are ignored, and none is tracked', (t) => {
  const top = git(['rev-parse', '--show-toplevel']);
  if (!top || top.status !== 0) return t.skip('not a git checkout');
  // the runbook's own layout, and the same folder anywhere else
  for (const p of ['services/sharer/secrets/publisher_key', 'services/sharer/secrets/rpc_urls', 'secrets/pin_tokens', 'services/sharer/deploy/secrets/x']) {
    assert.equal(git(['check-ignore', '-q', '--no-index', p])!.status, 0, `${p} is not ignored`);
  }
  for (const f of SECRET_FILES) assert.equal(git(['check-ignore', '-q', '--no-index', `services/sharer/${f}`])!.status, 0, `a loose ${f} is not ignored`);
  const tracked = git(['ls-files', '-z'])!.out.split('\0').filter(Boolean);
  const bad = tracked.filter((p) => /(^|\/)secrets\//.test(p) || SECRET_FILES.includes(p.split('/').at(-1)!));
  assert.deepEqual(bad, [], 'tracked secret paths');
});

/** The text of one top-level compose service (until the next service). */
function service(compose: string, name: string): string {
  const m = new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-z]+:\\n|\\n[a-z]+:\\n|$)`).exec(compose);
  assert.ok(m, `no service ${name}`);
  return m![1];
}

test('the image: a digest-pinned node:22-alpine, the unprivileged user, tini, /data, the healthcheck', () => {
  const d = read('Dockerfile');
  assert.match(d, /^ARG NODE_IMAGE=node:22-alpine@sha256:[0-9a-f]{64}$/m);
  assert.match(d, /^USER node$/m);
  assert.match(d, /^ENTRYPOINT \["\/sbin\/tini", "--", "node", "\/app\/src\/cli\.ts"\]$/m);
  assert.match(d, /^VOLUME \/data$/m);
  assert.match(d, /^HEALTHCHECK [^\n]*\\\n\s+CMD \["node", "\/app\/bin\/healthcheck\.mjs"\]/m);
  assert.match(d, /npm ci --omit=dev --ignore-scripts/);
  assert.ok(!/COPY \.\s/.test(d), 'never the whole context (no tests, no secrets folder)');
  const ign = read('.dockerignore');
  for (const x of ['secrets', 'test', 'node_modules', 'deploy']) assert.match(ign, new RegExp(`^${x}$`, 'm'));
});

test('compose: read-only, no new privileges, all capabilities dropped; keys only in the keeper; one data volume each', () => {
  const c = read('docker-compose.yml');
  const anchor = /x-sharer: &sharer\n([\s\S]*?)\nservices:/.exec(c)![1];
  assert.match(anchor, /read_only: true/);
  assert.match(anchor, /no-new-privileges:true/);
  assert.match(anchor, /cap_drop:\n\s+- ALL/);
  assert.match(anchor, /restart: unless-stopped/);
  assert.match(anchor, /max-size/);
  const keeper = service(c, 'keeper');
  const verifier = service(c, 'verifier');
  assert.match(keeper, /command: \["keeper", "--loop", "--interval=300"\]/);
  assert.match(keeper, /- publisher_key/);
  assert.match(keeper, /- pusher_key/);
  assert.match(verifier, /command: \["verify", "--loop"/);
  assert.ok(!/_key/.test(verifier), 'the verifier holds no key');
  assert.match(verifier, /source: verifier_rpc_urls\n\s+target: rpc_urls/, 'the verifier reads other providers');
  assert.match(keeper, /- keeper-data:\/data/);
  assert.match(verifier, /- verifier-data:\/data/);
  assert.ok(!/guardian/.test(c.replace(/^#.*$/gm, '')), 'the guardian is not run next to the keeper');
  assert.match(service(c, 'ipfs'), /profiles: \["ipfs"\]/);
  assert.match(service(c, 'ipfs'), /image: ipfs\/kubo:v[0-9.]+@sha256:[0-9a-f]{64}/);
});

for (const name of ['sharing-keeper.yml', 'sharing-verify.yml']) {
  test(`${name}: scheduled and manual only, default branch only, pinned actions, one at a time, 20 minutes, read-only token`, () => {
    const y = wf(name).replace(/^\s*#.*$/gm, ''); // the rules, not the comments
    const on =/\non:\n([\s\S]*?)\n\S/.exec(y)![1];
    assert.ok(!/pull_request/.test(y), 'never on a pull request');
    assert.ok(!/\bpush:/.test(on) && !/workflow_run|issue|repository_dispatch/.test(on), 'no other trigger');
    assert.match(on, /schedule:\n\s+- cron:/);
    assert.match(on, /workflow_dispatch/);
    assert.match(y, /\npermissions:\n\s+contents: read\n\n/);
    assert.match(y, /\nconcurrency:\n\s+group: sharing-(keeper|verify)\n\s+cancel-in-progress: false/);
    // the repository's default branch, never a branch name written down: a
    // master-default repository skipped every run of `refs/heads/main`
    const cond = /\n    if: (.+)\n/.exec(y)?.[1];
    assert.equal(cond, "github.event_name == 'schedule' || github.ref == format('refs/heads/{0}', github.event.repository.default_branch)", 'the job condition');
    assert.ok(!/refs\/heads\/(main|master)/.test(y), 'no branch name is hard-coded');
    assert.match(y, /timeout-minutes: 20/);
    const uses = [...y.matchAll(/uses: (\S+)/g)].map((m) => m[1]);
    assert.ok(uses.length >= 4);
    for (const u of uses) assert.match(u, /^actions\/[a-z-]+(\/(restore|save))?@[0-9a-f]{40}$/, `${u} is pinned to a commit`);
    assert.match(y, /persist-credentials: false/);
    assert.ok(!/secrets\.\w+/.test(y.split('steps:')[0]), 'no secret outside a step');
    // GitHub refuses the whole file at startup when a job's env names the
    // runner context ("Unrecognized named-value: 'runner'"): the first run of
    // both, 17 October 2026, never started. A step sets /data instead.
    assert.ok(!/\$\{\{\s*runner\./.test(y.split('steps:')[0]), 'no runner context outside a step');
    assert.match(y, /\n\s+run: echo "CURB_SHARER_DATA=\$RUNNER_TEMP\/sharer-data" >> "\$GITHUB_ENV"\n/, 'a step says where /data lives');
  });

  test(`${name}: /data is restored first and SAVED EVEN WHEN THE RUN FAILS`, () => {
    const y = wf(name).replace(/^\s*#.*$/gm, '');
    assert.ok(!/uses: actions\/cache@/.test(y), 'not the combined action: it saves only after a job that succeeded');
    const steps = y.split(/\n      - /).slice(1);
    const restore = steps.findIndex((s) => /uses: actions\/cache\/restore@/.test(s));
    const save = steps.findIndex((s) => /uses: actions\/cache\/save@/.test(s));
    const run = steps.findIndex((s) => /run: node src\/cli\.ts (keeper|verify) --once/.test(s));
    assert.ok(restore >= 0 && save >= 0 && run >= 0, 'restore, the tick and save are all there');
    assert.ok(restore < run && run < save, 'restore before the tick, save after it');
    assert.match(steps[save], /\n\s+if: always\(\)\n/, 'the save runs whether or not the tick failed');
    const key = (s: string) => /\n\s+key: (.+)/.exec(s)?.[1];
    assert.equal(key(steps[save]), key(steps[restore]), 'saved under the key the next run restores from');
    assert.match(key(steps[save])!, /-\$\{\{ github\.run_id \}\}$/, 'a fresh key per run (a cache entry is never overwritten)');
    assert.match(steps[restore], /restore-keys: \|\n\s+sharing-(keeper|verify)-data-\n/);
    assert.equal(/\n\s+path: (.+)/.exec(steps[save])?.[1], '${{ runner.temp }}/sharer-data');
  });
}

test('history-index.yml: scheduled and manual only, default branch only, pinned actions, one at a time, no key, secrets only in its step', () => {
  const y = wf('history-index.yml').replace(/^\s*#.*$/gm, '');
  const on = /\non:\n([\s\S]*?)\n\S/.exec(y)![1];
  assert.ok(!/pull_request/.test(y), 'never on a pull request');
  assert.ok(!/\bpush:/.test(on) && !/workflow_run|issue|repository_dispatch/.test(on), 'no other trigger');
  assert.match(on, /schedule:\n\s+- cron:/);
  assert.match(on, /workflow_dispatch/);
  assert.match(y, /\npermissions:\n\s+contents: read\n\n/);
  assert.match(y, /\nconcurrency:\n\s+group: history-index\n\s+cancel-in-progress: false/);
  assert.equal(/\n    if: (.+)\n/.exec(y)?.[1], "github.event_name == 'schedule' || github.ref == format('refs/heads/{0}', github.event.repository.default_branch)");
  assert.match(y, /timeout-minutes: 20/);
  assert.match(y, /environment: sharing-mainnet/);
  for (const u of [...y.matchAll(/uses: (\S+)/g)].map((m) => m[1])) assert.match(u, /^actions\/[a-z-]+@[0-9a-f]{40}$/, `${u} is pinned to a commit`);
  assert.match(y, /persist-credentials: false/);
  assert.ok(!/secrets\.\w+/.test(y.split('steps:')[0]), 'no secret outside a step');
  assert.ok(!/\$\{\{\s*runner\./.test(y.split('steps:')[0]), 'no runner context outside a step');
  assert.ok(!/_KEY:/.test(y), 'no key: it only reads the chain and writes the data repo');
  assert.match(y, /run: node scripts\/index-history\.ts\n/);
});

test('history-index.yml: the launches for agents run after the index, never turn it red, five minutes, no key', () => {
  const y = wf('history-index.yml').replace(/^\s*#.*$/gm, '');
  const steps = y.split(/\n      - /).slice(1);
  const at = steps.findIndex((s) => /^name: Index the launches for agents\n/.test(s));
  assert.ok(at > 0, 'the step is there');
  assert.ok(/run: node scripts\/index-history\.ts\n/.test(steps[at - 1]), 'right after the history index');
  assert.match(steps[at + 1], /^name: Index the launches' community posts\n/, 'before the community index');
  assert.match(steps[at], /^name: Index the launches for agents\n\s+if: \$\{\{ !cancelled\(\) \}\}\n\s+continue-on-error: true\n\s+timeout-minutes: 5\n/);
  assert.match(steps[at], /\n\s+CURB_SHARER_RPC_URLS: \$\{\{ secrets\.SHARING_RPC_URLS \}\}\n/);
  assert.match(steps[at], /\n\s+CURB_SHARER_DATA_REPO_TOKEN: \$\{\{ secrets\.SHARING_DATA_REPO_TOKEN \}\}\n/);
  assert.match(steps[at], /\n\s+run: node scripts\/index-launches\.ts\n/);
  assert.ok(!/_KEY\b|secrets\.(?!SHARING_RPC_URLS|SHARING_DATA_REPO_TOKEN)\w+/.test(steps[at]), 'no other secret, no key');
});

test("history-index.yml: the community index runs after the launches for agents and before the announcer, never turns the run red, no key", () => {
  const y = wf('history-index.yml').replace(/^\s*#.*$/gm, '');
  const steps = y.split(/\n      - /).slice(1);
  const at = steps.findIndex((s) => /^name: Index the launches' community posts\n/.test(s));
  assert.ok(at > 0, 'the step is there');
  assert.match(steps[at - 1], /^name: Index the launches for agents\n/, 'after the launches for agents');
  assert.match(steps[at], /^name: Index the launches' community posts\n\s+if: \$\{\{ !cancelled\(\) \}\}\n\s+continue-on-error: true\n\s+timeout-minutes: 8\n/);
  assert.match(steps[at], /\n\s+run: node scripts\/index-community\.ts --posts "\$RUNNER_TEMP\/community-due\.json"\n/, 'no other site read in the step with the secrets');
  assert.ok(!/_KEY\b|secrets\.(?!SHARING_RPC_URLS|SHARING_DATA_REPO_TOKEN)\w+/.test(steps[at]), 'no other secret, no key');
  // THE STEP THAT READS STRANGERS' SITES HOLDS NO SECRET (Codex, final review, risk B).
  assert.match(steps[at + 1], /^name: Check the community links\n\s+if: \$\{\{ !cancelled\(\) \}\}\n\s+continue-on-error: true\n/);
  assert.match(steps[at + 1], /\n\s+run: node scripts\/index-community\.ts --check "\$RUNNER_TEMP\/community-due\.json" "\$RUNNER_TEMP\/community-checks\.json"\n/);
  assert.ok(!/secrets\.|env:|_KEY|TOKEN|github\.token/.test(steps[at + 1]), 'no secret, no environment, no token');
  // THE RESULTS ARE RECORDED WITH THE DATA REPO'S TOKEN ONLY - no endpoint.
  assert.match(steps[at + 2], /^name: Record the community link checks\n\s+if: \$\{\{ !cancelled\(\) \}\}\n\s+continue-on-error: true\n/);
  assert.match(steps[at + 2], /\n\s+run: node scripts\/index-community\.ts --record "\$RUNNER_TEMP\/community-due\.json" "\$RUNNER_TEMP\/community-checks\.json"\n/);
  assert.ok(!/secrets\.(?!SHARING_DATA_REPO_TOKEN)\w+|_KEY/.test(steps[at + 2]), 'the data repo token only');
  assert.match(steps[at + 3], /^name: Announce public product events\n/, 'before the announcer');
});

test('history-index.yml: each run asks for the next after the index, passed or failed, with only the right to start a workflow', () => {
  const y = wf('history-index.yml').replace(/^\s*#.*$/gm, '');
  const at = y.indexOf('\n  next:\n');
  assert.ok(at > y.indexOf('\n  index:\n') && y.indexOf('\n  index:\n') > 0, 'a job "next" after the job "index"');
  const job = y.slice(at);
  assert.ok(!/\n  \w+:\n/.test(job.slice(1)), 'it is the last job');
  assert.match(job, /\n    needs: index\n/, 'after the index');
  assert.match(job, /\n    if: \$\{\{ !cancelled\(\) && github\.ref == format\('refs\/heads\/\{0\}', github\.event\.repository\.default_branch\) \}\}\n/,
    'whether the index passed or failed, never once cancelled, and only on the default branch');
  assert.match(job, /\n    permissions:\n      actions: write\n    steps:/, 'only the right to start a workflow');
  assert.ok(!/secrets\.|environment:|_KEY|contents: write/.test(job), 'no secret, no environment, no key, no write to the repository');
  assert.match(job, /\n\s+GH_TOKEN: \$\{\{ github\.token \}\}\n/);
  // nine minutes, the keeper and the verifier started halfway through them
  const waits = [...job.matchAll(/\n {10}sleep (\d+)\n/g)].map((m) => Number(m[1]));
  assert.deepEqual(waits, [270, 270], 'about fifteen minutes from one run to the next');
  assert.match(job, /\n {10}sleep 270\n {10}for other in sharing-keeper\.yml sharing-verify\.yml; do\n {12}gh workflow run "\$other" --ref "\$BRANCH" \|\| echo "::warning [^\n]+\n {10}done\n {10}sleep 270\n/,
    'one that cannot be started is a warning: the chain goes on');
  for (const other of ['sharing-keeper.yml', 'sharing-verify.yml']) assert.match(wf(other), /\n  workflow_dispatch: \{\}\n/, other + ' can be started');
  assert.match(job, /\n\s+gh workflow run history-index\.yml --ref "\$BRANCH" && exit 0\n/, 'this workflow, on the default branch');
  assert.match(job, /\n\s+BRANCH: \$\{\{ github\.event\.repository\.default_branch \}\}\n/);
  assert.match(job, /\n\s+timeout-minutes: 15\n/);
  // The chain needs the schedule as its restart and the group as its fold.
  assert.match(y, /schedule:\n\s+- cron:/);
  assert.match(y, /\nconcurrency:\n\s+group: history-index\n\s+cancel-in-progress: false/);
});

test('the keeper workflow: the sharing-mainnet environment, the standby flag, the keys from secrets', () => {
  const y = wf('sharing-keeper.yml');
  assert.match(y, /environment: sharing-mainnet/);
  assert.match(y, /run: node src\/cli\.ts keeper --once --standby/);
  assert.match(y, /CURB_SHARER_PUBLISHER_KEY: \$\{\{ secrets\.SHARING_PUBLISHER_KEY \}\}/);
  assert.match(y, /CURB_SHARER_PUSHER_KEY: \$\{\{ secrets\.SHARING_STANDBY_PUSHER_KEY \}\}/);
  assert.match(y, /npm ci --omit=dev --ignore-scripts/);
});

test("the repository's test gate runs the keeper's suite from the lockfile, and stops when it fails", () => {
  const sh = readFileSync(join(REPO, 'script', 'b20', 'test-all.sh'), 'utf8').replace(/^\s*#.*$/gm, '');
  assert.match(sh, /\(cd services\/sharer && npm ci [^\n&]*&& npm run check\) \\\n\s+\|\| die /, 'npm ci, then npm run check, or the gate dies');
  assert.ok(sh.indexOf('npm run check') < sh.indexOf('base-forge test'), 'before the forge suites (it needs no node)');
});

test('the verify workflow: its own environment, no key, verify --once', () => {
  const y = wf('sharing-verify.yml');
  assert.match(y, /environment: sharing-verify/);
  assert.match(y, /run: node src\/cli\.ts verify --once/);
  assert.ok(!/_KEY\b/.test(y), 'no key of any kind');
});

for (const name of ['sharing-keeper.yml', 'sharing-verify.yml']) {
  test(`${name}: every run of the service has a step limit, and they end inside the job's 20 minutes, so the save after them runs`, () => {
    const y = wf(name).replace(/^\s*#.*$/gm, '');
    assert.match(y, /\n    timeout-minutes: 20\n/, "the job's own limit");
    const steps = y.split(/\n      - /).slice(1);
    const runs = steps.filter((s) => /\n\s+run: (\|[\s\S]*node src\/cli\.ts|node src\/cli\.ts)/.test(s));
    assert.ok(runs.length >= 1, 'the service runs');
    let sum = 0;
    for (const s of runs) {
      const m = /\n        timeout-minutes: (\d+)\n/.exec(s);
      assert.ok(m, `a step limit on: ${s.split('\n')[0]}`);
      sum += Number(m![1]);
    }
    assert.ok(sum <= 18, `the service's steps take at most ${sum} of the job's 20 minutes: 2 are left for the set-up and the save`);
  });
}
