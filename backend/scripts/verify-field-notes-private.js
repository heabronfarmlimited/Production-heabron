#!/usr/bin/env node
'use strict';

/**
 * A field note never leaves Heabron.
 *
 * Run: node scripts/verify-field-notes-private.js
 *
 * WHAT A FIELD NOTE IS
 *
 * The agent's own account of a visit: what the farmer said, what the agent
 * suspected, who else was standing on the plot, why a figure looked wrong.
 * It is written to be candid, by someone who assumed only Heabron would
 * read it. Heabron decided on 29 Nov 2026 that no partner organisation
 * sees them.
 *
 * WHY IT NEEDS A TEST AND NOT JUST A DELETED ROUTE
 *
 * Because there were two ways out and only one of them looked like a door.
 * `/partner/farmers/:farmerId/field-notes` was an obvious route on the
 * partner router. The other was `fieldNotes` on the credit report — the
 * same handler serves admins and partners, and the key was simply in the
 * response object, which nobody reading the route table would see. A
 * reinstated line in either place is a disclosure, and neither would fail
 * any other check in this repo.
 *
 * Both are checked here, at the two levels that matter: the partner router
 * must not mount the endpoint, and the report handler must not put the
 * notes in a partner's response.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const SRC = path.join(__dirname, '..', 'src');

/* ───────────────────────────────────── 1. the route is not on the router */

test('the partner router does not serve field notes', () => {
  const src = fs.readFileSync(path.join(SRC, 'routes', 'partner.routes.js'), 'utf8')
    // The comment there explains why the route is absent and names it. A
    // test that read its own explanation would pass while the route was back.
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/[^\n]*$/gm, '');

  assert.doesNotMatch(
    src,
    /router\.\w+\(\s*['"`][^'"`]*field-notes/,
    'a field-notes route is mounted on the partner router',
  );
  assert.doesNotMatch(
    src,
    /fieldNotes\./,
    'the partner router calls a fieldNotes controller handler',
  );
});

test('the admin router still serves them', () => {
  // The other half of the decision: internal staff keep the endpoint. A
  // change that locked everybody out would pass the test above.
  const src = fs.readFileSync(path.join(SRC, 'routes', 'admin.routes.js'), 'utf8');
  assert.match(src, /field-notes/, 'admins lost access to field notes');
});

/* ────────────────────── 2. the report handler leaves them out for a partner */

let CURRENT_SB = null;
let CURRENT_IS_PARTNER = false;

function loadController() {
  const resolved = require.resolve(path.join(SRC, 'controllers', 'credit.controller.js'));
  delete require.cache[resolved];
  const originalLoad = Module._load;
  Module._load = function patched(request, parent, isMain) {
    if (request.endsWith('config/supabase')) return { supabaseAdmin: () => CURRENT_SB };
    if (request.endsWith('services/credit-score')) {
      return { recalculateFarmerScore: async () => ({}), recalculateCooperativeScore: async () => ({}) };
    }
    if (request.endsWith('utils/ownership')) {
      return {
        isPartner: () => CURRENT_IS_PARTNER,
        partnerMaySeeFarmer: async () => true,
        partnerMaySeeCooperative: async () => true,
      };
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

const controller = loadController();

const NOTE = {
  id: 'n-1',
  farmer_id: 'f-1',
  title: 'Suspected over-reporting',
  body: 'The farmer gave a figure the neighbours contradicted. Worth a second visit.',
};

/**
 * Records which tables were read, so the test can assert the notes were not
 * merely withheld from the response but never loaded.
 */
function fakeSupabase(tables, touched) {
  return {
    from(table) {
      touched.add(table);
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

async function runReport({ asPartner }) {
  const touched = new Set();
  CURRENT_IS_PARTNER = asPartner;
  CURRENT_SB = fakeSupabase(
    {
      farmers: [{ id: 'f-1', full_name: 'Test Farmer', public_id: 'FM-LA-000006-1' }],
      credit_scores: [{ final_credit_score: 78, credit_tier: 'B' }],
      field_notes: [NOTE],
      seasonal_productions: [{ id: 'p-1' }],
    },
    touched,
  );

  let body = null;
  const res = {
    status() { return res; },
    json(payload) { body = payload; return res; },
  };
  await controller.farmerCreditReport(
    { params: { farmerId: 'f-1' }, user: { role: asPartner ? 'partner' : 'admin', partnerId: 'p-1' } },
    res,
  );
  return { report: body?.data ?? body, touched };
}

test('a partner report carries no field notes, under any key', async () => {
  const { report } = await runReport({ asPartner: true });

  assert.equal('fieldNotes' in report, false, 'the response still has a fieldNotes key');

  // Not just the key — the note's own text must not appear anywhere in the
  // payload, in case it is ever attached under a different name or folded
  // into another section.
  const serialised = JSON.stringify(report);
  assert.doesNotMatch(serialised, /Suspected over-reporting/, 'a field note leaked into the partner report');
  assert.doesNotMatch(serialised, /neighbours contradicted/, 'field note text leaked into the partner report');
});

test('a partner report does not even read the field_notes table', async () => {
  // Withholding at the point of response is one line away from a mistake.
  // A row never fetched cannot be leaked by a later change to the shape of
  // the response, by a log line, or by an export built from the same object.
  const { touched } = await runReport({ asPartner: true });
  assert.equal(touched.has('field_notes'), false, 'the partner report queried field_notes');
});

test('an admin report still carries them in full', async () => {
  // The decision was about partners. An admin reviewing a farmer needs the
  // evidence behind the score, and this is most of it.
  const { report, touched } = await runReport({ asPartner: false });

  assert.equal(touched.has('field_notes'), true, 'the admin report stopped reading field notes');
  assert.equal(Array.isArray(report.fieldNotes), true);
  assert.equal(report.fieldNotes.length, 1);
  assert.equal(report.fieldNotes[0].title, 'Suspected over-reporting');
});

test('the rest of a partner report is unaffected', async () => {
  // Withholding one section must not quietly cost the lender the others.
  const { report } = await runReport({ asPartner: true });
  assert.equal(report.subject.public_id, 'FM-LA-000006-1');
  assert.equal(report.score.credit_tier, 'B');
  assert.equal(Array.isArray(report.seasonalProductions), true);
  assert.equal(Array.isArray(report.marketAccess), true);
  assert.equal(Array.isArray(report.financingHistory), true);
});
