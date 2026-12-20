// The browser notifications (web/notify.js, Sprint 3), run on their own - the
// file as the site serves it - in a sandbox whose watch list, prices and
// storage are given here. Held here (Codex, final review 10): a token whose
// notifications are turned off keeps no mark, so turned on again - even when
// it was the last one watched - it starts from the price then, and a move made
// while it was off is not said as a move. The page around it is covered by
// web/e2e/personal.spec.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { ROOT } from './helpers.ts';

const SRC = readFileSync(join(ROOT, '..', '..', 'web', 'notify.js'), 'utf8');
const TOKEN = '0x' + '70'.repeat(20), OTHER = '0x' + '71'.repeat(20);
const hex = (n: bigint) => '0x' + n.toString(16).padStart(64, '0');

function page() {
  const store = new Map<string, string>();
  const st: any = { rules: [] as any[], price: 10n };
  const box: any = {
    console, JSON, Date, Number, Math, isFinite, BigInt,
    setInterval: () => 1, clearInterval: () => {}, setTimeout: () => 0,
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) },
    location: {},
    addEventListener: () => {},
    fetch: async (_url: string, req: any) => {
      const data = JSON.parse(req.body).params[0].data;
      return { json: async () => ({ result: data === box.CurbPersonal.SEL.launchCount ? hex(2n) : hex(50n) }) };
    },
  };
  box.window = box;
  box.Notification = class { static permission = 'granted'; constructor() {} };
  box.CurbBar = { config: () => ({ lens: '0x' + 'ee'.repeat(20), rpc: 'https://node.example' }), withConfig: (x: string) => x };
  box.CurbPersonal = {
    SEL: { registry: '0x7b103999', launchCount: '0x1d4c7e1a', launchPage: '0x00000001', getSlot0: '0x00000002' },
    STATE_VIEW: '0x' + 'aa'.repeat(20),
    isAddr: (a: string) => /^0x[0-9a-fA-F]{40}$/.test(String(a || '')),
    same: (a: string, b: string) => String(a).toLowerCase() === String(b).toLowerCase(),
    shortAddr: (a: string) => a.slice(0, 6),
    watchList: () => st.rules,
    decodePage: () => [TOKEN, OTHER].map((token) => ({ token, status: 1, quoteReserve: st.price, tokenReserve: 1n, threshold: 100n, realQuoteReserve: 1n })),
  };
  vm.createContext(box);
  vm.runInContext(SRC, box, { filename: 'notify.js' });
  return { N: box.CurbNotify, st };
}

test('a watch turned off and on again starts from the price then - also when it was the last one', async () => {
  const { N, st } = page();
  const on = { token: TOKEN, sym: 'TEST', notify: true, move: 10 };
  st.rules = [on];
  assert.equal(await N.check(), 0, 'first sight: the mark, nothing said');
  assert.equal(N.marks()[TOKEN].p, 10);
  // TURNED OFF - the last one watched - while the price moves 50%.
  st.rules = [];
  await N.check();
  assert.equal(N.marks()[TOKEN], undefined, 'no mark kept for a token not watched');
  st.price = 15n;
  st.rules = [on];
  assert.equal(await N.check(), 0);
  assert.equal(N.said.length, 0, 'the move made while it was off is not said');
  assert.equal(N.marks()[TOKEN].p, 15, 'a new baseline');
  // WATCHED, IT MOVES: said.
  st.price = 20n;
  assert.equal(await N.check(), 1);
  assert.match(N.said[0].title, /up 33\.3%/);
});

test('a watch turned off beside another still watched keeps no mark either', async () => {
  const { N, st } = page();
  const a = { token: TOKEN, sym: 'A', notify: true, move: 10 }, b = { token: OTHER, sym: 'B', notify: true, move: 10 };
  st.rules = [a, b];
  await N.check();
  st.rules = [b, { ...a, notify: false }];
  N.start();
  assert.equal(N.marks()[TOKEN], undefined, 'turning it off drops its mark at once');
  assert.ok(N.marks()[OTHER], 'the other keeps its own');
});
