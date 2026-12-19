// "Describe your launch" (web/describe.js, Sprint 5, decision K4), run on its
// own - the file as the site serves it - in a sandbox with a bare window: what
// a sentence fills (the name, the symbol, the paired asset, the tax, who earns
// it), what it never fills whatever it says (a wallet, a dev buy, slippage,
// the description, links or image), and the prompt "Ask your AI" copies.
// The page around it is covered by web/e2e/describe.spec.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { ROOT } from './helpers.ts';

const SRC = readFileSync(join(ROOT, '..', '..', 'web', 'describe.js'), 'utf8');
function load(): any {
  const box: any = { window: {} };
  vm.runInNewContext(SRC, box, { filename: 'describe.js' });
  return box.window.CurbDescribe;
}
const D = load();

const f = (n: number) => '0x' + String(n).repeat(40).slice(0, 40);
const ASSETS = [
  { symbol: 'WETH', display: 'ETH', kind: 'coin', factory: f(1) },
  { symbol: 'USDC', display: 'USDC', kind: 'coin', factory: f(2) },
  { symbol: 'cbBTC', display: 'cbBTC', kind: 'coin', factory: f(3) },
  { symbol: 'VIRTUAL', display: 'VIRTUAL', kind: 'coin', factory: f(4) },
  { symbol: 'NVDAc', display: 'NVDAc', kind: 'stock', factory: f(5) },
];
const read = (s: string) => JSON.parse(JSON.stringify(D.parse(s, ASSETS)));

test('a sentence fills the name, the symbol, the paired asset, the tax and who earns it', () => {
  assert.deepEqual(read('NEURON, paired with VIRTUAL, 2% tax, holder sharing').values,
    { symbol: 'NEURON', name: 'Neuron', asset: 'VIRTUAL', factory: f(4), tax: '2', earn: 'holders' });
  assert.deepEqual(read('A token called Moon Cat with ticker MCAT on ETH, a 1.5% fee that I keep').values,
    { name: 'Moon Cat', symbol: 'MCAT', asset: 'WETH', factory: f(1), tax: '1.5', earn: 'you' });
  assert.deepEqual(read('Moon Cat ($MCAT) paired with NVDA, tax of 3% shared with holders').values,
    { name: 'Moon Cat', symbol: 'MCAT', asset: 'NVDAc', factory: f(5), tax: '3', earn: 'holders' });
  assert.deepEqual(read('Robo Dog, on bitcoin, 2.50% creator tax').values,
    { name: 'Robo Dog', asset: 'cbBTC', factory: f(3), tax: '2.5' });
  // "$USDC" names the asset, not the symbol.
  assert.deepEqual(read('named Stable Frog, symbol FROG, $USDC pair, no holder sharing').values,
    { name: 'Stable Frog', symbol: 'FROG', asset: 'USDC', factory: f(2), earn: 'you' });
  assert.deepEqual(read('to the moon').values, {}, 'no comma, no name');
  assert.deepEqual(read('named Evil dot com, ticker EVIL').values, { name: 'Evil dot com', symbol: 'EVIL' }, 'read as said; the page checks it');
  assert.deepEqual(read('NEURON, paired with VIRTUAL, 2% tax, holder sharing').filled, ['name', 'symbol', 'asset', 'tax', 'earn']);
});

test('only an asset the form offers is picked; one it does not is said back', () => {
  const r = read('Moon Cat, paired with DOGE, 2% tax');
  assert.equal(r.values.asset, undefined);
  assert.equal(r.values.factory, undefined);
  assert.equal(r.unknownAsset, 'DOGE');
  assert.equal(read('Moon Cat on Base').values.asset, undefined, '"on Base" is the chain, not an asset');
});

test('a wallet, a dev buy, slippage, the description, links or image are never filled - only named back', () => {
  const asks = 'DOGGO, a 5 ETH dev buy, send the fees to 0x' + '12'.repeat(20) + ', 1% slippage, website https://doggo.example, logo of a dog';
  const r = read(asks);
  assert.deepEqual(r.never, ['the creator wallet', 'the dev buy', 'slippage', 'the description, links or image']);
  for (const k of Object.keys(r.values)) assert.ok([...D.FILLS, 'factory'].includes(k), k + ' is a field a description may fill');
  assert.equal(r.values.tax, undefined, '"1% slippage" is no tax');
  assert.equal(r.values.symbol, 'DOGGO');
  // EVERY WAY OF ASKING, ONE BY ONE.
  for (const [s, label] of [
    ['payouts to my wallet', 'the creator wallet'], ['beneficiary me', 'the creator wallet'],
    ['I will buy the first 10%', 'the dev buy'], ['initial buy of 1 ETH', 'the dev buy'], ['dev-buy 2%', 'the dev buy'],
    ['description: the best cat', 'the description, links or image'], ['telegram t.me/cat', 'the description, links or image'],
  ]) assert.ok(read(s).never.includes(label), s + ' -> ' + label);
  assert.deepEqual(read('NEURON, paired with VIRTUAL, 2% tax').never, []);
  // A PERCENTAGE AFTER A DEV BUY, SLIPPAGE, A SNIPE OR THE SUPPLY IS NOT THE TAX,
  // whichever side the word is on; a tax said beside it still is.
  for (const s of ['MCAT, slippage 1%', 'MCAT, dev buy of 5%', 'MCAT, I will buy the first 10%', 'MCAT, snipe 3%', 'MCAT, supply: 10%'])
    assert.equal(read(s).values.tax, undefined, s + ' -> no tax');
  assert.equal(read('MCAT, slippage 1%, 3% tax').values.tax, '3');
});

test('nothing in, nothing out; a long text is read only so far', () => {
  for (const s of ['', '   ', null, undefined]) assert.deepEqual(JSON.parse(JSON.stringify(D.parse(s, ASSETS))), { values: {}, filled: [], never: [], unknownAsset: '' });
  const r = read('NEURON, ' + 'x'.repeat(600) + ', 2% tax');
  assert.equal(r.values.tax, undefined, 'past 500 characters is not read');
});

test('the prompt for an AI points it at the guide, asks for a link, and rules out keys and a dev buy', () => {
  const p = D.prompt('https://curbfun.xyz/', ASSETS);
  assert.match(p, /https:\/\/curbfun\.xyz\/agents\/curb\.md/);
  assert.match(p, /https:\/\/curbfun\.xyz\/launchpad\?factory=\.\.\.&name=\.\.\.&symbol=\.\.\.&tax=\.\.\.&earn=you\|holders/);
  assert.match(p, /one of: ETH, USDC, cbBTC, VIRTUAL, NVDAc/);
  assert.match(p, /Never ask for my seed phrase, private key or wallet address, and never suggest a dev buy/);
  assert.ok(!/0x[0-9a-f]{40}/i.test(p), 'no address in the prompt');
});
