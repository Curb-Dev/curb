// A GRADUATED LAUNCH'S LOCKED POSITION, MEASURED ON THE CHAIN - NOT WORKED OUT.
//
// markets.js reckons what each locked graduation position holds of its asset
// from the position's liquidity, its ticks and the pool's price. Checking that
// with the same formula would check nothing (Codex, Sprint 2 review: the first
// test of it repeated the page's arithmetic, and a pool's active liquidity was
// taken for the position's). So this takes the position out, for real, on the
// fork - as its lock, in a snapshot that is then reverted:
//   1. DECREASE_LIQUIDITY by nothing, TAKE_PAIR: the fees the position has
//      accrued, collected to one address and set aside;
//   2. DECREASE_LIQUIDITY by all of it, TAKE_PAIR to a fresh address: what
//      that address then holds is the principal, to the unit, as v4 pays it.
// Nothing stays changed: the snapshot is reverted in every case.
//
// And mintNarrow puts a position of someone else's in the same pool, a few
// ticks either side of its price, through the position manager and Permit2 as
// any LP would - the case the page used to count as the launch's own.
require("../keccak.js");
require("../abi.js");
const { keccak256 } = globalThis.CurbKeccak;
const { T, encode } = globalThis.CurbAbi;

const PERMIT2 = "0x000000000022d473030f116ddee9f6b43ac78ba3";
const STATE_VIEW = "0xa3c0c9b65bad0b08107aa264b0f3db444b867a71";
const ACTIONS = { DECREASE_LIQUIDITY: "01", MINT_POSITION: "02", SETTLE_PAIR: "0d", TAKE_PAIR: "11" };

const sel = (sig) => keccak256("0x" + Buffer.from(sig).toString("hex")).slice(0, 10);
const word = (v) => BigInt.asUintN(256, BigInt(v)).toString(16).padStart(64, "0");
const addrWord = (a) => String(a).replace(/^0x/, "").toLowerCase().padStart(64, "0");
const wordsOf = (hex) => { const h = String(hex).replace(/^0x/, ""); const o = []; for (let i = 0; i + 64 <= h.length; i += 64) o.push(BigInt("0x" + h.slice(i, i + 64))); return o; };
const addrOf = (w) => "0x" + BigInt(w).toString(16).padStart(40, "0");
const fresh = (label) => "0x" + keccak256("0x" + Buffer.from("curb v4-lock " + label).toString("hex")).slice(-40);

module.exports = function v4(rpcRaw) {
  const call = (to, data) => rpcRaw("eth_call", [{ to, data }, "latest"]);
  async function send(from, to, data, value = 0n) {
    const hash = await rpcRaw("eth_sendTransaction", [{ from, to, data, value: "0x" + value.toString(16) }]);
    let r = null;
    for (let i = 0; i < 100 && !r; i++) { r = await rpcRaw("eth_getTransactionReceipt", [hash]); if (!r) await new Promise((s) => setTimeout(s, 100)); }
    if (!r || r.status !== "0x1") throw new Error("a transaction failed: " + to + " " + data.slice(0, 10));
    return r;
  }
  const balance = async (token, who) => wordsOf(await call(token, sel("balanceOf(address)") + addrWord(who)))[0];
  const modify = (actions, params) => sel("modifyLiquidities(bytes,uint256)") +
    encode([T.bytes, T.uint(256)], [encode([T.bytes, T.array(T.bytes)], ["0x" + actions.join(""), params]), (1n << 63n)]).slice(2);

  /// The lock and its position: { lock, pm, tokenId, liquidity, key: { currency0, currency1, fee, tickSpacing, hooks }, poolId }.
  async function lockOf(graduator, token) {
    const lock = addrOf(wordsOf(await call(graduator, sel("lockOf(address)") + addrWord(token)))[0]);
    if (/^0x0{40}$/.test(lock)) throw new Error("no lock recorded for " + token);
    const pm = addrOf(wordsOf(await call(lock, sel("positionManager()")))[0]);
    const tokenId = wordsOf(await call(lock, sel("tokenId()")))[0];
    const kw = wordsOf(await call(lock, sel("poolKeyView()")));
    const key = { currency0: addrOf(kw[0]), currency1: addrOf(kw[1]), fee: kw[2], tickSpacing: Number(BigInt.asIntN(24, kw[3])), hooks: addrOf(kw[4]) };
    const poolId = keccak256(encode([T.tuple([T.address, T.address, T.uint(24), T.int(24), T.address])],
      [[key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks]]));
    const liquidity = wordsOf(await call(pm, sel("getPositionLiquidity(uint256)") + word(tokenId)))[0];
    return { lock, pm, tokenId, liquidity, key, poolId };
  }

  /// THE LOCKED POSITION'S PRINCIPAL, as a removal pays it: { amount0, amount1, ...lockOf }.
  async function lockedPrincipal(graduator, token) {
    const p = await lockOf(graduator, token);
    const snap = await rpcRaw("evm_snapshot", []);
    try {
      await rpcRaw("anvil_impersonateAccount", [p.lock]);
      await rpcRaw("anvil_setBalance", [p.lock, "0x" + (10n ** 18n).toString(16)]);
      const fees = fresh("fees " + token), out = fresh("principal " + token);
      const take = (liq, to) => modify([ACTIONS.DECREASE_LIQUIDITY, ACTIONS.TAKE_PAIR], [
        encode([T.uint(256), T.uint(256), T.uint(128), T.uint(128), T.bytes], [p.tokenId, liq, 0n, 0n, "0x"]),
        encode([T.address, T.address, T.address], [p.key.currency0, p.key.currency1, to])]);
      await send(p.lock, p.pm, take(0n, fees));
      const before0 = await balance(p.key.currency0, out), before1 = await balance(p.key.currency1, out);
      await send(p.lock, p.pm, take(p.liquidity, out));
      return { ...p, amount0: (await balance(p.key.currency0, out)) - before0, amount1: (await balance(p.key.currency1, out)) - before1 };
    } finally {
      await rpcRaw("anvil_stopImpersonatingAccount", [p.lock]).catch(() => {});
      await rpcRaw("evm_revert", [snap]);
    }
  }

  /// The pool's price and tick, and its ACTIVE liquidity - what the page used to count.
  async function poolNow(poolId) {
    const s = wordsOf(await call(STATE_VIEW, sel("getSlot0(bytes32)") + poolId.slice(2)));
    const l = wordsOf(await call(STATE_VIEW, sel("getLiquidity(bytes32)") + poolId.slice(2)));
    return { sqrt: s[0], tick: Number(BigInt.asIntN(24, s[1])), active: l[0] };
  }

  /// A POSITION OF `liquidity` FROM `from`, one tick spacing below the pool's
  /// price to two above it: in range, so the pool's active liquidity takes it.
  /// `from` must hold enough of both currencies; Permit2 is approved here.
  async function mintNarrow(from, p, liquidity) {
    const { tick } = await poolNow(p.poolId);
    const ts = p.key.tickSpacing;
    const base = Math.floor(tick / ts) * ts;
    const tickLower = base - ts, tickUpper = base + 2 * ts;
    const max160 = (1n << 160n) - 1n, max48 = (1n << 48n) - 1n, max128 = (1n << 128n) - 1n;
    for (const c of [p.key.currency0, p.key.currency1]) {
      await send(from, c, sel("approve(address,uint256)") + addrWord(PERMIT2) + word((1n << 256n) - 1n));
      await send(from, PERMIT2, sel("approve(address,address,uint160,uint48)") + addrWord(c) + addrWord(p.pm) + word(max160) + word(max48));
    }
    const keyT = T.tuple([T.address, T.address, T.uint(24), T.int(24), T.address]);
    const mint = encode([keyT, T.int(24), T.int(24), T.uint(256), T.uint(128), T.uint(128), T.address, T.bytes],
      [[p.key.currency0, p.key.currency1, p.key.fee, p.key.tickSpacing, p.key.hooks], tickLower, tickUpper, liquidity, max128, max128, from, "0x"]);
    const settle = encode([T.address, T.address], [p.key.currency0, p.key.currency1]);
    await send(from, p.pm, modify([ACTIONS.MINT_POSITION, ACTIONS.SETTLE_PAIR], [mint, settle]));
    return { tickLower, tickUpper };
  }

  return { lockOf, lockedPrincipal, poolNow, mintNarrow, send, balance };
};
