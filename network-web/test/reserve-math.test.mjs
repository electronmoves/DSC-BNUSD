import test from 'node:test';
import assert from 'node:assert/strict';
import {shortfall,expectedEffective,mismatch} from '../src/reserve-math.mjs';
test('donations never increase backing',()=>{const a={actual:120n,accounted:100n,frozen:0n,effective:100n};assert.equal(expectedEffective(a),100n);assert.equal(shortfall(a),0n);assert.equal(mismatch(a),false)});
test('frozen liabilities and shortfall are independent of available reserves',()=>{const a={actual:90n,accounted:80n,frozen:20n,effective:70n};assert.equal(shortfall(a),10n);assert.equal(expectedEffective(a),70n);assert.equal(mismatch(a),false)});
test('frozen liabilities greater than actual holdings saturate effective reserve at zero',()=>{const a={actual:10n,accounted:5n,frozen:20n,effective:0n};assert.equal(expectedEffective(a),0n);assert.equal(shortfall(a),15n)});
test('detects a false effective reserve report',()=>{assert.equal(mismatch({actual:100n,accounted:95n,frozen:10n,effective:95n}),true)});
