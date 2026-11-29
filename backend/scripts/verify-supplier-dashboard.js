#!/usr/bin/env node
'use strict';

/**
 * The input supplier's six figures.
 *
 * Run: node --test scripts/verify-supplier-dashboard.js
 *
 * WHAT WOULD BE WRONG QUIETLY
 *
 * Sales value is the figure a supplier reconciles against their own
 * accounts, so it is the one that gets noticed — but only if it is wrong by
 * a lot. Counting a draft basket or a cancelled order inflates it by a few
 * percent, which looks like a rounding difference and gets explained away.
 *
 * "Repeat buyers" is worse, because nobody can check it. A farmer who
 * ordered twice in one week is not a returning customer, and counting them
 * as one would overstate loyalty on a book nobody audits.
 *
 * And the season that both of those rest on is DERIVED from `placed_at` —
 * there is no season column on an order — so the derivation is pinned here
 * too, including the January case, where a dry season that began in
 * November has to stay one season rather than splitting at the new year.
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

const { supplierPartnerDashboard, seasonOf } = loadController();

/** A Supabase stand-in for the four tables this handler reads. */
const sbWith = ({ orders = [], items = [], farmers = [], cooperatives = [] }) => ({
  from(table) {
    const rows = { supplier_orders: orders, supplier_order_items: items, farmers, cooperatives }[table] || [];
    const builder = {
      select: () => builder,
      eq: () => builder,
      in: () => builder,
      limit: () => builder,
      then: (resolve, reject) => Promise.resolve({ data: rows, error: null }).then(resolve, reject),
    };
    return builder;
  },
});

const run = (tables, visible = { farmerIds: new Set(['f-1', 'f-2', 'f-3']) }) =>
  supplierPartnerDashboard(sbWith(tables), 'p-1', visible);

/** Inside the current wet or dry season, whichever it is today. */
const NOW = new Date().toISOString();
/** Comfortably in a different season: thirteen months back. */
const LAST_YEAR = new Date(Date.now() - 400 * 86400000).toISOString();

const order = (over = {}) => ({
  id: `o-${Math.random()}`,
  farmer_id: 'f-1',
  cooperative_id: null,
  status: 'delivered',
  total_amount: 50000,
  placed_at: NOW,
  created_at: NOW,
  delivered_at: null,
  expected_date: null,
  ...over,
});

/* ───────────────────────────────────────────── what counts as a sale */

test('the six figures are what the orders say', async () => {
  const out = await run({
    orders: [
      order({ id: 'o-1', farmer_id: 'f-1', total_amount: 120000, status: 'delivered' }),
      order({ id: 'o-2', farmer_id: 'f-2', total_amount: 80000, status: 'dispatched' }),
      order({ id: 'o-3', farmer_id: 'f-3', total_amount: 40000, status: 'placed' }),
    ],
    items: [
      { order_id: 'o-1', name_at_order: 'NPK 20:10:10 50kg', quantity: 20, unit_price: 6000, line_total: 120000, supplier_products: { name: 'NPK', category: 'fertiliser' } },
      { order_id: 'o-2', name_at_order: 'Improved maize seed', quantity: 10, unit_price: 8000, line_total: 80000, supplier_products: { name: 'Seed', category: 'seed' } },
    ],
    farmers: [{ id: 'f-1', state: 'Oyo', farm_profiles: [{ crop_type: 'maize', is_primary: true }] }],
  });

  assert.equal(out.reach.farmersReached, 3);
  assert.equal(out.sales.totalOrders, 3);
  assert.equal(out.sales.salesValue, 240000);
  assert.equal(out.sales.awaitingDelivery, 2); // dispatched + placed
  assert.equal(out.sales.topProduct.label, 'NPK 20:10:10 50kg');
  assert.equal(out.sales.deliveredCount, 1);
});

test('a draft is not an order and a cancelled order is not revenue', async () => {
  // The quiet overstatement: both have a total_amount sitting on the row.
  const out = await run({
    orders: [
      order({ total_amount: 100000, status: 'delivered' }),
      order({ farmer_id: 'f-2', total_amount: 900000, status: 'draft' }),
      order({ farmer_id: 'f-3', total_amount: 900000, status: 'cancelled' }),
    ],
  });

  assert.equal(out.sales.salesValue, 100000);
  assert.equal(out.sales.totalOrders, 1);
  assert.equal(out.reach.farmersReached, 1, 'a draft or cancelled order counted as a farmer reached');
});

test('a cancelled order is not awaiting delivery either', async () => {
  const out = await run({
    orders: [
      order({ status: 'cancelled' }),
      order({ status: 'draft' }),
      order({ status: 'confirmed' }),
    ],
  });
  assert.equal(out.sales.awaitingDelivery, 1);
});

test('an order promised by a date that has passed is flagged', async () => {
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const nextMonth = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const out = await run({
    orders: [
      order({ status: 'confirmed', expected_date: yesterday }),
      order({ status: 'confirmed', expected_date: nextMonth }),
      order({ status: 'delivered', expected_date: yesterday }),
    ],
  });
  assert.equal(out.sales.awaitingDelivery, 2);
  assert.equal(out.sales.overdueDelivery, 1, 'a delivered order was counted as overdue');
});

/* ─────────────────────────────────────────────────────── repeat buyers */

test('two orders in one season is one buying decision, not a repeat buyer', async () => {
  const out = await run({
    orders: [
      order({ farmer_id: 'f-1', placed_at: NOW }),
      order({ farmer_id: 'f-1', placed_at: NOW }),
    ],
  });
  assert.equal(out.reach.farmersReached, 1);
  assert.equal(out.reach.repeatBuyers, 0);
});

test('coming back in a later season is a repeat buyer', async () => {
  const out = await run({
    orders: [
      order({ farmer_id: 'f-1', placed_at: LAST_YEAR }),
      order({ farmer_id: 'f-1', placed_at: NOW }),
      order({ farmer_id: 'f-2', placed_at: NOW }),
    ],
  });
  assert.equal(out.reach.repeatBuyers, 1);
});

/* ────────────────────────────────────────────── the derived season */

test('wet is April to October, dry is November to March', () => {
  assert.equal(seasonOf('2026-04-01T00:00:00Z'), 'Wet 2026');
  assert.equal(seasonOf('2026-10-31T00:00:00Z'), 'Wet 2026');
  assert.equal(seasonOf('2026-11-01T00:00:00Z'), 'Dry 2026');
  assert.equal(seasonOf('2026-03-31T00:00:00Z'), 'Dry 2025');
});

test('a dry season that starts in November stays one season in January', () => {
  // The case that would split one buying season in two and make every
  // January customer look like somebody new.
  assert.equal(seasonOf('2026-12-20T00:00:00Z'), seasonOf('2027-01-10T00:00:00Z'));
  assert.equal(seasonOf('2027-01-10T00:00:00Z'), 'Dry 2026');
});

test('an unreadable date has no season rather than a wrong one', () => {
  for (const bad of [null, undefined, '', 'not a date']) assert.equal(seasonOf(bad), null);
});

/* ───────────────────────────────────────────────────── the breakdowns */

test('sales are split by state, crop, product and category', async () => {
  const out = await run({
    orders: [
      order({ id: 'o-1', farmer_id: 'f-1', total_amount: 100000 }),
      order({ id: 'o-2', farmer_id: 'f-2', total_amount: 60000 }),
      order({ id: 'o-3', farmer_id: null, cooperative_id: 'c-1', total_amount: 40000 }),
    ],
    items: [
      { order_id: 'o-1', name_at_order: 'NPK', quantity: 10, unit_price: 10000, line_total: 100000, supplier_products: { name: 'NPK', category: 'fertiliser' } },
      { order_id: 'o-2', name_at_order: 'Maize seed', quantity: 6, unit_price: 10000, line_total: 60000, supplier_products: { name: 'Maize seed', category: 'seed' } },
    ],
    farmers: [
      { id: 'f-1', state: 'Oyo', farm_profiles: [{ crop_type: 'maize', is_primary: true }] },
      { id: 'f-2', state: 'Kano', farm_profiles: [{ crop_type: 'rice', is_primary: true }] },
    ],
    cooperatives: [{ id: 'c-1', state: 'Oyo' }],
  });

  const state = Object.fromEntries(out.charts.byState.map((r) => [r.label, r.value]));
  assert.equal(state.Oyo, 140000, 'a cooperative order did not land in its own state');
  assert.equal(state.Kano, 60000);

  const crop = Object.fromEntries(out.charts.byCrop.map((r) => [r.label, r.value]));
  assert.equal(crop.maize, 100000);
  assert.equal(crop.rice, 60000);
  // An order placed by a cooperative has no one crop behind it.
  assert.equal(crop['Not recorded'], 40000);

  assert.equal(out.charts.byProduct[0].label, 'NPK');
  assert.equal(out.charts.byCategory[0].label, 'fertiliser');
});

test('two lines of the same product in one order is one order', async () => {
  // The card says "across N orders". A farmer buying two pack sizes of the
  // same fertiliser in a single order is one customer, not two, and
  // counting rows would claim more reach for that product than there was.
  const out = await run({
    orders: [order({ id: 'o-1', total_amount: 90000 })],
    items: [
      { order_id: 'o-1', name_at_order: 'NPK', quantity: 5, unit_price: 10000, line_total: 50000, supplier_products: { name: 'NPK', category: 'fertiliser' } },
      { order_id: 'o-1', name_at_order: 'NPK', quantity: 4, unit_price: 10000, line_total: 40000, supplier_products: { name: 'NPK', category: 'fertiliser' } },
    ],
  });

  assert.equal(out.charts.byProduct[0].orders, 1);
  assert.equal(out.charts.byProduct[0].value, 90000, 'both lines still count towards the money');
  assert.equal(out.charts.byProduct[0].quantity, 9);
});

test('a product renamed later does not rewrite what was sold', async () => {
  // `name_at_order` is the label the farmer actually bought under. Reading
  // through to the product would relabel last season's sales.
  const out = await run({
    orders: [order({ id: 'o-1', total_amount: 50000 })],
    items: [{
      order_id: 'o-1', name_at_order: 'NPK 20:10:10 (old pack)', quantity: 5, unit_price: 10000,
      line_total: 50000, supplier_products: { name: 'NPK Premium', category: 'fertiliser' },
    }],
  });
  assert.equal(out.charts.byProduct[0].label, 'NPK 20:10:10 (old pack)');
});

test('a missing line total is recomputed rather than dropped', async () => {
  const out = await run({
    orders: [order({ id: 'o-1', total_amount: 30000 })],
    items: [{ order_id: 'o-1', name_at_order: 'Herbicide', quantity: 3, unit_price: 10000, line_total: null, supplier_products: { name: 'Herbicide', category: 'agrochemical' } }],
  });
  assert.equal(out.charts.byProduct[0].value, 30000);
});

test('a buyer with no state recorded is shown as such, not dropped', async () => {
  // Dropping them would make the state chart disagree with the sales total
  // on the same screen.
  const out = await run({
    orders: [order({ id: 'o-1', farmer_id: 'f-9', total_amount: 25000 })],
    farmers: [],
  });
  const total = out.charts.byState.reduce((s, r) => s + r.value, 0);
  assert.equal(total, out.sales.salesValue);
  assert.equal(out.charts.byState[0].label, 'Not recorded');
});

/* ─────────────────────────────────────────────────────────── edges */

test('an empty book is zero, not an error', async () => {
  const out = await run({ orders: [], items: [] });
  assert.equal(out.sales.salesValue, 0);
  assert.equal(out.sales.totalOrders, 0);
  assert.equal(out.sales.topProduct, null);
  assert.equal(out.reach.farmersReached, 0);
  assert.equal(out.reach.repeatBuyers, 0);
  assert.deepEqual(out.charts.byProduct, []);
});

test('a non-numeric amount is ignored, not added as NaN', async () => {
  const out = await run({
    orders: [order({ total_amount: 50000 }), order({ farmer_id: 'f-2', total_amount: null }), order({ farmer_id: 'f-3', total_amount: 'abc' })],
  });
  assert.equal(out.sales.salesValue, 50000);
  assert.equal(Number.isFinite(out.sales.salesValue), true);
});

test('an unknown order status cannot corrupt a count', async () => {
  const out = await run({ orders: [order({ status: 'returned' })] });
  for (const n of Object.values(out.sales.byStatus)) assert.equal(Number.isFinite(n), true);
  assert.equal(out.sales.salesValue, 0, 'an unrecognised status was counted as a sale');
});

test('money is summed without float drift', async () => {
  const out = await run({
    orders: [order({ total_amount: 0.1 }), order({ farmer_id: 'f-2', total_amount: 0.2 })],
  });
  assert.equal(out.sales.salesValue, 0.3);
});

test('the response says which book it is', async () => {
  const out = await run({ orders: [] });
  assert.equal(out.kind, 'supplier');
});
