#!/usr/bin/env node
'use strict';

/**
 * "Not yet scored" is not the same answer as "Grade D".
 *
 * Run: node scripts/verify-credit-report-status.js
 *
 * WHAT WENT WRONG
 *
 * The scorer runs for every farmer. A farmer with no recorded season and no
 * financing has a production score of 0, a repayment score of 0, and so a
 * final score of 0 — and `tierForScore` maps 0 to 'D', the At-Risk tier.
 *
 * So a farmer onboarded the previous afternoon opened on a lender's screen
 * carrying the worst grade the platform issues, under a red banner reading
 * "Score is in the At-Risk tier". Nothing about that farmer had been
 * assessed. The page was reporting the absence of an assessment as a bad
 * one, which is the single most consequential way a credit file can be
 * wrong: it looks like a finding.
 *
 * `scoreStatus` separates the two, decided by whether there is any evidence
 * rather than by the number, and the flag is withheld to match.
 *
 * WHAT MUST NOT BREAK WHILE FIXING IT
 *
 * A first-cycle farmer WITH a recorded season has been assessed, on their
 * production alone, and CAN be Grade D — that is a real reading of real
 * data and it has to keep reaching the lender. These tests pin both sides,
 * because a fix that suppressed every D would be worse than the bug.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');

const SRC = path.join(__dirname, '..', 'src');

/** The controller, with the database and the score engine stubbed out. */
function loadController() {
  const resolved = require.resolve(path.join(SRC, 'controllers', 'credit.controller.js'));
  delete require.cache[resolved];
  const originalLoad = Module._load;
  Module._load = function patched(request, parent, isMain) {
    if (request.endsWith('config/supabase')) return { supabaseAdmin: () => CURRENT_SB };
    if (request.endsWith('services/credit-score')) {
      return { recalculateFarmerScore: async () => ({}), recalculateCooperativeScore: async () => ({}) };
    }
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

let CURRENT_SB = null;
const controller = loadController();

/**
 * A Supabase stand-in that answers each `.from(table)` with the rows given.
 *
 * Every builder method returns `this` and the object is awaitable, because
 * the controller chains `.select().eq().order().limit()` in different orders
 * per table and then awaits the lot inside `Promise.all`.
 */
function fakeSupabase(tables) {
  return {
    from(table) {
      const rows = Object.prototype.hasOwnProperty.call(tables, table) ? tables[table] : [];
      const builder = {
        select: () => builder,
        eq: () => builder,
        order: () => builder,
        limit: () => builder,
        maybeSingle: async () => ({ data: Array.isArray(rows) ? (rows[0] ?? null) : rows, error: null }),
        then: (resolve, reject) =>
          Promise.resolve({ data: Array.isArray(rows) ? rows : [rows], error: null }).then(resolve, reject),
      };
      return builder;
    },
  };
}

/** Runs `farmerCreditReport` and returns the body it would send. */
async function runReport(tables) {
  CURRENT_SB = fakeSupabase(tables);
  let body = null;
  const res = {
    status() { return res; },
    json(payload) { body = payload; return res; },
  };
  await controller.farmerCreditReport(
    { params: { farmerId: 'f-1' }, user: { role: 'admin' } },
    res,
  );
  return body?.data ?? body;
}

const FARMER = { id: 'f-1', full_name: 'Test Farmer', public_id: 'FM-LA-000006-1' };

/** The credit_scores row the engine writes for a farmer with no evidence. */
const ZERO_SCORE = {
  farmer_id: 'f-1',
  production_score: 0,
  repayment_score: 0,
  final_credit_score: 0,
  credit_tier: 'D',
  is_first_cycle: true,
  has_active_default: false,
};

/* ──────────────────────────────────────────── the bug, pinned both ways */

test('a farmer with nothing recorded is unscored, not At-Risk', async () => {
  const out = await runReport({ farmers: [FARMER], credit_scores: [ZERO_SCORE] });

  assert.equal(out.scoreStatus, 'unscored');
  assert.deepEqual(
    out.riskFlags.filter((r) => r.type === 'low_tier'),
    [],
    'a farmer with no evidence was flagged as being in the At-Risk tier',
  );
});

test('one recorded season is enough to count as assessed', async () => {
  // The boundary that matters: the moment there IS something to score, the
  // grade and its flag are the platform's real answer and must be shown.
  const out = await runReport({
    farmers: [FARMER],
    credit_scores: [{ ...ZERO_SCORE, production_score: 12, final_credit_score: 12 }],
    seasonal_productions: [{ id: 'p1', farmer_id: 'f-1', actual_yield_tonnes: 0.4 }],
  });

  assert.equal(out.scoreStatus, 'scored');
  assert.equal(
    out.riskFlags.some((r) => r.type === 'low_tier'),
    true,
    'a first-cycle farmer assessed on a real season must still be flagged at Grade D',
  );
});

test('financing alone also counts as evidence', async () => {
  const out = await runReport({
    farmers: [FARMER],
    credit_scores: [ZERO_SCORE],
    financing_requests: [{ id: 'l1', farmer_id: 'f-1', status: 'disbursed', disbursed_amount: 50000 }],
  });

  assert.equal(out.scoreStatus, 'scored');
  assert.equal(out.riskFlags.some((r) => r.type === 'low_tier'), true);
});

test('a farmer with no credit_scores row at all is unscored', async () => {
  const out = await runReport({ farmers: [FARMER], credit_scores: [] });
  assert.equal(out.scoreStatus, 'unscored');
  assert.equal(out.score, null);
  assert.deepEqual(out.riskFlags, []);
});

/* ───────────────────────────── what suppressing the flag must not touch */

test('an active default is reported whatever the score status', async () => {
  // This flag is about a loan that exists and is late. It is never an
  // artefact of missing data, so it is not withheld with the other one —
  // and a farmer who defaulted has financing, so they are scored anyway.
  const out = await runReport({
    farmers: [FARMER],
    credit_scores: [{ ...ZERO_SCORE, has_active_default: true }],
  });

  assert.equal(out.scoreStatus, 'unscored');
  assert.equal(
    out.riskFlags.some((r) => r.type === 'active_default'),
    true,
    'an outstanding default was swallowed along with the tier flag',
  );
});

test('a scored farmer above Grade D carries no tier flag', async () => {
  const out = await runReport({
    farmers: [FARMER],
    credit_scores: [{ ...ZERO_SCORE, final_credit_score: 78.4, credit_tier: 'B', is_first_cycle: false }],
    seasonal_productions: [{ id: 'p1', farmer_id: 'f-1' }],
  });

  assert.equal(out.scoreStatus, 'scored');
  assert.deepEqual(out.riskFlags, []);
});

test('the rest of the report is unchanged', async () => {
  // The status is an addition. A client reading `subject` and `score` must
  // see exactly what it saw before.
  const out = await runReport({
    farmers: [FARMER],
    credit_scores: [ZERO_SCORE],
    seasonal_productions: [{ id: 'p1' }],
    market_access_records: [{ id: 'm1' }],
    field_notes: [{ id: 'n1' }],
  });

  assert.equal(out.subject.public_id, 'FM-LA-000006-1');
  assert.equal(out.score.credit_tier, 'D');
  assert.equal(out.seasonalProductions.length, 1);
  assert.equal(out.marketAccess.length, 1);
  assert.equal(out.fieldNotes.length, 1);
});
