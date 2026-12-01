#!/usr/bin/env node
'use strict';

/**
 * The aggregator's six figures.
 *
 * Run: node --test scripts/verify-processor-dashboard.js
 *
 * TWO OF THESE GET ACTED ON, NOT JUST READ
 *
 * "Upcoming harvests" and the harvest forecast are what a processor books
 * trucks and warehouse space against. A tonnage that is too high leaves
 * them paying for an empty lorry; too low and the produce sits in a field
 * in the rain. So the rules about what counts as still-standing are pinned
 * here: already harvested does not count, no expected date does not count,
 * and a date that has passed is a different figure — the one the card
 * calls "pending deliveries".
 *
 * The quality score is the other one. It is a letter grade averaged into a
 * number, and the temptation is to read anything in that column as a
 * grade. "good" is somebody's opinion and scoring it as a B would put an
 * invented number into an average the processor prices on.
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
const { processorPartnerDashboard } = loadController();

const sbWith = ({
  intake = [],
  farmers = [],
  cooperatives = [],
  productions = [],
  lpos = [],
  payments = [],
}) => ({
  from(table) {
    const rows = {
      processor_intake: intake,
      farmers,
      cooperatives,
      seasonal_productions: productions,
      processor_lpos: lpos,
      processor_payments: payments,
    }[table] || [];
    const builder = {
      select: () => builder,
      eq: () => builder,
      in: () => builder,
      order: () => builder,
      limit: () => builder,
      then: (resolve, reject) => Promise.resolve({ data: rows, error: null }).then(resolve, reject),
    };
    return builder;
  },
});

const run = (tables, visible = { farmerIds: new Set(['f-1']), cooperativeIds: new Set() }) =>
  processorPartnerDashboard(sbWith(tables), 'p-1', visible);

const load = (over = {}) => ({
  id: `i-${Math.random()}`,
  farmer_id: 'f-1',
  cooperative_id: null,
  crop: 'rice',
  net_weight_kg: 1000,
  gross_weight_kg: 1050,
  moisture_pct: 13,
  grade: 'B',
  price_per_kg: 600,
  amount: 600000,
  received_at: '2026-10-15T09:00:00Z',
  ...over,
});

const daysOut = (n) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const production = (over = {}) => ({
  id: `p-${Math.random()}`,
  farmer_id: 'f-1',
  crop: 'rice',
  expected_harvest_date: daysOut(10),
  expected_yield_tonnes: 5,
  actual_yield_tonnes: null,
  ...over,
});

/* ───────────────────────────────────────────────── the offtake figures */

test('tonnes, value and suppliers are what the intake says', async () => {
  const out = await run({
    intake: [
      load({ farmer_id: 'f-1', net_weight_kg: 12000, amount: 7200000 }),
      load({ farmer_id: 'f-2', net_weight_kg: 8000, amount: 4800000 }),
      load({ farmer_id: 'f-1', net_weight_kg: 5000, amount: 3000000 }),
    ],
    farmers: [{ id: 'f-1', state: 'Kebbi' }, { id: 'f-2', state: 'Kano' }],
  });

  assert.equal(out.offtake.suppliers, 2, 'the same farmer twice is one supplier');
  assert.equal(out.offtake.totalTonnes, 25);
  assert.equal(out.offtake.totalValue, 15000000);
  assert.equal(out.offtake.loads, 3);
});

test('net weight is what counts, not gross', async () => {
  // The farmer is paid on net and the warehouse receives net. Using gross
  // would overstate every tonnage on the page by the moisture deduction.
  const out = await run({ intake: [load({ gross_weight_kg: 1200, net_weight_kg: 1000 })] });
  assert.equal(out.offtake.totalKg, 1000);
});

test('offtake splits by crop and by state', async () => {
  const out = await run({
    intake: [
      load({ farmer_id: 'f-1', crop: 'Rice', net_weight_kg: 10000, amount: 6000000 }),
      load({ farmer_id: 'f-2', crop: 'paddy', net_weight_kg: 5000, amount: 3000000 }),
      load({ farmer_id: null, cooperative_id: 'c-1', crop: 'maize', net_weight_kg: 2000, amount: 800000 }),
    ],
    farmers: [{ id: 'f-1', state: 'Kebbi' }, { id: 'f-2', state: 'Kebbi' }],
    cooperatives: [{ id: 'c-1', state: 'Oyo' }],
  });

  const crop = Object.fromEntries(out.charts.byCrop.map((r) => [r.label, r.tonnes]));
  // "Rice" and "paddy" are the same crop; splitting them would halve both.
  assert.equal(crop.rice, 15);
  assert.equal(crop.maize, 2);

  const state = Object.fromEntries(out.charts.byState.map((r) => [r.label, r.tonnes]));
  assert.equal(state.Kebbi, 15);
  assert.equal(state.Oyo, 2, 'a cooperative intake did not land in its own state');
});

/* ───────────────────────────────────────────────────────────── quality */

test('the average grade is the letters, scored', async () => {
  // A=4, B=3, C=2, D=1. Two As and two Cs average to 3 — a B.
  const out = await run({
    intake: [load({ grade: 'A' }), load({ grade: 'A' }), load({ grade: 'C' }), load({ grade: 'C' })],
  });
  assert.equal(out.quality.averagePoints, 3);
  assert.equal(out.quality.averageGrade, 'B');
  assert.equal(out.quality.gradedLoads, 4);
});

test('a grade that is not a grade is not scored', async () => {
  // `grade` is free text on an intake. "good" is an opinion, and reading
  // it as a B would put an invented number into an average that is priced
  // on. It is counted as ungraded and reported.
  const out = await run({
    intake: [load({ grade: 'A' }), load({ grade: 'good' }), load({ grade: '' }), load({ grade: null })],
  });
  assert.equal(out.quality.averagePoints, 4, 'an unscoreable grade moved the average');
  assert.equal(out.quality.gradedLoads, 1);
  assert.equal(out.quality.ungradedLoads, 3);
});

test('lower case and padded grades still score', async () => {
  const out = await run({ intake: [load({ grade: ' b ' }), load({ grade: 'b' })] });
  assert.equal(out.quality.averagePoints, 3);
});

test('nothing graded means no score, not a D', async () => {
  // 0 would render as the worst produce anybody ever delivered.
  const out = await run({ intake: [load({ grade: null })] });
  assert.equal(out.quality.averagePoints, null);
  assert.equal(out.quality.averageGrade, null);
});

/* ─────────────────────────────── what is standing, and what is overdue */

test('upcoming harvest counts only what is still in the ground', async () => {
  const out = await run(
    {
      intake: [],
      farmers: [{ id: 'f-1', state: 'Kebbi' }],
      productions: [
        production({ expected_harvest_date: daysOut(7), expected_yield_tonnes: 10 }),
        production({ expected_harvest_date: daysOut(20), expected_yield_tonnes: 15 }),
        production({ expected_harvest_date: daysOut(45), expected_yield_tonnes: 50 }),
      ],
    },
  );

  assert.equal(out.harvest.tonnes14, 10);
  assert.equal(out.harvest.tonnes30, 25, '30 days includes the 14-day tonnage');
  assert.equal(out.harvest.farmers14, 1);
});

test('a harvest already recorded is not still coming', async () => {
  // THE ONE THAT WOULD HAVE THEM BOOK A TRUCK FOR NOTHING. The expected
  // date may still be in the future while the crop is already in.
  const out = await run({
    intake: [],
    farmers: [{ id: 'f-1', state: 'Kebbi' }],
    productions: [
      production({ expected_harvest_date: daysOut(7), expected_yield_tonnes: 10, actual_yield_tonnes: 9.4 }),
      production({ expected_harvest_date: daysOut(7), expected_yield_tonnes: 6 }),
    ],
  });
  assert.equal(out.harvest.tonnes14, 6);
});

test('a harvest date that has passed is overdue, not upcoming', async () => {
  // This is the "harvest ready but not yet picked up" card — the
  // processor's headache — and it must not be mixed into the forecast
  // they book trucks against.
  const out = await run({
    intake: [],
    farmers: [{ id: 'f-1', state: 'Kebbi' }],
    productions: [
      production({ expected_harvest_date: daysOut(-5), expected_yield_tonnes: 20 }),
      production({ expected_harvest_date: daysOut(5), expected_yield_tonnes: 8 }),
    ],
  });

  assert.equal(out.harvest.overdueTonnes, 20);
  assert.equal(out.harvest.overdueFarmers, 1);
  assert.equal(out.harvest.tonnes14, 8, 'an overdue harvest leaked into the upcoming figure');
  assert.equal(out.harvest.forecast.some((f) => f.tonnes === 20), false);
});

test('a production with no date or no yield is not forecast', async () => {
  const out = await run({
    intake: [],
    farmers: [{ id: 'f-1', state: 'Kebbi' }],
    productions: [
      production({ expected_harvest_date: null }),
      production({ expected_yield_tonnes: null }),
      production({ expected_yield_tonnes: 0 }),
    ],
  });
  assert.equal(out.harvest.tonnes14, 0);
  assert.equal(out.harvest.tonnes30, 0);
  assert.deepEqual(out.harvest.forecast, []);
});

test('the forecast groups by crop and state and says when it starts', async () => {
  const out = await run({
    intake: [],
    farmers: [{ id: 'f-1', state: 'Kebbi' }],
    productions: [
      production({ crop: 'rice', expected_harvest_date: daysOut(20), expected_yield_tonnes: 30 }),
      production({ crop: 'Paddy', expected_harvest_date: daysOut(10), expected_yield_tonnes: 20 }),
    ],
  });

  const rice = out.harvest.forecast.find((f) => f.crop === 'rice' && f.state === 'Kebbi');
  assert.equal(rice.tonnes, 50, 'rice and paddy should be one crop');
  assert.equal(rice.farmers, 2);
  assert.equal(rice.from, daysOut(10), 'should report the earliest date in the group');
});

test('the forecast is labelled as recorded expectations, not satellite', async () => {
  // Heabron asked for this "based on heabron satellite". There is no
  // satellite crop analytics in this platform — only map imagery — and a
  // processor books warehouse space on this number.
  const out = await run({ intake: [], productions: [] });
  assert.equal(out.harvest.source, 'recorded_expectations');
});

/* ──────────────────────────────────────────────────────────── trends */

test('the price trend is weighted by weight', async () => {
  // A 50kg load at an odd price must not move the line as much as a
  // 20-tonne one. A plain mean of prices would make it move more.
  const out = await run({
    intake: [
      load({ received_at: '2026-10-05T00:00:00Z', net_weight_kg: 20000, price_per_kg: 500 }),
      load({ received_at: '2026-10-20T00:00:00Z', net_weight_kg: 50, price_per_kg: 2000 }),
      load({ received_at: '2026-11-05T00:00:00Z', net_weight_kg: 10000, price_per_kg: 700 }),
    ],
  });

  const oct = out.charts.priceTrend.find((p) => p.month === '2026-10');
  // Weighted: (20000*500 + 50*2000) / 20050 = 503.74
  assert.ok(oct.pricePerKg > 500 && oct.pricePerKg < 510, `weighted price was ${oct.pricePerKg}`);
  assert.equal(out.charts.priceTrend.find((p) => p.month === '2026-11').pricePerKg, 700);
});

test('an unpriced load is left out of the price trend, not counted as zero', async () => {
  const out = await run({
    intake: [
      load({ received_at: '2026-10-05T00:00:00Z', net_weight_kg: 1000, price_per_kg: 600 }),
      load({ received_at: '2026-10-06T00:00:00Z', net_weight_kg: 1000, price_per_kg: null }),
    ],
  });
  assert.equal(out.charts.priceTrend.find((p) => p.month === '2026-10').pricePerKg, 600);
});

test('the quality trend is by month and only of graded loads', async () => {
  const out = await run({
    intake: [
      load({ received_at: '2026-09-10T00:00:00Z', grade: 'A' }),
      load({ received_at: '2026-09-20T00:00:00Z', grade: 'C' }),
      load({ received_at: '2026-10-10T00:00:00Z', grade: 'B' }),
      load({ received_at: '2026-10-11T00:00:00Z', grade: 'unknown' }),
    ],
  });

  const sep = out.charts.qualityTrend.find((q) => q.month === '2026-09');
  assert.equal(sep.points, 3);
  assert.equal(sep.loads, 2);
  const oct = out.charts.qualityTrend.find((q) => q.month === '2026-10');
  assert.equal(oct.points, 3);
  assert.equal(oct.loads, 1, 'an ungradeable load was counted in the trend');
});

/* ───────────────────────────────────────────────────────────── edges */

test('an empty book is zero, not an error', async () => {
  const out = await run({ intake: [], productions: [] });
  assert.equal(out.offtake.totalTonnes, 0);
  assert.equal(out.offtake.suppliers, 0);
  assert.equal(out.quality.averagePoints, null);
  assert.equal(out.harvest.tonnes14, 0);
  assert.deepEqual(out.charts.byCrop, []);
  assert.deepEqual(out.charts.priceTrend, []);
});

test('a non-numeric weight or amount is ignored, not added as NaN', async () => {
  const out = await run({
    intake: [load({ net_weight_kg: 1000, amount: 600000 }), load({ net_weight_kg: null, amount: 'abc' })],
  });
  assert.equal(out.offtake.totalKg, 1000);
  assert.equal(out.offtake.totalValue, 600000);
  assert.equal(Number.isFinite(out.offtake.totalValue), true);
});

test('no farm locations leave the server', async () => {
  const out = await run({
    intake: [load()],
    farmers: [{ id: 'f-1', state: 'Kebbi', gps_lat: 12.4, gps_lng: 4.2 }],
    productions: [production()],
  });
  assert.doesNotMatch(JSON.stringify(out), /gps_lat|gps_lng|12\.4|4\.2/, 'a coordinate reached a partner payload');
});

test('the response says which book it is', async () => {
  const out = await run({ intake: [] });
  assert.equal(out.kind, 'processor');
});

/* ────────────────────────────────── the order book and its tables */

/**
 * The four tables the aggregator's review asked for read off two
 * records: the order, and what came in against it. Three rules decide
 * whether the money columns are right.
 *
 * A settled order is not a commitment. Counting paid and cancelled
 * orders into "committed" would show a book that only ever grows.
 *
 * What is owed rests on what actually arrived, once anything has. A
 * farmer who delivers 950kg against a 1000kg order is owed for 950.
 *
 * An advance stops being at risk the moment crop arrives against it. It
 * is still owed against, but it is no longer money out with nothing
 * behind it, and conflating the two overstates the exposure that the
 * next advance decision rests on.
 */

const anLpo = (over = {}) => ({
  id: 'l1',
  lpo_no: 'LPO-0001',
  farmer_id: 'f-1',
  cooperative_id: null,
  crop: 'maize',
  quantity_kg: 1000,
  price_per_kg: 450,
  total_amount: 450000,
  status: 'accepted',
  collected_kg: 0,
  collected_value: 0,
  amount_paid: 0,
  advance_paid: 0,
  created_at: '2026-10-01T00:00:00Z',
  ...over,
});

test('a settled order is not counted as a live commitment', async () => {
  const out = await run({
    lpos: [
      anLpo({ id: 'a', status: 'accepted' }),
      anLpo({ id: 'b', lpo_no: 'LPO-0002', status: 'paid', collected_at: 'x' }),
      anLpo({ id: 'c', lpo_no: 'LPO-0003', status: 'cancelled' }),
    ],
  });
  assert.equal(out.orders.open, 1);
  assert.equal(out.orders.committedValue, 450000);
  assert.equal(out.tables.lpos.length, 1);
});

test('what is owed follows the collected value, not the ordered value', async () => {
  const out = await run({
    lpos: [anLpo({ collected_kg: 950, collected_value: 427500, amount_paid: 100000 })],
  });
  assert.equal(out.orders.outstanding, 327500);
});

test('before anything arrives, the ordered value is what is owed', async () => {
  const out = await run({ lpos: [anLpo()] });
  assert.equal(out.orders.outstanding, 450000);
});

test('an advance against crop that has not arrived is at risk', async () => {
  const out = await run({
    lpos: [anLpo({ amount_paid: 100000, advance_paid: 100000 })],
  });
  assert.equal(out.orders.atRisk, 100000);
});

test('an advance stops being at risk once the crop arrives', async () => {
  const out = await run({
    lpos: [
      anLpo({ collected_kg: 950, collected_value: 427500, amount_paid: 100000, advance_paid: 100000 }),
    ],
  });
  assert.equal(out.orders.atRisk, 0);
  // Still owed against, though — the two are different questions.
  assert.equal(out.orders.outstanding, 327500);
});

test('the order table names the supplier rather than printing an id', async () => {
  const out = await run({
    lpos: [anLpo()],
    farmers: [{ id: 'f-1', full_name: 'Ada Nwosu', state: 'Kwara' }],
  });
  assert.equal(out.tables.lpos[0].supplier, 'Ada Nwosu');
  assert.equal(out.tables.lpos[0].lpoNo, 'LPO-0001');
});

test('a cooperative order is named too, not left blank', async () => {
  const out = await run({
    lpos: [anLpo({ farmer_id: null, cooperative_id: 'c-1' })],
    cooperatives: [{ id: 'c-1', name: 'Kwara Grain Union', state: 'Kwara' }],
  });
  assert.equal(out.tables.lpos[0].supplier, 'Kwara Grain Union');
});

test('the payments table carries the order it was against', async () => {
  const out = await run({
    lpos: [anLpo()],
    farmers: [{ id: 'f-1', full_name: 'Ada Nwosu', state: 'Kwara' }],
    payments: [
      { id: 'p1', payment_no: 'PAY-0001', lpo_id: 'l1', kind: 'advance', amount: 100000, paid_at: '2026-10-02T00:00:00Z', method: 'transfer' },
    ],
  });
  const [row] = out.tables.payments;
  assert.equal(row.lpoNo, 'LPO-0001');
  assert.equal(row.supplier, 'Ada Nwosu');
  assert.equal(row.kind, 'advance');
});

test('a payment whose order is outside the page does not crash the table', async () => {
  const out = await run({
    payments: [
      { id: 'p1', payment_no: 'PAY-0001', lpo_id: 'missing', kind: 'balance', amount: 5, paid_at: '2026-10-02T00:00:00Z' },
    ],
  });
  assert.equal(out.tables.payments[0].lpoNo, null);
  assert.equal(out.tables.payments[0].supplier, null);
});

test('the collections table is the most recent intake, newest first', async () => {
  const out = await run({
    intake: [
      { id: 'i1', farmer_id: 'f-1', crop: 'maize', net_weight_kg: 100, gross_weight_kg: 100, amount: 45000, received_at: '2026-10-01T00:00:00Z' },
      { id: 'i2', farmer_id: 'f-1', crop: 'maize', net_weight_kg: 200, gross_weight_kg: 200, amount: 90000, received_at: '2026-11-01T00:00:00Z' },
    ],
    farmers: [{ id: 'f-1', full_name: 'Ada Nwosu', state: 'Kwara' }],
  });
  assert.deepEqual(out.tables.collections.map((c) => c.id), ['i2', 'i1']);
  assert.equal(out.tables.collections[0].supplier, 'Ada Nwosu');
});

test('an empty book returns empty tables, not nulls the page has to guard', async () => {
  const out = await run({});
  assert.deepEqual(out.tables.lpos, []);
  assert.deepEqual(out.tables.collections, []);
  assert.deepEqual(out.tables.payments, []);
  assert.equal(out.orders.open, 0);
  assert.equal(out.orders.atRisk, 0);
});
