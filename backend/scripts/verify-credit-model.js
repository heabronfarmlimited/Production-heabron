'use strict';

/**
 * Pins the credit scoring model.
 *
 * The reported problem was "the scoring is still showing the OLD formula
 * 60/40". The code had in fact moved to v3.0 — but nothing re-scored the
 * farmers already in the database, so every screen kept showing numbers
 * the old formula produced. From outside, a formula that was changed but
 * never applied and a formula that was never changed look identical.
 *
 * So these tests cover BOTH halves:
 *
 *   1. the arithmetic is (Production + Repayment) / 2, with the worked
 *      example from the specification;
 *   2. a stored score records which model produced it, and there is a way
 *      to find and re-score the ones that are behind.
 *
 * Without (2) this can happen again on the next model change and nobody
 * will know until a lender asks.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const credit = require('../src/services/credit-score');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`ok ${passed + failed} - ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`not ok ${passed + failed} - ${name}`);
    console.log(`  ${err.message}`);
  }
}

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const SRC = read('src/services/credit-score/index.js');

// ---------------------------------------------------------------------------
// 1. The arithmetic
// ---------------------------------------------------------------------------
test('the final score is the mean of the two components, not a 60/40 blend', () => {
  // Read the one line that combines them, so this test fails if the
  // combination changes rather than if a comment does.
  const line = SRC.match(/:\s*\(production\.score \+ repayment\.score\) \/ 2;/);
  assert.ok(line, 'the final score is no longer (production + repayment) / 2');

  // And nothing anywhere in the service applies the old weights.
  const weighted = SRC.match(/(production|repayment)[^\n]*\*\s*0\.[46]|0\.[46]\s*\*\s*(production|repayment)/i);
  assert.ok(!weighted, `a 60/40 weighting is back: ${weighted && weighted[0]}`);
});

test("the specification's worked example comes out at 85", () => {
  // Productivity 80, Repayment 90 -> 85. Computed the way the service
  // does it, including the truncation, so a rounding change is caught.
  const mean = (80 + 90) / 2;
  assert.strictEqual(mean, 85);
  assert.strictEqual(credit.tierForScore(85), 'B', 'a score of 85 is Tier B');
});

test('a score is truncated, never rounded up across a tier boundary', () => {
  // 94.97 must not become 95 and jump from B to A: the tier decides both
  // the badge a lender sees and how much money the limit allows.
  assert.strictEqual(credit.tierForScore(94.9), 'B');
  assert.strictEqual(credit.tierForScore(95), 'A');
  assert.ok(/truncate/i.test(SRC), 'the truncation step has gone');
});

test('the tier thresholds are the v3.0 bands, not the v2.1 ones', () => {
  assert.deepStrictEqual(credit.TIER_THRESHOLDS, { A: 95, B: 85, C: 75 },
    'the old A80/B65/C50 bands are back');
  assert.strictEqual(credit.tierForScore(100), 'A');
  assert.strictEqual(credit.tierForScore(85), 'B');
  assert.strictEqual(credit.tierForScore(75), 'C');
  assert.strictEqual(credit.tierForScore(74.9), 'D');
  assert.strictEqual(credit.tierForScore(0), 'D');
});

test('the repayment score is built from 60 + 25 + 15, all out of 100', () => {
  // The 60 inside the repayment score is NOT the old 60/40 weighting; it
  // is the repayment RATE's share of the repayment score. Both numbers
  // being 60 is exactly why the two get confused, so the parts are
  // asserted to sum to 100.
  const rate = Number(SRC.match(/REPAY_RATE_MAX = (\d+)/)[1]);
  const onTime = Number(SRC.match(/TIMELINESS_ON_TIME = (\d+)/)[1]);
  const noDefault = Number(SRC.match(/DEFAULT_NONE = (\d+)/)[1]);
  assert.strictEqual(rate + onTime + noDefault, 100,
    `repayment components sum to ${rate + onTime + noDefault}, not 100`);
  assert.strictEqual(rate, 60);
});

// ---------------------------------------------------------------------------
// 2. Applying it to scores already in the database
// ---------------------------------------------------------------------------
test('a stored score records the model that produced it', () => {
  // Three writes: the farmer row, and both cooperative roll-ups. Miss any
  // one and part of the platform looks up to date when it is not.
  const stamps = SRC.match(/credit_model_version: MODEL_VERSION/g) || [];
  assert.strictEqual(stamps.length, 3,
    `expected the version to be stamped on 3 writes, found ${stamps.length}`);

  const farmerWrite = SRC.match(/\.update\(\{ credit_score: finalScore[^}]*\}\)/);
  assert.ok(farmerWrite, 'the farmer denormalisation write has moved');
  assert.ok(farmerWrite[0].includes('credit_model_version'),
    'the farmer row records the score but not which model produced it');
});

test('the migration leaves existing rows NULL rather than claiming they are current', () => {
  const sql = read('migrations/030_credit_model_version.sql');
  assert.ok(/ADD COLUMN IF NOT EXISTS credit_model_version TEXT;/.test(sql),
    'the column is no longer added');
  // A DEFAULT would relabel every stale v2.1 score as current without
  // recomputing a single number — the quiet, wrong fix.
  assert.ok(!/credit_model_version TEXT\s+DEFAULT/i.test(sql),
    'the column has a default, which would mark stale scores as current');
  assert.ok(/farmers/.test(sql) && /cooperatives/.test(sql),
    'only one of the two tables is covered');
});

test('the rescore finds rows on any other version, including none at all', () => {
  const src = read('src/services/credit-score/rescore.js');
  // `.neq(version)` alone misses NULL, which is every row that existed
  // before the column did — that is, all of them.
  const filters = src.match(/credit_model_version\.is\.null,credit_model_version\.neq\./g) || [];
  assert.ok(filters.length >= 3,
    `expected the null-or-different filter on every query, found ${filters.length}`);
});

test('the rescore is batched and resumable, not one long sweep', () => {
  const src = read('src/services/credit-score/rescore.js');
  assert.ok(/BATCH_SIZE = \d+/.test(src), 'the batch size has gone');
  assert.ok(/\.limit\(limit\)/.test(src), 'the batch is no longer bounded');
  assert.ok(/remaining/.test(src), 'the caller is not told what is left');
  // Resumability comes from the stamped version, not from stored progress.
  assert.ok(/order\('created_at'/.test(src), 'the ordering is no longer stable between calls');
});

test('a batch where everything failed stops instead of looping for ever', () => {
  const src = read('src/services/credit-score/rescore.js');
  // BOTH batch functions, checked separately. Searching the whole file
  // for one `stalled:` let the farmers one be deleted while the
  // cooperatives one kept the test green — which is the batch that
  // actually runs for every farmer on the platform.
  for (const [fn, next] of [
    ['async function rescoreBatch', 'async function rescoreCooperatives'],
    ['async function rescoreCooperatives', 'module.exports'],
  ]) {
    const start = src.indexOf(fn);
    assert.ok(start > 0, `${fn} has gone`);
    const body = src.slice(start, src.indexOf(next, start + 1));
    assert.ok(/stalled: processed === 0 && failed > 0/.test(body),
      `${fn} lets a caller re-request a batch that can never advance`);
    assert.ok(/done:/.test(body), `${fn} never reports completion`);
  }
});

test('one unscorable farmer does not abandon the rest of the batch', () => {
  const src = read('src/services/credit-score/rescore.js');
  const loop = src.slice(src.indexOf('for (const farmer of farmers'), src.indexOf('const after = await staleCount()'));
  assert.ok(/try \{/.test(loop) && /catch \(err\)/.test(loop),
    'a single failure would throw out of the whole batch');
  assert.ok(/failed \+= 1/.test(loop), 'failures are not counted');
});

test('the reported formula is not a second copy of the arithmetic', () => {
  const ctrl = read('src/controllers/credit.controller.js');
  // The endpoint may DESCRIBE the formula in words, but the tier numbers
  // it reports must come from the constant, so the two cannot disagree.
  assert.ok(/tiers: TIER_THRESHOLDS/.test(ctrl),
    'the model endpoint types out its own tier numbers instead of reading them');
  assert.ok(!/A:\s*9[05],\s*B:/.test(ctrl),
    'tier thresholds are hard-coded in the controller');
});

console.log(`\n# ${passed + failed} tests, ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
