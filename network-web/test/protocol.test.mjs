import test from "node:test";
import assert from "node:assert/strict";
import {
  STATE_NAMES,
  amount,
  ceilFee,
  hashTestReference,
  normalizeAddress,
  pretty,
  quoteMint,
  quoteRedeem,
} from "../src/protocol.js";

test("ceilFee rounds protocol fees strictly upward", () => {
  assert.equal(ceilFee(1000n, 10n), 1n);
  assert.equal(ceilFee(1001n, 10n), 2n);
  assert.equal(ceilFee(1000n, 0n), 0n);
});

test("quoteMint normalizes 6-decimal USDC and applies conservative min(1, price)", () => {
  const usdc = { decimals: 6, price: 998000000000000000n }; // $0.998
  const out = quoteMint(100_000000n, usdc, 0n); // 100 USDC
  assert.equal(out, 99_800000000000000000n); // 99.8 BNUSD

  const usdcAbove = { decimals: 6, price: 1004000000000000000n }; // $1.004 -> capped at $1.00
  assert.equal(quoteMint(100_000000n, usdcAbove, 0n), 100_000000000000000000n);
});

test("quoteRedeem applies conservative max(1, price) and ceil fee", () => {
  const usdc = { decimals: 6, price: 1000000000000000000n };
  const out = quoteRedeem(100_000000000000000000n, usdc, 10n); // 0.10% fee
  assert.equal(out, 99_900000n);
});

test("amount and normalizeAddress reject invalid inputs", () => {
  assert.throws(() => amount("-5"));
  assert.throws(() => amount("0"));
  assert.equal(amount("12.5", 6), 12_500000n);
  assert.throws(() => normalizeAddress("0x0000000000000000000000000000000000000000"));
  assert.throws(() => normalizeAddress("not-an-address"));
  assert.equal(pretty(1234_500000n, 6, 2), "1,234.5");
  assert.equal(STATE_NAMES.length, 10);
  assert.equal(hashTestReference("123456789012").length, 66);
});
