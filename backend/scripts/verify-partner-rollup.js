#!/usr/bin/env node
'use strict';

/**
 * The four partner totals on the admin dashboard.
 *
 * Run: node --test scripts/verify-partner-rollup.js
 *
 * WHY THIS ONE IS TESTED HARDER THAN IT LOOKS
 *
 * These are the figures an admin quotes outward — to a funder, to a
 * regulator, to an insurer who has their own number for the same premium.
 * Two things can go wrong, and both are quiet.
 *
 * The first is a status set drifting away from the partner's own screen.
 * If premium here counted quoted policies and the insurer's dashboard
 * counted only active ones, the two would disagree in a meeting and
 * neither would know which was wrong. So the sets are asserted, not
 * assumed: a quote is not premium, a draft order is not a sale.
 *
 * The second is a total that stops moving. The roll-up reads capped pages
 * of rows, which is a real ceiling, and a figure that silently stops
 * growing at twenty thousand rows reads exactly like a business that
 * stopped growing. So `truncated` has to be true the moment any table
 * fills its page, and the page has to say so.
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
const { partnerRollup } = loadController();

const sbWith = (tables, failing = null) => ({
  from(table) {
    const builder = {
      select: () => builder,
      eq: () => builder,
      in: () => builder,
      limit: () => builder,
      then: (resolve, reject) => Promise.resolve(
        table === failing
          ? { data: null, error: { message: 'boom' } }
          : { data: tables[table] || [], error: null },
      ).then(resolve, reject),
    };
    return builder;
  },
});

const run = (tables, failing) => partnerRollup(sbWith(tables, failing));

// --- it is wired into the controller at all -----------------------------
test('the roll-up is exported so the dashboard can call it', () => {
  assert.equal(typeof partnerRollup, 'function');
});

test('an empty platform returns zeroes, not nulls or crashes', async () => {
  const out = await run({});
  assert.equal(out.insurance.farmersCovered, 0);
  assert.equal(out.insurance.premiumCollected, 0);
  assert.equal(out.supply.orders, 0);
  assert.equal(out.offtake.tonnes, 0);
  assert.equal(out.truncated, false);
});

// --- insurance ----------------------------------------------------------
test('premium counts active and expired policies and not quotes', async () => {
  const out = await run({
    insurance_policies: [
      { farmer_id: 'f1', premium: '1000', status: 'active' },
      { farmer_id: 'f2', premium: '500', status: 'expired' },
      { farmer_id: 'f3', premium: '9999', status: 'quoted' },
    ],
  });
  assert.equal(out.insurance.premiumCollected, 1500);
});

test('a quote does not make a farmer covered', async () => {
  const out = await run({
    insurance_policies: [{ farmer_id: 'f3', premium: '10', status: 'quoted' }],
  });
  assert.equal(out.insurance.farmersCovered, 0);
});

test('a lapsed or cancelled policy still counts the farmer as having been covered', async () => {
  const out = await run({
    insurance_policies: [
      { farmer_id: 'f1', premium: '10', status: 'lapsed' },
      { farmer_id: 'f2', premium: '10', status: 'cancelled' },
    ],
  });
  assert.equal(out.insurance.farmersCovered, 2);
});

test('one farmer with several policies is one covered farmer', async () => {
  const out = await run({
    insurance_policies: [
      { farmer_id: 'f1', premium: '100', status: 'active' },
      { farmer_id: 'f1', premium: '100', status: 'active' },
    ],
  });
  assert.equal(out.insurance.farmersCovered, 1);
  assert.equal(out.insurance.activePolicies, 2);
  assert.equal(out.insurance.premiumCollected, 200);
});

test('a cooperative-level policy is counted, not dropped', async () => {
  const out = await run({
    insurance_policies: [{ cooperative_id: 'c1', farmer_id: null, premium: '800', status: 'active' }],
  });
  assert.equal(out.insurance.cooperativesCovered, 1);
  assert.equal(out.insurance.farmersCovered, 0);
  assert.equal(out.insurance.premiumCollected, 800);
});

test('claims paid use the assessed amount when there is one', async () => {
  const out = await run({
    insurance_claims: [
      { status: 'paid', claimed_amount: '1000', assessed_amount: '600' },
      { status: 'paid', claimed_amount: '400', assessed_amount: null },
      { status: 'approved', claimed_amount: '9999', assessed_amount: '9999' },
    ],
  });
  assert.equal(out.insurance.claimsPaid, 1000);
  assert.equal(out.insurance.claimsPaidCount, 2);
});

test('an assessed amount of zero is respected and not treated as missing', async () => {
  // PostgREST serialises a NUMERIC column as a JSON number, so a claim
  // assessed at nothing arrives as 0, not "0". A falsy test here would fall
  // through to the claimed amount and report a rejected-on-assessment claim
  // as having been paid in full.
  const asNumber = await run({
    insurance_claims: [{ status: 'paid', claimed_amount: 5000, assessed_amount: 0 }],
  });
  assert.equal(asNumber.insurance.claimsPaid, 0);
  const asString = await run({
    insurance_claims: [{ status: 'paid', claimed_amount: '5000', assessed_amount: '0' }],
  });
  assert.equal(asString.insurance.claimsPaid, 0);
});

test('loss ratio is null with no premium, never zero', async () => {
  const out = await run({
    insurance_claims: [{ status: 'paid', claimed_amount: '100', assessed_amount: '100' }],
  });
  assert.equal(out.insurance.lossRatio, null);
});

test('loss ratio is a percentage to one decimal', async () => {
  const out = await run({
    insurance_policies: [{ farmer_id: 'f1', premium: '1000', status: 'active' }],
    insurance_claims: [{ status: 'paid', claimed_amount: '755', assessed_amount: '755' }],
  });
  assert.equal(out.insurance.lossRatio, 75.5);
});

// --- input supply -------------------------------------------------------
test('a draft or cancelled order is not a sale', async () => {
  const out = await run({
    supplier_orders: [
      { farmer_id: 'f1', status: 'delivered', total_amount: '1000' },
      { farmer_id: 'f2', status: 'draft', total_amount: '9999' },
      { farmer_id: 'f3', status: 'cancelled', total_amount: '9999' },
    ],
  });
  assert.equal(out.supply.orders, 1);
  assert.equal(out.supply.salesValue, 1000);
  assert.equal(out.supply.farmersBuying, 1);
});

test('a failed delivery is still a sale that was made', async () => {
  const out = await run({
    supplier_orders: [{ farmer_id: 'f1', status: 'failed_delivery', total_amount: '250' }],
  });
  assert.equal(out.supply.orders, 1);
  assert.equal(out.supply.salesValue, 250);
});

test('a cooperative buying inputs does not inflate the farmer count', async () => {
  const out = await run({
    supplier_orders: [{ farmer_id: null, cooperative_id: 'c1', status: 'delivered', total_amount: '100' }],
  });
  assert.equal(out.supply.orders, 1);
  assert.equal(out.supply.farmersBuying, 0);
});

// --- offtake ------------------------------------------------------------
test('tonnes are kilogrammes divided by a thousand, to two decimals', async () => {
  const out = await run({
    processor_intake: [
      { farmer_id: 'f1', net_weight_kg: '1500', amount: '300000' },
      { farmer_id: 'f2', net_weight_kg: '2250', amount: '450000' },
    ],
  });
  assert.equal(out.offtake.tonnes, 3.75);
  assert.equal(out.offtake.valuePaid, 750000);
  assert.equal(out.offtake.farmersSupplying, 2);
});

// --- the organisations themselves --------------------------------------
test('partners are active, never approved — user_status has no such value', async () => {
  const out = await run({
    partners: [
      { org_type: 'insurance', status: 'active' },
      { org_type: 'supplier', status: 'pending' },
      { org_type: 'processor', status: 'suspended' },
    ],
  });
  assert.equal(out.organisations.active, 1);
  assert.equal(out.organisations.total, 3);
});

test('a partner with no org_type is counted as unassigned, so the types add up', async () => {
  const out = await run({
    partners: [
      { org_type: 'insurance', status: 'active' },
      { org_type: null, status: 'active' },
    ],
  });
  const t = out.organisations.byType;
  const sum = t.financial_institution + t.insurance + t.supplier + t.processor + t.unassigned;
  assert.equal(sum, out.organisations.total);
  assert.equal(t.unassigned, 1);
});

// --- the ceiling --------------------------------------------------------
test('hitting the row cap sets truncated so the page can say the figure is a floor', async () => {
  const policies = Array.from({ length: 20000 }, (_, i) => ({
    farmer_id: `f${i}`, premium: '1', status: 'active',
  }));
  const out = await run({ insurance_policies: policies });
  assert.equal(out.truncated, true);
  assert.equal(out.cap, 20000);
});

test('a page that is one row short of the cap is not truncated', async () => {
  const policies = Array.from({ length: 19999 }, (_, i) => ({
    farmer_id: `f${i}`, premium: '1', status: 'active',
  }));
  const out = await run({ insurance_policies: policies });
  assert.equal(out.truncated, false);
});

// --- failure ------------------------------------------------------------
test('a failing table returns null so the rest of the dashboard still loads', async () => {
  assert.equal(await run({}, 'supplier_orders'), null);
  assert.equal(await run({}, 'insurance_policies'), null);
  assert.equal(await run({}, 'processor_intake'), null);
});

test('junk in a numeric column is zero, not NaN leaking onto the card', async () => {
  const out = await run({
    insurance_policies: [
      { farmer_id: 'f1', premium: null, status: 'active' },
      { farmer_id: 'f2', premium: 'abc', status: 'active' },
      { farmer_id: 'f3', premium: '40', status: 'active' },
    ],
  });
  assert.equal(out.insurance.premiumCollected, 40);
});
