// The personal pages' reads (web/personal.js, Sprint 3), run on their own - the
// file as the site serves it - in a sandbox with a bare window and a reader
// whose answers are given here: a figure that did not answer is never a figure
// of nothing. The pages around them are covered by web/e2e/personal.spec.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { ROOT } from './helpers.ts';

const WEB = join(ROOT, '..', '..', 'web');
function load(): any {
  const box: any = { window: {}, TextEncoder, TextDecoder };
  box.window.window = box.window;
  vm.createContext(box);
  for (const f of ['abi.js', 'keccak.js', 'personal.js']) {
    vm.runInContext(readFileSync(join(WEB, f), 'utf8').replace(/^﻿/, ''), box, { filename: f });
  }
  return box.window.CurbPersonal;
}
const P = load();

const hex = (n: bigint | number, bytes = 32) => '0x' + BigInt(n).toString(16).padStart(bytes * 2, '0');
const addr = (n: number) => hex(n, 20);
const CREATOR = addr(102), QUOTE = addr(7), CURVE = addr(30), HOOK = addr(31), ESCROW = addr(20);

/** A reader whose eth_calls answer by selector: `escrow` is what feeEscrow() gives. */
function reader(escrow: string | null) {
  return {
    calls: async (list: { to: string; data: string }[]) => list.map((c) => {
      if (c.data === P.SEL.feeEscrow) return escrow;
      if (c.data.startsWith(P.SEL.escrowBalanceOf)) return hex(50);
      return hex(0);
    }),
  };
}
const claim = async (escrow: string | null) =>
  (await P.readClaimable(reader(escrow), CREATOR, [{ quote: QUOTE, status: 3, curve: CURVE, hook: HOOK }])).get(QUOTE);

// AN ESCROW ADDRESS THAT DID NOT ANSWER (Codex, final review 06): what the
// escrow holds is then not read - the asset says part could not be read - and
// is not an escrow of nothing. A curve that answers the zero address has no
// escrow, and that is a figure read.
test('an escrow address that did not answer is a figure not read, not an escrow of nothing', async () => {
  const read = await claim(hex(BigInt(ESCROW)));
  assert.equal(read.amount, 50n);
  assert.equal(read.failed, 0);
  const missed = await claim(null);
  assert.ok(missed.failed > 0, 'the lookup that did not answer is counted failed');
  const none = await claim(hex(0));
  assert.equal(none.failed, 0, 'no escrow at all is read, not failed');
  assert.equal(none.amount, 0n);
});

// A BALANCE THAT DID NOT ANSWER IS NULL, NOT 0 (Codex, final review 02): the
// portfolio tells the two apart (web/e2e/personal.spec.js holds the page).
test('a balance that did not answer is null; a balance of 0 is 0', async () => {
  const T1 = addr(201), T2 = addr(202);
  const r = { calls: async (list: { to: string }[]) => list.map((c) => (c.to === T1 ? null : hex(0))) };
  const got = await P.readBalances(r, CREATOR, [{ token: T1 }, { token: T2 }]);
  assert.equal(got.get(T1), null);
  assert.equal(got.get(T2), 0n);
});
