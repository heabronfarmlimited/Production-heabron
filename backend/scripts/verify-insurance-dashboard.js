#!/usr/bin/env node
'use strict';

/**
 * The underwriter's six figures, and the one their board asks about.
 *
 * Run: node --test scripts/verify-insurance-dashboard.js
 *
 * WHY THE LOSS RATIO NEEDS A TEST OF ITS OWN
 *
 * Because it is a number that gets quoted upwards. An insurer's board asks
 * whether Heabron is a profitable line of business, and this ratio is the
 * answer — so it is read by people who will never see the query behind it,
 * and a wrong one is not noticed, it is acted on.
 *
 * It is also a division, which means it has the two failure modes every
 * division has: a zero denominator, and the wrong denominator. The first
 * produces Infinity or NaN and would reach the page as a figure nobody can
 * interpret. The second — counting premium that was never collected —
 * produces a number that looks entirely reasonable and is simply too low.
 *
 * WHAT COUNTS AS PREMIUM, AND WHY IT IS NARROWER THAN IT LOOKS
 *
 * A `quoted` policy was priced and never sold. A `lapsed` one means the
 * premium was never paid. Counting either as income inflates the
 * denominator and flatters the ratio, which is the direction an error here
 * would always be wrong in. Only `active` and `expired` policies earned
 * their premium.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');

const SRC = path.join(__dirname, '..', 'src');

function loadController() {
  const resolved = require.resolve(path.join(SRC, 'controllers', 'dashboard.controller.js'));
  delete require.cache[resolved];
  const originalLoad = Module._load;
  Module._load = function patched(request, parent, isMain) {
    if (request.endsWith('config/supabase')) return { supabaseAdmin: () => ({}) };
    if (request.endsWith('utils/logger')) return { info() {}, warn() {}, error() {}, debug() {} };
    return originalLoad(request, parent, isMain);
  };
  try {
    return require(resolved);
  } finally {
    Module._load = originalLoad;
    delete require.cache[resolved];
  }
}

const { insurancePartnerDashboard } = loadController();

/** A Supabase stand-in returning the two tables this handler reads. */
const sbWith = (policies, claims) => ({
  from(table) {
    const rows = table === 'insurance_policies' ? policies : claims;
    const builder = {
      select: () => builder,
      eq: () => builder,
      limit: () => builder,
      then: (resolve, reject) => Promise.resolve({ data: rows, error: null }).then(resolve, reject),
    };
    return builder;
  },
});

const run = (policies, claims) => insurancePartnerDashboard(sbWith(policies, claims), 'p-1');

const policy = (over = {}) => ({
  id: `pol-${Math.random()}`,
  farmer_id: 'f-1',
  cooperative_id: null,
  premium: 10000,
  status: 'active',
  end_date: null,
  ...over,
});

const claim = (over = {}) => ({
  id: `clm-${Math.random()}`,
  status: 'paid',
  claimed_amount: 5000,
  assessed_amount: 4000,
  ...over,
});

/* ──────────────────────────────────────────────── the six headline figures */

test('the six figures are what the policies and claims say', async () => {
  const out = await run(
    [
      policy({ farmer_id: 'f-1', premium: 12000, status: 'active' }),
      policy({ farmer_id: 'f-2', premium: 8000, status: 'active' }),
      policy({ farmer_id: 'f-3', premium: 5000, status: 'expired' }),
    ],
    [claim({ assessed_amount: 6000 }), claim({ status: 'submitted' })],
  );

  assert.equal(out.cover.farmersCovered, 3);
  assert.equal(out.book.premiumCollected, 25000);
  assert.equal(out.book.claimsFiled, 2);
  assert.equal(out.book.claimsPaidAmount, 6000);
  assert.equal(out.book.lossRatio, 24); // 6000 / 25000
  assert.equal(out.cover.activePolicies, 2);
});

test('a farmer with several policies is one farmer covered', async () => {
  // Three seasons of cover for the same person is one person. Counting
  // policies here would overstate reach to whoever reads the card.
  const out = await run(
    [
      policy({ farmer_id: 'f-1', status: 'expired' }),
      policy({ farmer_id: 'f-1', status: 'expired' }),
      policy({ farmer_id: 'f-1', status: 'active' }),
    ],
    [],
  );
  assert.equal(out.cover.farmersCovered, 1);
  assert.equal(out.cover.totalPolicies, 3);
});

test('a cooperative policy is counted as a cooperative, not a farmer', async () => {
  const out = await run(
    [policy({ farmer_id: null, cooperative_id: 'c-1' }), policy({ farmer_id: 'f-1' })],
    [],
  );
  assert.equal(out.cover.farmersCovered, 1);
  assert.equal(out.cover.cooperativesCovered, 1);
});

/* ───────────────────────────────────── what is and is not collected premium */

test('a quote is not income and does not cover anybody', async () => {
  // Priced, never sold. It belongs in the pipeline figure and nowhere near
  // the loss ratio.
  const out = await run(
    [
      policy({ farmer_id: 'f-1', premium: 20000, status: 'active' }),
      policy({ farmer_id: 'f-9', premium: 50000, status: 'quoted' }),
    ],
    [claim({ assessed_amount: 10000 })],
  );

  assert.equal(out.book.premiumCollected, 20000, 'a quoted premium was counted as collected');
  assert.equal(out.book.premiumQuoted, 50000);
  assert.equal(out.cover.farmersCovered, 1, 'a quote made somebody a covered farmer');
  assert.equal(out.book.lossRatio, 50); // 10000 / 20000, not 10000 / 70000
});

test('lapsed and cancelled premium is not collected premium', async () => {
  // Lapsed means the premium was never paid. Counting either would make the
  // denominator bigger and the ratio smaller — an error that always flatters.
  const out = await run(
    [
      policy({ premium: 10000, status: 'active' }),
      policy({ premium: 90000, status: 'lapsed' }),
      policy({ premium: 90000, status: 'cancelled' }),
    ],
    [claim({ assessed_amount: 8000 })],
  );
  assert.equal(out.book.premiumCollected, 10000);
  assert.equal(out.book.lossRatio, 80);
});

/* ─────────────────────────────────────────────────────── what is paid out */

test('only a settled claim is money paid out', async () => {
  const out = await run(
    [policy({ premium: 100000, status: 'active' })],
    [
      claim({ status: 'paid', assessed_amount: 10000 }),
      claim({ status: 'approved', assessed_amount: 40000 }),
      claim({ status: 'submitted', claimed_amount: 70000 }),
      claim({ status: 'rejected', claimed_amount: 90000 }),
    ],
  );

  assert.equal(out.book.claimsFiled, 4);
  assert.equal(out.book.claimsPaidCount, 1);
  assert.equal(out.book.claimsPaidAmount, 10000, 'an unsettled claim was counted as paid');
  assert.equal(out.book.claimsOpen, 1, 'submitted and under_review are the open ones');
});

test('a paid claim with no assessment falls back, and says so', async () => {
  // The assessed amount is what was agreed; the claimed amount is what was
  // asked for, and it is usually higher. Falling back silently would
  // overstate the ratio with nothing on the page to say why.
  const out = await run(
    [policy({ premium: 100000, status: 'active' })],
    [
      claim({ status: 'paid', assessed_amount: 10000, claimed_amount: 15000 }),
      claim({ status: 'paid', assessed_amount: null, claimed_amount: 25000 }),
    ],
  );

  assert.equal(out.book.claimsPaidAmount, 35000);
  assert.equal(out.book.paidWithoutAssessment, 1);
});

test('an assessed amount of zero is a real decision, not a missing one', async () => {
  // A claim assessed at nothing and closed as paid is a settled claim worth
  // zero. `|| claimed_amount` would have read that as missing data and
  // billed the insurer the full amount claimed.
  const out = await run(
    [policy({ premium: 100000, status: 'active' })],
    [claim({ status: 'paid', assessed_amount: 0, claimed_amount: 60000 })],
  );

  assert.equal(out.book.claimsPaidAmount, 0);
  assert.equal(out.book.paidWithoutAssessment, 0);
  assert.equal(out.book.lossRatio, 0);
});

/* ───────────────────────────────────────────────────────── the ratio itself */

test('no premium means no ratio, not a ratio of zero', async () => {
  // The division's zero denominator. A green 0% would read as a flawless
  // book; the card shows an em dash for null.
  const out = await run([policy({ status: 'quoted', premium: 50000 })], []);
  assert.equal(out.book.premiumCollected, 0);
  assert.equal(out.book.lossRatio, null);
});

test('no policies and no claims is an empty book, not an error', async () => {
  const out = await run([], []);
  assert.equal(out.book.lossRatio, null);
  assert.equal(out.book.premiumCollected, 0);
  assert.equal(out.book.claimsFiled, 0);
  assert.equal(out.cover.farmersCovered, 0);
  assert.equal(out.cover.activePolicies, 0);
});

test('a ratio over the threshold is still reported, exactly', async () => {
  // The case the card colours red. It must not be capped, rounded down to
  // 100, or otherwise softened.
  const out = await run(
    [policy({ premium: 10000, status: 'active' })],
    [claim({ status: 'paid', assessed_amount: 23000 })],
  );
  assert.equal(out.book.lossRatio, 230);
  assert.equal(out.book.lossRatioWarnAbove, 70);
});

test('the ratio keeps one decimal and does not drift', async () => {
  const out = await run(
    [policy({ premium: 30000, status: 'active' })],
    [claim({ status: 'paid', assessed_amount: 10000 })],
  );
  assert.equal(out.book.lossRatio, 33.3);
});

test('money is summed without float drift', async () => {
  // NUMERIC(14,2) over float addition is how 150000.00000000003 gets onto a
  // page. Rounded to the kobo at the end.
  const out = await run(
    [
      policy({ premium: 0.1, status: 'active' }),
      policy({ premium: 0.2, status: 'active' }),
    ],
    [],
  );
  assert.equal(out.book.premiumCollected, 0.3);
});

test('a premium that is not a number is ignored, not added as NaN', async () => {
  const out = await run(
    [
      policy({ premium: 10000, status: 'active' }),
      policy({ premium: null, status: 'active' }),
      policy({ premium: 'abc', status: 'active' }),
    ],
    [],
  );
  assert.equal(out.book.premiumCollected, 10000);
  assert.equal(Number.isFinite(out.book.premiumCollected), true);
});

/* ───────────────────────────────────────────────────── the supporting counts */

test('an active policy past its end date is flagged, not hidden', async () => {
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const nextYear = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
  const out = await run(
    [
      policy({ status: 'active', end_date: yesterday }),
      policy({ status: 'active', end_date: nextYear }),
      policy({ status: 'active', end_date: null }),
    ],
    [],
  );
  assert.equal(out.cover.activePolicies, 3, 'the stored status is what "active" counts');
  assert.equal(out.cover.activePastEndDate, 1);
});

test('an unknown status cannot corrupt a count', async () => {
  // The bug this repo has hit twice: `counts[row.status] += 1` on a value
  // the API has not been taught evaluates `undefined + 1` and writes NaN.
  const out = await run([policy({ status: 'renewed' })], [claim({ status: 'escalated' })]);

  for (const n of Object.values(out.cover.policyStatus)) assert.equal(Number.isFinite(n), true);
  for (const n of Object.values(out.book.claimStatus)) assert.equal(Number.isFinite(n), true);
  assert.equal(out.cover.totalPolicies, 1);
  assert.equal(out.book.claimsFiled, 1);
});

test('the response says which book it is', async () => {
  // The portal picks the dashboard off this rather than probing for keys.
  const out = await run([], []);
  assert.equal(out.kind, 'insurance');
});
