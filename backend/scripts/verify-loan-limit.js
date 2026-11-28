#!/usr/bin/env node
'use strict';

/**
 * The loan limit, pinned to the document.
 *
 * Run: node scripts/verify-loan-limit.js
 *
 * Every failure of the OLD formula was a number that looked reasonable. It
 * never threw, never returned null, never logged anything — it just
 * recommended money to a lender on the strength of acreage a farmer had
 * stated and nobody had checked. So the tests here are mostly about the
 * cases that must come back as ZERO, because those are the ones a confident
 * wrong answer hides.
 *
 * The worked example from the document is reproduced exactly, so a change to
 * any constant shows up as that example failing rather than as a quiet drift
 * in what lenders are told.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const {
  computeLoanLimit,
  verifiedAcresOf,
  lastFullyRepaid,
  GRADE_RULES,
} = require(path.join(ROOT, 'src/services/loan-limit'));
const { TIER_THRESHOLDS, tierForScore } = require(path.join(ROOT, 'src/services/credit-score'));

/** Sensible defaults so each test states only what it is about. */
const base = {
  tier: 'A',
  verifiedAcres: 6,
  inputCostPerAcre: 150000,
  landCeilingPct: 70,
  lastFullyRepaidNgn: 100000,
  hasActiveDefault: false,
  starterLimitNgn: 0,
};

// ───────────────────────────────────────── the gates, in order

test('an active default freezes the limit', () => {
  const r = computeLoanLimit({ ...base, hasActiveDefault: true });
  assert.equal(r.status, 'frozen');
  assert.equal(r.max, 0);
  assert.match(r.reason, /default/i);
});

test('a default outranks everything, including a perfect record', () => {
  // The gates run in order for a reason: a Grade A farmer with repayment
  // history and verified land still gets nothing while money is overdue.
  const r = computeLoanLimit({
    ...base,
    tier: 'A',
    lastFullyRepaidNgn: 5_000_000,
    hasActiveDefault: true,
  });
  assert.equal(r.status, 'frozen');
  assert.equal(r.max, 0);
});

test('land no agent measured supports nothing', () => {
  // This is the old formula's central failure. A farmer who says "six acres"
  // used to be worth N73,500 with no evidence at all.
  const r = computeLoanLimit({ ...base, verifiedAcres: 0 });
  assert.equal(r.status, 'unscored');
  assert.equal(r.max, 0);
  assert.match(r.reason, /verified|mapped/i);
});

test('a new farmer earns nothing until something is repaid', () => {
  const r = computeLoanLimit({ ...base, lastFullyRepaidNgn: 0 });
  assert.equal(r.status, 'starter');
  assert.equal(r.max, 0);
  assert.match(r.reason, /no fully repaid loan/i);
});

test('an admin starter limit is offered, and labelled as not earned', () => {
  const r = computeLoanLimit({ ...base, lastFullyRepaidNgn: 0, starterLimitNgn: 100000 });
  assert.equal(r.status, 'starter');
  assert.equal(r.max, 100000);
  assert.equal(r.min, 80000);
  assert.match(r.reason, /not an earned one/i);
});

test('a starter limit cannot exceed what the land supports', () => {
  // An admin setting one generous number for the whole platform must not
  // hand a farmer with half an acre a limit meant for six.
  const r = computeLoanLimit({
    ...base,
    verifiedAcres: 0.5,
    lastFullyRepaidNgn: 0,
    starterLimitNgn: 1_000_000,
  });
  assert.equal(r.status, 'starter');
  assert.equal(r.landCeiling, 52000); // 150,000 x 0.5 x 70%
  assert.equal(r.max, 52000);
});

test('Tier D is a review, not a smaller loan', () => {
  // The old formula gave D a 35% multiplier while the platform's own rule
  // called D "high risk, review required".
  const r = computeLoanLimit({ ...base, tier: 'D' });
  assert.equal(r.status, 'review');
  assert.equal(r.max, 0);
  assert.equal(GRADE_RULES.D.factor, 0);
  assert.equal(GRADE_RULES.D.stepUp, 0);
});

test('a brand-new Tier D farmer reads as starter, not review', () => {
  // Gate order, and it is not cosmetic: "no track record yet" is true of
  // them and "high risk" is not — they have no risk history to be high.
  const r = computeLoanLimit({ ...base, tier: 'D', lastFullyRepaidNgn: 0 });
  assert.equal(r.status, 'starter');
});

// ───────────────────────────────────────── the earned limit

test('the document worked example comes out exactly', () => {
  // 6 verified acres, N150,000/acre, Grade A, one N100,000 loan repaid.
  //   land ceiling = 150,000 x 6 x 70%  = 630,000
  //   by history   = 100,000 x 2.0      = 200,000
  //   max = min(630,000 x 100%, 200,000) = 200,000, min = 160,000
  const r = computeLoanLimit({ ...base, tier: 'A', lastFullyRepaidNgn: 100000 });
  assert.equal(r.landCeiling, 630000);
  assert.equal(r.max, 200000);
  assert.equal(r.min, 160000);
  assert.equal(r.status, 'earned');
});

test('the land ceiling caps a long repayment record', () => {
  // The other direction: history would allow 4,000,000 but six acres cannot
  // justify it, so land wins and the reason says so.
  const r = computeLoanLimit({ ...base, tier: 'A', lastFullyRepaidNgn: 2_000_000 });
  assert.equal(r.max, 630000);
  assert.match(r.reason, /verified land area/);
});

test('history caps a large farm with a small proven cycle', () => {
  const r = computeLoanLimit({ ...base, verifiedAcres: 100, lastFullyRepaidNgn: 100000 });
  assert.equal(r.max, 200000);
  assert.match(r.reason, /repayment history/);
});

test('grade factor and step-up both bite', () => {
  const byGrade = (tier) => computeLoanLimit({ ...base, tier, lastFullyRepaidNgn: 400000 });
  // Land ceiling 630,000. History: A 800k, B 600k, C 400k.
  assert.equal(byGrade('A').max, 630000); // min(630k x 1.00, 800k)
  assert.equal(byGrade('B').max, 472000); // min(630k x 0.75 = 472.5k, 600k) -> 472k rounded down
  assert.equal(byGrade('C').max, 315000); // min(630k x 0.50, 400k)
});

test('the band is always 80% to 100% of the maximum', () => {
  for (const repaid of [50000, 123456, 900000]) {
    const r = computeLoanLimit({ ...base, lastFullyRepaidNgn: repaid });
    if (r.max === 0) continue;
    assert.ok(r.min <= r.max, 'min must not exceed max');
    assert.ok(Math.abs(r.min - r.max * 0.8) < 1000, `min should be ~80% of ${r.max}, got ${r.min}`);
  }
});

test('amounts round DOWN, never up', () => {
  // Rounding up would recommend more than the rule allows. 1 acre at
  // N150,000 x 70% = 105,000; x 0.75 for grade B = 78,750 -> 78,000.
  const r = computeLoanLimit({
    ...base,
    tier: 'B',
    verifiedAcres: 1,
    lastFullyRepaidNgn: 1_000_000,
  });
  assert.equal(r.max, 78000);
  assert.equal(r.max % 1000, 0);
  assert.equal(r.min % 1000, 0);
});

test('a missing or unknown tier is treated as D, not as A', () => {
  for (const tier of [undefined, null, '', 'Z', 'a']) {
    const r = computeLoanLimit({ ...base, tier });
    assert.equal(r.max, 0, `tier ${JSON.stringify(tier)} must not produce a limit`);
  }
});

test('nonsense inputs produce zero, not NaN', () => {
  // A NaN reaching a lender's screen as a recommendation is worse than a
  // zero, and worse still if it reaches the database.
  const r = computeLoanLimit({
    tier: 'A',
    verifiedAcres: 'six',
    inputCostPerAcre: undefined,
    lastFullyRepaidNgn: null,
  });
  assert.equal(Number.isFinite(r.max), true);
  assert.equal(Number.isFinite(r.min), true);
  assert.equal(Number.isFinite(r.landCeiling), true);
  assert.equal(r.max, 0);
});

test('every branch returns a status and a reason', () => {
  const cases = [
    { ...base, hasActiveDefault: true },
    { ...base, verifiedAcres: 0 },
    { ...base, lastFullyRepaidNgn: 0 },
    { ...base, lastFullyRepaidNgn: 0, starterLimitNgn: 50000 },
    { ...base, tier: 'D' },
    { ...base },
  ];
  const seen = new Set();
  for (const input of cases) {
    const r = computeLoanLimit(input);
    assert.ok(r.status, 'every outcome needs a status');
    assert.ok(r.reason && r.reason.length > 10, 'every outcome needs a readable reason');
    seen.add(r.status);
  }
  assert.deepEqual(
    [...seen].sort(),
    ['earned', 'frozen', 'review', 'starter', 'unscored'],
    'all five documented statuses must be reachable',
  );
});

// ───────────────────────────────────────── verified acreage

test('only GPS-mapped farms count toward verified acres', () => {
  // The whole point. A size an agent typed from what the farmer said is
  // exactly the figure the old formula ran on.
  const farms = [
    { gps_mapped: true, computed_area_acres: 2.5, farm_size_acres: 10 },
    { gps_mapped: false, computed_area_acres: 9, farm_size_acres: 9 },
    { gps_mapped: true, computed_area_acres: 1.5 },
  ];
  assert.equal(verifiedAcresOf(farms), 4);
});

test('an unmapped farm contributes nothing, even with a stated size', () => {
  assert.equal(verifiedAcresOf([{ gps_mapped: false, farm_size_acres: 100 }]), 0);
  assert.equal(verifiedAcresOf([{ computed_area_acres: 100 }]), 0, 'missing gps_mapped is not true');
  assert.equal(verifiedAcresOf([]), 0);
  assert.equal(verifiedAcresOf(null), 0);
});

test('gps_mapped must be exactly true, not merely truthy', () => {
  // A string "false" out of a loosely-typed client is truthy, and would
  // quietly admit unverified land.
  assert.equal(verifiedAcresOf([{ gps_mapped: 'false', computed_area_acres: 5 }]), 0);
  assert.equal(verifiedAcresOf([{ gps_mapped: 1, computed_area_acres: 5 }]), 0);
});

// ───────────────────────────────────────── proven repayment

const principalOf = (loan) => Number(loan.loan_amount);

test('a disbursed loan proves nothing; only a repaid one counts', () => {
  // The old cycle multiplier counted any disbursed loan, so a loan nobody
  // paid back still raised the next limit.
  const loans = [{ id: 'L1', loan_amount: 100000, created_at: '2026-01-01' }];
  const repayments = new Map([['L1', [{ amount_paid: 40000 }]]]);
  assert.equal(lastFullyRepaid(loans, repayments, principalOf), 0);
});

test('a fully repaid loan counts at its principal', () => {
  const loans = [{ id: 'L1', loan_amount: 100000, created_at: '2026-01-01' }];
  const repayments = new Map([['L1', [{ amount_paid: 60000 }, { amount_paid: 40000 }]]]);
  assert.equal(lastFullyRepaid(loans, repayments, principalOf), 100000);
});

test('rounding does not rob a farmer of a loan they repaid', () => {
  // Three instalments of a third of the principal fall a hundredth of a
  // naira short. Refusing that would be absurd, and the farmer would never
  // understand why their limit never moved.
  const loans = [{ id: 'L1', loan_amount: 100000, created_at: '2026-01-01' }];
  const repayments = new Map([
    ['L1', [{ amount_paid: 33333.33 }, { amount_paid: 33333.33 }, { amount_paid: 33333.33 }]],
  ]);
  assert.equal(lastFullyRepaid(loans, repayments, principalOf), 100000);
});

test('the most recent fully repaid loan is the one that counts', () => {
  const loans = [
    { id: 'OLD', loan_amount: 500000, disbursed_at: '2025-01-01' },
    { id: 'NEW', loan_amount: 100000, disbursed_at: '2026-01-01' },
    { id: 'OPEN', loan_amount: 900000, disbursed_at: '2026-06-01' },
  ];
  const repayments = new Map([
    ['OLD', [{ amount_paid: 500000 }]],
    ['NEW', [{ amount_paid: 100000 }]],
    ['OPEN', [{ amount_paid: 10000 }]],
  ]);
  // Per the document: "last fully repaid loan", not the largest.
  assert.equal(lastFullyRepaid(loans, repayments, principalOf), 100000);
});

test('a loan with no repayment rows is not repaid', () => {
  const loans = [{ id: 'L1', loan_amount: 100000 }];
  assert.equal(lastFullyRepaid(loans, new Map(), principalOf), 0);
  assert.equal(lastFullyRepaid([], new Map(), principalOf), 0);
  assert.equal(lastFullyRepaid(null, new Map(), principalOf), 0);
});

test('a zero-principal loan cannot be a proof of repayment', () => {
  const loans = [{ id: 'L1', loan_amount: 0 }];
  const repayments = new Map([['L1', [{ amount_paid: 0 }]]]);
  assert.equal(lastFullyRepaid(loans, repayments, principalOf), 0);
});

// ───────────────────────────────────────── tier bands

test('the tier bands are the ones the loan document sets', () => {
  assert.equal(TIER_THRESHOLDS.A, 95);
  assert.equal(TIER_THRESHOLDS.B, 85);
  assert.equal(TIER_THRESHOLDS.C, 75);
  assert.equal(tierForScore(95), 'A');
  assert.equal(tierForScore(94.9), 'B');
  assert.equal(tierForScore(85), 'B');
  assert.equal(tierForScore(84.9), 'C');
  assert.equal(tierForScore(75), 'C');
  assert.equal(tierForScore(74.9), 'D');
  assert.equal(tierForScore(0), 'D');
});

// ───────────────────────────────────────── the call site

test('the old acreage formula is gone, not merely unused', () => {
  const engine = fs.readFileSync(path.join(ROOT, 'src/services/credit-score/index.js'), 'utf8');
  assert.doesNotMatch(engine, /PER_ACRE_NGN\s*=\s*35000/, 'the N35,000 constant must be gone');
  // Matches the CODE, not the comment that records what was removed. A bare
  // /cycleMult/ also matched the sentence describing the old formula, which
  // would have meant this test could only pass by deleting the explanation.
  assert.doesNotMatch(
    engine,
    /(const|let|var)\s+cycleMult\b/,
    'the disbursed-loan cycle multiplier must be gone',
  );
  assert.match(engine, /computeLoanLimit\(/, 'the engine must use the new limit');
});

test('the engine persists the status and its working', () => {
  const engine = fs.readFileSync(path.join(ROOT, 'src/services/credit-score/index.js'), 'utf8');
  for (const column of [
    'recommended_loan_status',
    'land_ceiling_ngn',
    'verified_acres',
    'last_repaid_loan_ngn',
  ]) {
    assert.match(engine, new RegExp(`${column}:`), `${column} must be written`);
  }
});

test('the engine reads gps_mapped, or no acre is ever verified', () => {
  const engine = fs.readFileSync(path.join(ROOT, 'src/services/credit-score/index.js'), 'utf8');
  assert.match(engine, /gps_mapped/, 'the farmer select must fetch gps_mapped');
  assert.match(engine, /crop_type/, 'the farmer select must fetch crop_type for the input cost');
});

// ───────────────────────────────────────────── the settings behind the limit

test('a setting outside its bounds is refused, not saved', async () => {
  /*
   * These three numbers decide how much every farmer on the platform may
   * borrow, and until now they could only be changed with an SQL console.
   * Putting them behind a form means a typo is now one of the ways they
   * change: a land ceiling of 700, or a starter limit with an extra zero,
   * would pass a plain number check and reprice the whole book on the next
   * scoring run with nothing downstream to question it.
   */
  const { EDITABLE, updateLoanSettings } = require('../src/controllers/settings.controller');

  const refusals = [];
  const res = {
    status() { return this; },
    json(body) { refusals.push(body?.error?.message || ''); return this; },
  };

  for (const [key, spec] of Object.entries(EDITABLE)) {
    for (const bad of [spec.min - 1, spec.max + 1, spec.integer ? spec.min + 0.5 : NaN, 'abc', null]) {
      refusals.length = 0;
      await updateLoanSettings(
        { body: { settings: { [key]: bad } }, user: { userId: 'u1' } },
        res,
      );
      assert.equal(refusals.length, 1, `${key}=${bad} was not refused`);
      assert.match(refusals[0], new RegExp(spec.label.split(' ')[0], 'i'));
    }
  }
});

test('a key that is not one of the three cannot be written through this endpoint', async () => {
  const { updateLoanSettings } = require('../src/controllers/settings.controller');
  let message = null;
  const res = { status() { return this; }, json(b) { message = b?.error?.message; return this; } };

  // Shaped like a real key, so the validator's pattern lets it through — the
  // controller is what has to refuse it.
  await updateLoanSettings(
    { body: { settings: { 'loan.something_else': 1 } }, user: { userId: 'u1' } },
    res,
  );
  assert.match(message, /not a setting that can be changed/);
});

test('the editable settings are exactly the keys the limit actually reads', () => {
  // A key renamed in the service and not here would give an administrator a
  // form that saves a value nothing consults.
  const { EDITABLE } = require('../src/controllers/settings.controller');
  const service = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'services', 'loan-limit', 'index.js'),
    'utf8',
  );
  const read = [...service.matchAll(/'(loan\.[a-z_]+)'/g)].map((m) => m[1]);
  assert.ok(read.length > 0, 'the loan-limit service reads no settings at all any more');
  for (const key of new Set(read)) {
    assert.ok(EDITABLE[key], `the limit reads ${key} and no admin can change it`);
  }
  for (const key of Object.keys(EDITABLE)) {
    assert.ok(read.includes(key), `${key} is editable but nothing reads it`);
  }
});

test('the three keys exist in the migration that seeds them', () => {
  const { EDITABLE } = require('../src/controllers/settings.controller');
  const sql = fs.readFileSync(path.join(__dirname, '..', 'migrations', '016_loan_limit_v2.sql'), 'utf8');
  for (const key of Object.keys(EDITABLE)) {
    assert.ok(sql.includes(`'${key}'`), `migration 016 does not seed ${key}`);
  }
});

test('the bounds themselves are the ones the loan document allows', () => {
  /*
   * The test above checks that bounds are ENFORCED; this checks that they
   * are the RIGHT bounds. Reading them out of EDITABLE and comparing them
   * with EDITABLE would pass however wide they got, which is how a mutation
   * widening the land ceiling to 1000% survived.
   *
   * The ceiling is a share of the input cost of land a farmer has had
   * verified. Above 100 it is no longer a ceiling: the platform would be
   * lending more than it costs to plant everything the farmer owns, against
   * nothing. Below 10 it is not a policy lever, it is off.
   */
  const { EDITABLE } = require('../src/controllers/settings.controller');

  const ceiling = EDITABLE['loan.land_ceiling_pct'];
  assert.equal(ceiling.max, 100, 'a land ceiling above 100% lends more than the land costs to plant');
  assert.ok(ceiling.min >= 10, 'a ceiling under 10% is not a lever, it is off');

  // A starter limit is for a farmer with no repayment history at all. The
  // document calls zero the conservative default; the cap keeps a typo from
  // handing an unproven borrower more than a proven one could earn.
  const starter = EDITABLE['loan.starter_limit_ngn'];
  assert.equal(starter.min, 0, 'zero — no starter limit — must stay allowed');
  assert.ok(starter.max <= 2_000_000, 'the starter limit cap has been raised past the document');

  // Input costs are per acre. Five million an acre is already far past any
  // real Nigerian figure; it exists to stop a stray zero, not to be reached.
  const cost = EDITABLE['loan.default_input_cost_per_acre_ngn'];
  assert.ok(cost.min >= 1 && cost.max <= 5_000_000);

  // All three are naira amounts or whole percentages. A fractional ceiling
  // would round differently in two places.
  for (const [key, spec] of Object.entries(EDITABLE)) {
    assert.equal(spec.integer, true, `${key} should be a whole number`);
    assert.ok(spec.label && spec.help, `${key} has no label or help text to show`);
  }
});
