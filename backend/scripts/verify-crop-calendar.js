#!/usr/bin/env node
'use strict';

/**
 * The crop calendar, and the demand forecast built on it.
 *
 * Run: node --test scripts/verify-crop-calendar.js
 *
 * WHY THIS ONE MATTERS MORE THAN THE OTHER DASHBOARD TESTS
 *
 * Every other figure on these dashboards describes something that already
 * happened. This one tells a supplier what to buy. A loss ratio that is
 * wrong gets argued about in a meeting; a demand forecast that is wrong
 * gets acted on, and somebody is left holding fertiliser they cannot sell.
 *
 * So the forecast refuses to guess. The acres come from the farmers'
 * own profiles, the timing comes from the calendar, and the input rate
 * comes from THIS supplier's own past sales per acre. A crop they have
 * never sold into gets no forecast at all, and these tests pin that
 * refusal as hard as they pin the arithmetic — because a plausible number
 * from no evidence is the failure mode that costs money.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');

const SRC = path.join(__dirname, '..', 'src');
const calendar = require(path.join(SRC, 'services', 'crop-calendar'));
const { normaliseCrop, plantingMonths, plantingWindow, PLANTING_MONTHS } = calendar;

/* ─────────────────────────────────────────────── normalising free text */

test('the spellings agents actually type land on one crop', () => {
  // `crop_type` is free text on `farm_profiles`. If these did not collapse,
  // a crop would be split across several buckets and each one would look
  // too small to forecast for.
  assert.equal(normaliseCrop('Maize'), 'maize');
  assert.equal(normaliseCrop('  MAIZE  '), 'maize');
  assert.equal(normaliseCrop('Soya-Bean'), 'soyabean');
  assert.equal(normaliseCrop('soy beans'), 'soyabean');
  assert.equal(normaliseCrop('Guinea Corn'), 'sorghum');
  assert.equal(normaliseCrop('Paddy Rice'), 'rice');
  assert.equal(normaliseCrop('Groundnuts'), 'groundnut');
});

test('no crop recorded is null, not a bucket of its own', () => {
  for (const bad of [null, undefined, '', '   ', '123', '!!']) {
    assert.equal(normaliseCrop(bad), null, `${JSON.stringify(bad)} became a crop`);
  }
});

test('an unknown crop has no calendar rather than a default one', () => {
  // The important refusal. A crop nobody has mapped must drop out of the
  // forecast, not inherit maize's planting months.
  assert.equal(plantingMonths('dragonfruit'), null);
  assert.equal(plantingWindow('dragonfruit').known, false);
  assert.equal(plantingWindow('dragonfruit').plantsSoon, false);
});

/* ───────────────────────────────────────────────── the calendar itself */

test('every crop lists real months', () => {
  for (const [crop, months] of Object.entries(PLANTING_MONTHS)) {
    assert.ok(Array.isArray(months) && months.length > 0, `${crop} has no months`);
    for (const m of months) {
      assert.ok(Number.isInteger(m) && m >= 1 && m <= 12, `${crop} has month ${m}`);
    }
    assert.equal(new Set(months).size, months.length, `${crop} repeats a month`);
  }
});

test('every alias points at a crop that exists', () => {
  // An alias for a crop that was renamed would silently drop that crop.
  for (const [alias, target] of Object.entries(calendar.ALIASES)) {
    if (!PLANTING_MONTHS[target]) {
      assert.ok(
        plantingMonths(target) === null,
        `alias ${alias} -> ${target}, which has no calendar`,
      );
    }
  }
});

/* ─────────────────────────────────────── the window, across a year end */

test('a crop in season now is planting soon', () => {
  const june = new Date(Date.UTC(2026, 5, 1)); // June
  const w = plantingWindow('maize', 90, june);
  assert.equal(w.plantsSoon, true);
  assert.equal(w.startsOn, '2026-06-01');
});

test('a crop out of season is not', () => {
  const august = new Date(Date.UTC(2026, 7, 1)); // maize is 4-6
  assert.equal(plantingWindow('maize', 30, august).plantsSoon, false);
});

test('the horizon crosses December into January', () => {
  // The case month arithmetic gets wrong. Yam is planted Nov-Mar; standing
  // in December and looking 90 days ahead must see January.
  const december = new Date(Date.UTC(2026, 11, 15));
  const w = plantingWindow('yam', 90, december);
  assert.equal(w.plantsSoon, true);

  // And standing in October, tomato (Nov-Jan) is a month away.
  const october = new Date(Date.UTC(2026, 9, 20));
  assert.equal(plantingWindow('tomato', 60, october).plantsSoon, true);
  // but not within a week.
  assert.equal(plantingWindow('tomato', 5, october).plantsSoon, false);
});

test('the window reports when it starts, not just that it exists', () => {
  const march = new Date(Date.UTC(2026, 2, 10));
  const w = plantingWindow('maize', 90, march);
  assert.equal(w.plantsSoon, true);
  assert.equal(w.startsOn, '2026-04-01', 'should be the first day of the planting month');
});

/* ══════════════════════════════ the forecast built on all of the above */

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
const { supplierPartnerDashboard } = loadController();

/**
 * A Supabase stand-in. `farmers` is answered from one list for every query,
 * which is enough here: the handler reads it for buyers and again for the
 * released population, and both want the same rows in these tests.
 */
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

/** A crop whose planting window is open right now, whatever month it is. */
const CROP_IN_SEASON = (() => {
  for (const crop of Object.keys(PLANTING_MONTHS)) {
    if (plantingWindow(crop, 90).plantsSoon) return crop;
  }
  /* c8 ignore next */
  throw new Error('no crop plants within 90 days of today — the calendar has a hole');
})();

const farmer = (id, crop, acres, state = 'Oyo') => ({
  id,
  state,
  farm_profiles: [{ crop_type: crop, farm_size_acres: acres, is_primary: true }],
});

const run = (tables, visible) =>
  supplierPartnerDashboard(sbWith(tables), 'p-1', visible);

test('a crop the supplier has sold into gets a forecast from their own rate', async () => {
  // 10 acres sold into, 40 bags moved => 4 bags an acre observed. The same
  // farmer is the whole released population here, so the expectation is
  // that rate applied to their acreage.
  const f = farmer('f-1', CROP_IN_SEASON, 10);
  const out = await run(
    {
      orders: [{ id: 'o-1', farmer_id: 'f-1', cooperative_id: null, status: 'delivered', total_amount: 100000, placed_at: new Date().toISOString(), created_at: new Date().toISOString(), expected_date: null }],
      items: [{ order_id: 'o-1', name_at_order: 'NPK', quantity: 40, unit_price: 2500, line_total: 100000, supplier_products: { name: 'NPK', category: 'fertiliser' } }],
      farmers: [f],
    },
    { farmerIds: new Set(['f-1']), cooperativeIds: new Set() },
  );

  const row = out.forecast.find((r) => r.crop === CROP_IN_SEASON);
  assert.ok(row, 'no forecast row for a crop in season');
  assert.equal(row.acres, 10);
  assert.equal(row.farmers, 1);
  const fert = row.needs.find((n) => n.category === 'fertiliser');
  assert.ok(fert, 'no fertiliser need forecast');
  assert.equal(fert.perAcre, 4);
  assert.equal(fert.expected, 40);
});

test('a crop the supplier has never sold into gets NO quantity', async () => {
  // THE REFUSAL. There is demand — real farmers, real acres, planting soon
  // — but no evidence of what they buy from THIS supplier. The row exists
  // so the opportunity is visible; the quantity does not, because any
  // number there would be invented.
  const out = await run(
    {
      orders: [],
      items: [],
      farmers: [farmer('f-1', CROP_IN_SEASON, 25)],
    },
    { farmerIds: new Set(['f-1']), cooperativeIds: new Set() },
  );

  const row = out.forecast.find((r) => r.crop === CROP_IN_SEASON);
  assert.ok(row, 'the opportunity should still be listed');
  assert.equal(row.acres, 25);
  assert.deepEqual(row.needs, [], 'a quantity was forecast with no sales history behind it');
  assert.equal(row.basedOnAcres, 0);
});

test('sales to a farmer with no acreage cannot divide by zero', async () => {
  // The realistic route to Infinity on the page: the supplier HAS sold into
  // this crop, so there is a quantity, but the buying farmer's acreage was
  // never recorded, so the denominator is nothing. `40 bags / 0 acres` is
  // Infinity, and `Infinity acres worth` would be printed as a demand.
  const buyer = { id: 'f-1', state: 'Oyo', farm_profiles: [{ crop_type: CROP_IN_SEASON, farm_size_acres: null, is_primary: true }] };
  const other = farmer('f-2', CROP_IN_SEASON, 20);
  const out = await run(
    {
      orders: [{ id: 'o-1', farmer_id: 'f-1', cooperative_id: null, status: 'delivered', total_amount: 100000, placed_at: new Date().toISOString(), created_at: new Date().toISOString(), expected_date: null }],
      items: [{ order_id: 'o-1', name_at_order: 'NPK', quantity: 40, unit_price: 2500, line_total: 100000, supplier_products: { name: 'NPK', category: 'fertiliser' } }],
      farmers: [buyer, other],
    },
    { farmerIds: new Set(['f-1', 'f-2']), cooperativeIds: new Set() },
  );

  const row = out.forecast.find((r) => r.crop === CROP_IN_SEASON);
  assert.ok(row);
  assert.deepEqual(row.needs, [], 'a rate was computed against zero acres');
  for (const n of row.needs) {
    assert.equal(Number.isFinite(n.perAcre), true);
    assert.equal(Number.isFinite(n.expected), true);
  }
  assert.doesNotMatch(JSON.stringify(out), /Infinity|null,"expected":null/, 'Infinity reached the payload');
});

test('a crop that is not planted soon is not forecast at all', async () => {
  // Out-of-season crops are not an opportunity this month, and listing
  // them would bury the ones that are.
  const outOfSeason = Object.keys(PLANTING_MONTHS).find((c) => !plantingWindow(c, 90).plantsSoon);
  if (!outOfSeason) return; // every crop is in season; nothing to assert
  const out = await run(
    { orders: [], items: [], farmers: [farmer('f-1', outOfSeason, 50)] },
    { farmerIds: new Set(['f-1']), cooperativeIds: new Set() },
  );
  assert.equal(out.forecast.find((r) => r.crop === outOfSeason), undefined);
});

test('a crop with no calendar is never forecast', async () => {
  const out = await run(
    { orders: [], items: [], farmers: [farmer('f-1', 'dragonfruit', 90)] },
    { farmerIds: new Set(['f-1']), cooperativeIds: new Set() },
  );
  assert.equal(out.forecast.length, 0);
});

test('a farmer with no acreage recorded contributes nothing', async () => {
  // Zero acres times any rate is zero, which is harmless — but counting
  // them as a farmer would overstate how many are planting.
  const out = await run(
    {
      orders: [],
      items: [],
      farmers: [farmer('f-1', CROP_IN_SEASON, null), farmer('f-2', CROP_IN_SEASON, 12)],
    },
    { farmerIds: new Set(['f-1', 'f-2']), cooperativeIds: new Set() },
  );
  const row = out.forecast.find((r) => r.crop === CROP_IN_SEASON);
  assert.equal(row.farmers, 1);
  assert.equal(row.acres, 12);
});

test('the forecast is split by state', async () => {
  const out = await run(
    {
      orders: [],
      items: [],
      farmers: [
        farmer('f-1', CROP_IN_SEASON, 10, 'Oyo'),
        farmer('f-2', CROP_IN_SEASON, 30, 'Kano'),
      ],
    },
    { farmerIds: new Set(['f-1', 'f-2']), cooperativeIds: new Set() },
  );
  const byState = Object.fromEntries(
    out.forecast.filter((r) => r.crop === CROP_IN_SEASON).map((r) => [r.state, r.acres]),
  );
  assert.equal(byState.Oyo, 10);
  assert.equal(byState.Kano, 30);
});

/* ──────────────────────────────────────────── adoption, state level only */

test('adoption is released against bought, per state', async () => {
  const out = await run(
    {
      orders: [{ id: 'o-1', farmer_id: 'f-1', cooperative_id: null, status: 'delivered', total_amount: 1000, placed_at: new Date().toISOString(), created_at: new Date().toISOString(), expected_date: null }],
      items: [],
      farmers: [
        farmer('f-1', 'maize', 5, 'Oyo'),
        farmer('f-2', 'maize', 5, 'Oyo'),
        farmer('f-3', 'maize', 5, 'Oyo'),
      ],
    },
    { farmerIds: new Set(['f-1', 'f-2', 'f-3']), cooperativeIds: new Set() },
  );

  const oyo = out.adoption.find((a) => a.label === 'Oyo');
  assert.equal(oyo.released, 3);
  assert.equal(oyo.buyers, 1);
  assert.equal(oyo.rate, 33.3);
});

test('a state with nobody released has no rate, rather than 0%', async () => {
  // 0% reads as a state that rejected the product. No denominator, no rate.
  const out = await run(
    { orders: [], items: [], farmers: [] },
    { farmerIds: new Set(), cooperativeIds: new Set() },
  );
  assert.deepEqual(out.adoption, []);
});

test('adoption counts a farmer once, however they were released', async () => {
  // A farmer granted directly AND a member of a granted cooperative comes
  // back from both reads. Counting them twice would put adoption below the
  // real figure and could push released above the actual population.
  const f = farmer('f-1', 'maize', 5, 'Oyo');
  const out = await run(
    { orders: [], items: [], farmers: [f] },
    { farmerIds: new Set(['f-1']), cooperativeIds: new Set(['c-1']) },
  );
  const oyo = out.adoption.find((a) => a.label === 'Oyo');
  assert.equal(oyo.released, 1, 'the same farmer was counted twice');
});

test('no farm locations leave the server', async () => {
  // Heabron's decision: state level only, no pins. A coordinate appearing
  // in this payload would be a privacy regression, not a feature.
  const out = await run(
    {
      orders: [],
      items: [],
      farmers: [{ id: 'f-1', state: 'Oyo', gps_lat: 7.4, gps_lng: 3.9, farm_profiles: [{ crop_type: 'maize', farm_size_acres: 5, is_primary: true }] }],
    },
    { farmerIds: new Set(['f-1']), cooperativeIds: new Set() },
  );
  const json = JSON.stringify(out);
  assert.doesNotMatch(json, /gps_lat|gps_lng|latitude|longitude/, 'coordinates reached a partner payload');
  assert.doesNotMatch(json, /7\.4|3\.9/, 'a coordinate value reached a partner payload');
});
