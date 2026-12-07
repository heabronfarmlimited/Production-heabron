#!/usr/bin/env node
'use strict';

/**
 * Who may see what, how much it costs, and what never leaves.
 *
 * Run: node --test scripts/verify-research-engine.js
 *
 * This is the file that matters. A researcher portal sells access to data
 * about named farmers who never agreed to be in anybody's paper, and
 * three things have to hold absolutely.
 *
 * NO IDENTIFIER LEAVES, EVER. NIN, BVN, phone, name, address, exact
 * coordinates. Not by a grant that names them, not by a field list that
 * sneaks one in, not by row-level output. The catalogue lists them so the
 * platform is honest about holding them; `selectableFields` is the only
 * way into the engine and never returns one.
 *
 * THE GRANT IS RE-READ EVERY TIME. A grant revoked, suspended or expired
 * after a query was priced must stop that query running. The brief says
 * permissions are re-checked at execution and at export, which is only
 * true if the check reads the database rather than anything carried over
 * from the preview.
 *
 * NOBODY IS BILLED TWICE. The ledger is the memory, and a repeat query
 * must come back at zero. Getting this wrong takes money from a customer
 * for something they already bought.
 *
 * Small-cell suppression is the fourth: an aggregate over three farmers
 * is those three farmers with a label on it.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');

const SRC = path.join(__dirname, '..', 'src');

function load(moduleRelPath) {
  const resolved = require.resolve(path.join(SRC, moduleRelPath));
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

const catalogue = load('services/research/catalogue.js');
const engine = load('services/research/engine.js');
const { QueryRefused } = engine;

/* ── a database that answers from fixtures ───────────────────────── */

function db(tables = {}) {
  const calls = [];
  const make = (table) => {
    const filters = [];
    const builder = {
      _table: table,
      select: () => builder,
      eq: (c, v) => {
        filters.push([c, v]);
        return builder;
      },
      in: (c, v) => {
        filters.push([c, v]);
        return builder;
      },
      gte: () => builder,
      lte: () => builder,
      gt: () => builder,
      not: () => builder,
      ilike: () => builder,
      order: () => builder,
      range: () => builder,
      limit: () => builder,
      maybeSingle: async () => {
        calls.push({ table, filters });
        const rows = resolve(table, filters);
        return { data: rows[0] ?? null, error: null };
      },
      single: async () => {
        calls.push({ table, filters });
        const rows = resolve(table, filters);
        return { data: rows[0] ?? null, error: null };
      },
      then: (res, rej) => {
        calls.push({ table, filters });
        return Promise.resolve({ data: resolve(table, filters), error: null }).then(res, rej);
      },
    };
    return builder;
  };

  const resolve = (table, filters) => {
    let rows = tables[table] || [];
    for (const [col, val] of filters) {
      if (Array.isArray(val)) rows = rows.filter((r) => val.includes(r[col]));
      else rows = rows.filter((r) => r[col] === val);
    }
    return rows;
  };

  return { from: make, _calls: calls };
}

const SETTINGS = [
  { key: 'research.price_per_record_ngn', value: 500 },
  { key: 'research.min_group_size', value: 5 },
];

const approvedResearcher = { id: 'r-1', status: 'approved' };

const productionDataset = {
  id: 'd-1',
  code: 'seasonal_production',
  name: 'Seasonal production and yields',
  is_published: true,
  max_granularity: 'state',
  last_refreshed_at: null,
};

const aGrant = (over = {}) => ({
  id: 'g-1',
  researcher_id: 'r-1',
  dataset_id: 'd-1',
  allowed_fields: [],
  states: [],
  crops: [],
  period_start: null,
  period_end: null,
  max_granularity: 'state',
  status: 'active',
  expires_at: null,
  ...over,
});

const baseSpec = { fields: ['crop', 'actual_yield_tonnes'], states: [], crops: [] };

const authorise = (over = {}) => {
  const { grants = [aGrant()], spec = baseSpec, researcher = approvedResearcher, datasetRow = productionDataset } = over;
  return engine.authorise(db({ researcher_access_grants: grants, platform_settings: SETTINGS }), {
    researcher,
    datasetRow,
    spec,
  });
};

/* ── nothing identifying is ever selectable ──────────────────────── */

test('no dataset offers an identifier a researcher could trace to a person', () => {
  const banned = /^(nin|bvn|phone|alt_phone|address|full_name|leader_name|leader_phone|gps_lat|gps_lng|date_of_birth|disbursement_account_details)$/;
  for (const code of Object.keys(catalogue.DATASETS)) {
    for (const f of catalogue.selectableFields(code)) {
      assert.ok(
        !banned.test(f.name),
        `${code} would release "${f.name}" — mark it restricted in the catalogue`,
      );
    }
  }
});

test('the identifiers are listed in the catalogue, not hidden from it', () => {
  // Honesty about what the platform holds. A researcher learning that NIN
  // exists and is withheld is better served than one left to guess.
  const names = catalogue.DATASETS.farmer_demographics.fields.map((f) => f.name);
  for (const f of ['nin', 'bvn', 'phone', 'full_name', 'address']) {
    assert.ok(names.includes(f), `farmer_demographics should document "${f}" as restricted`);
  }
});

test('readableColumns never returns a restricted column, even when asked for one', () => {
  const cols = catalogue.readableColumns('farmer_demographics', ['state', 'nin', 'bvn', 'phone']);
  assert.ok(cols.includes('state'));
  for (const bad of ['nin', 'bvn', 'phone']) assert.ok(!cols.includes(bad), `${bad} leaked`);
});

test('asking for a restricted field is refused, not silently dropped', async () => {
  // Dropping it would hand back a result that looks complete and is not.
  await assert.rejects(
    authorise({ spec: { ...baseSpec, fields: ['crop', 'nin'] } }),
    /do not have access to: nin/i,
  );
});

/* ── the grant decides, and it is read every time ────────────────── */

test('no grant at all means no access', async () => {
  await assert.rejects(authorise({ grants: [] }), /no approved access/i);
});

test('a revoked grant stops a query', async () => {
  await assert.rejects(authorise({ grants: [aGrant({ status: 'revoked' })] }), /revoked/i);
});

test('a suspended grant stops a query', async () => {
  await assert.rejects(authorise({ grants: [aGrant({ status: 'suspended' })] }), /suspended/i);
});

test('an expired grant stops a query even while its status still says active', async () => {
  // Expiry is a date. No row is written when it passes, so a check that
  // trusted the status column would keep serving data on a dead grant.
  const yesterday = new Date(Date.now() - 86400000).toISOString();
  await assert.rejects(
    authorise({ grants: [aGrant({ status: 'active', expires_at: yesterday })] }),
    /expired/i,
  );
});

test('a grant expiring tomorrow still works', async () => {
  const tomorrow = new Date(Date.now() + 86400000).toISOString();
  const out = await authorise({ grants: [aGrant({ expires_at: tomorrow })] });
  assert.deepEqual(out.normalised.fields, ['crop', 'actual_yield_tonnes']);
});

test('an unapproved researcher is refused whatever their grants say', async () => {
  for (const status of ['submitted', 'pending_review', 'more_info', 'rejected', 'suspended']) {
    await assert.rejects(
      authorise({ researcher: { id: 'r-1', status } }),
      /not approved/i,
      `status ${status} should be refused`,
    );
  }
});

test('an unpublished dataset is not queryable', async () => {
  await assert.rejects(
    authorise({ datasetRow: { ...productionDataset, is_published: false } }),
    /not available/i,
  );
});

/* ── the grant narrows what was asked for ────────────────────────── */

test('a field outside the grant is refused by name, so it can be requested', async () => {
  await assert.rejects(
    authorise({
      grants: [aGrant({ allowed_fields: ['crop'] })],
      spec: { ...baseSpec, fields: ['crop', 'actual_yield_tonnes'] },
    }),
    /actual_yield_tonnes/,
  );
});

test('geography is narrowed to the grant rather than refused', async () => {
  // Three granted states and five asked for gives the three, which is the
  // useful answer.
  const out = await authorise({
    grants: [aGrant({ states: ['Kwara', 'Niger'] })],
    spec: { ...baseSpec, states: ['Kwara', 'Niger', 'Lagos'] },
  });
  assert.deepEqual(out.normalised.states.sort(), ['Kwara', 'Niger']);
});

test('asking only for states outside the grant is refused, not silently emptied', async () => {
  await assert.rejects(
    authorise({
      grants: [aGrant({ states: ['Kwara'] })],
      spec: { ...baseSpec, states: ['Lagos'] },
    }),
    /outside it/i,
  );
});

test('asking for nothing in particular gets the granted states, not everything', async () => {
  const out = await authorise({ grants: [aGrant({ states: ['Kwara'] })], spec: baseSpec });
  assert.deepEqual(out.normalised.states, ['Kwara']);
});

test('crops are narrowed the same way', async () => {
  const out = await authorise({
    grants: [aGrant({ crops: ['maize', 'rice'] })],
    spec: { ...baseSpec, crops: ['maize', 'sorghum'] },
  });
  assert.deepEqual(out.normalised.crops, ['maize']);
});

test('the period is clamped to the grant at both ends', async () => {
  const out = await authorise({
    grants: [aGrant({ period_start: '2025-01-01', period_end: '2025-12-31' })],
    spec: { ...baseSpec, periodStart: '2024-01-01', periodEnd: '2026-12-31' },
  });
  assert.equal(out.normalised.periodStart, '2025-01-01');
  assert.equal(out.normalised.periodEnd, '2025-12-31');
});

test('a period entirely outside the grant is refused', async () => {
  await assert.rejects(
    authorise({
      grants: [aGrant({ period_start: '2025-01-01', period_end: '2025-12-31' })],
      spec: { ...baseSpec, periodStart: '2026-01-01', periodEnd: '2026-06-30' },
    }),
    /outside your approved period/i,
  );
});

/* ── granularity: the coarser cap always wins ────────────────────── */

test('a grant cannot widen what the dataset itself allows', async () => {
  // The dataset caps at state. A grant saying 'record' must not override
  // it — otherwise one generous grant defeats the dataset's own policy.
  await assert.rejects(
    authorise({
      grants: [aGrant({ max_granularity: 'record' })],
      spec: { ...baseSpec, aggregation: 'record' },
    }),
    /aggregated to state at the finest/i,
  );
});

test('a grant can narrow below the dataset cap', async () => {
  await assert.rejects(
    authorise({
      datasetRow: { ...productionDataset, max_granularity: 'record' },
      grants: [aGrant({ max_granularity: 'state' })],
      spec: { ...baseSpec, aggregation: 'lga' },
    }),
    /aggregated to state at the finest/i,
  );
});

test('record-level output works only when both allow it', async () => {
  const out = await authorise({
    datasetRow: { ...productionDataset, max_granularity: 'record' },
    grants: [aGrant({ max_granularity: 'record' })],
    spec: { ...baseSpec, aggregation: 'record' },
  });
  assert.equal(out.normalised.aggregation, 'record');
});

test('coarser than the cap is always fine', async () => {
  const out = await authorise({ spec: { ...baseSpec, aggregation: 'national' } });
  assert.equal(out.normalised.aggregation, 'national');
});

test('an unknown aggregation level is refused', async () => {
  await assert.rejects(
    authorise({ spec: { ...baseSpec, aggregation: 'household' } }),
    /unknown aggregation/i,
  );
});

test('a query with no fields is refused', async () => {
  await assert.rejects(authorise({ spec: { ...baseSpec, fields: [] } }), /at least one field/i);
});

/* ── pricing and the double-charge guard ─────────────────────────── */

const rows = (n, from = 0) =>
  Array.from({ length: n }, (_, i) => ({
    farmer_id: `f-${from + i}`,
    crop: 'maize',
    actual_yield_tonnes: 2 + (i % 5),
    created_at: '2026-03-01',
  }));

const priceWith = (productionRows, billed = []) =>
  engine.priceQuery(
    db({
      seasonal_productions: productionRows,
      research_billed_records: billed,
      platform_settings: SETTINGS,
      farmers: productionRows.map((r) => ({ id: r.farmer_id, state: 'Kwara', lga: 'Ilorin' })),
    }),
    {
      researcher: approvedResearcher,
      datasetRow: productionDataset,
      ds: catalogue.DATASETS.seasonal_production,
      spec: { ...baseSpec, aggregation: 'state' },
    },
  );

test('price is the rate times the records nobody has paid for yet', async () => {
  const out = await priceWith(rows(10));
  assert.equal(out.matched, 10);
  assert.equal(out.billable, 10);
  assert.equal(out.rate, 500);
  assert.equal(out.amount, 5000);
});

test('one farmer with several rows is one billable record', async () => {
  // Three seasons of the same farmer is one farmer record, not three.
  const three = [...rows(1), ...rows(1), ...rows(1)];
  const out = await priceWith(three);
  assert.equal(out.matched, 1);
  assert.equal(out.billable, 1);
  assert.equal(out.amount, 500);
});

test('records already on the ledger are matched but not billed again', async () => {
  const ten = rows(10);
  const alreadyPaid = ten.slice(0, 6).map((r) => ({
    researcher_id: 'r-1',
    dataset_id: 'd-1',
    farmer_id: r.farmer_id,
  }));
  const out = await priceWith(ten, alreadyPaid);
  assert.equal(out.matched, 10);
  assert.equal(out.billable, 4);
  assert.equal(out.amount, 2000);
});

test('re-running an identical query costs nothing', async () => {
  const ten = rows(10);
  const allPaid = ten.map((r) => ({
    researcher_id: 'r-1',
    dataset_id: 'd-1',
    farmer_id: r.farmer_id,
  }));
  const out = await priceWith(ten, allPaid);
  assert.equal(out.matched, 10);
  assert.equal(out.billable, 0);
  assert.equal(out.amount, 0);
});

test('another researcher’s payments do not cover this one', async () => {
  const ten = rows(10);
  const someoneElse = ten.map((r) => ({
    researcher_id: 'r-OTHER',
    dataset_id: 'd-1',
    farmer_id: r.farmer_id,
  }));
  const out = await priceWith(ten, someoneElse);
  assert.equal(out.billable, 10);
});

test('a dataset whose rows are not farmers is not charged per farmer record', async () => {
  const out = await engine.priceQuery(
    db({ cooperatives: [{ id: 'c-1', state: 'Kwara' }, { id: 'c-2', state: 'Niger' }], platform_settings: SETTINGS }),
    {
      researcher: approvedResearcher,
      datasetRow: { id: 'd-2', code: 'cooperatives', is_published: true, max_granularity: 'state' },
      ds: catalogue.DATASETS.cooperatives,
      spec: { fields: ['total_members'], states: [], crops: [], aggregation: 'state' },
    },
  );
  assert.equal(out.billable, 0);
  assert.equal(out.amount, 0);
});

/* ── small groups are withheld, and said to be ───────────────────── */

const executeWith = (productionRows, aggregation = 'state', farmers = null) =>
  engine.execute(
    db({
      seasonal_productions: productionRows,
      platform_settings: SETTINGS,
      farmers:
        farmers ||
        productionRows.map((r) => ({ id: r.farmer_id, state: r._state || 'Kwara', lga: 'Ilorin' })),
    }),
    {
      datasetRow: productionDataset,
      ds: catalogue.DATASETS.seasonal_production,
      spec: { ...baseSpec, aggregation },
    },
  );

test('a group below the minimum is suppressed', async () => {
  const out = await executeWith(rows(3));
  assert.equal(out.suppressed, 1);
  assert.equal(out.rows[0].suppressed, true);
  assert.equal(out.rows[0].actual_yield_tonnes__mean, undefined, 'no figures may escape');
});

test('a suppressed cell is shown rather than removed', async () => {
  // A missing row reads as "no data here", which is a different claim.
  const out = await executeWith(rows(3));
  assert.equal(out.rows.length, 1);
  assert.equal(out.rows[0].farmers, 3);
});

test('a group at the minimum is released', async () => {
  const out = await executeWith(rows(5));
  assert.equal(out.suppressed, 0);
  assert.equal(out.rows[0].suppressed, false);
  assert.ok(typeof out.rows[0].actual_yield_tonnes__mean === 'number');
});

test('suppression is per group, not per query', async () => {
  const big = rows(8).map((r) => ({ ...r, _state: 'Kwara' }));
  const small = rows(2, 100).map((r) => ({ ...r, _state: 'Niger' }));
  const all = [...big, ...small];
  const out = await engine.execute(
    db({
      seasonal_productions: all,
      platform_settings: SETTINGS,
      farmers: all.map((r) => ({ id: r.farmer_id, state: r._state, lga: 'X' })),
    }),
    {
      datasetRow: productionDataset,
      ds: catalogue.DATASETS.seasonal_production,
      spec: { ...baseSpec, aggregation: 'state' },
    },
  );
  const kwara = out.rows.find((r) => r.group === 'Kwara');
  const niger = out.rows.find((r) => r.group === 'Niger');
  assert.equal(kwara.suppressed, false);
  assert.equal(niger.suppressed, true);
  assert.equal(out.suppressed, 1);
});

test('row-level output carries no farmer identifier', async () => {
  // Even at record level. A stable per-farmer key would let two datasets
  // be joined back into one identified file.
  const out = await executeWith(rows(5), 'record');
  assert.equal(out.aggregation, 'record');
  for (const row of out.rows) {
    assert.equal(row.farmer_id, undefined);
    assert.equal(row.id, undefined);
    assert.ok('crop' in row);
  }
});

test('summary statistics are computed over the values that exist', async () => {
  const withGaps = [
    { farmer_id: 'f-1', crop: 'maize', actual_yield_tonnes: 2 },
    { farmer_id: 'f-2', crop: 'maize', actual_yield_tonnes: 4 },
    { farmer_id: 'f-3', crop: 'maize', actual_yield_tonnes: null },
    { farmer_id: 'f-4', crop: 'maize', actual_yield_tonnes: 6 },
    { farmer_id: 'f-5', crop: 'maize', actual_yield_tonnes: 8 },
  ];
  const out = await executeWith(withGaps);
  const cell = out.rows[0];
  // Four values, not five: a null yield is a missing measurement, and
  // averaging it as zero would understate every mean on the platform.
  assert.equal(cell.actual_yield_tonnes__n, 4);
  assert.equal(cell.actual_yield_tonnes__mean, 5);
  assert.equal(cell.actual_yield_tonnes__min, 2);
  assert.equal(cell.actual_yield_tonnes__max, 8);
  assert.equal(cell.farmers, 5);
});

test('categorical fields come back as counts, not as values', async () => {
  const mixed = rows(6).map((r, i) => ({ ...r, crop: i < 4 ? 'maize' : 'rice' }));
  const out = await executeWith(mixed);
  assert.deepEqual(out.rows[0].crop__counts, { maize: 4, rice: 2 });
});

/* ── provenance travels with the answer ──────────────────────────── */

test('every result carries its source, coverage and limitations', () => {
  const p = engine.provenance(productionDataset, catalogue.DATASETS.seasonal_production, {
    states: ['Kwara'],
    crops: [],
    periodStart: '2025-01-01',
    periodEnd: null,
  });
  assert.equal(p.source, 'seasonal_productions');
  assert.deepEqual(p.coverage.states, ['Kwara']);
  assert.ok(/self-reported|verified/i.test(p.verificationNote));
  assert.ok(p.limitations);
  assert.ok(p.retrievedAt);
});

test('the production dataset says plainly that yields may be self-reported', () => {
  // The brief forbids presenting estimated or self-reported figures as
  // independently verified. The note is the only thing carrying that.
  const note = catalogue.DATASETS.seasonal_production.verificationNote;
  assert.match(note, /self-report|own figures/i);
});

/* ── granularity ordering ────────────────────────────────────────── */

test('granularity runs coarse to fine and compares that way', () => {
  assert.deepEqual(catalogue.GRANULARITY, ['national', 'state', 'lga', 'cooperative', 'record']);
  assert.ok(catalogue.withinGranularity('national', 'record'));
  assert.ok(catalogue.withinGranularity('state', 'state'));
  assert.ok(!catalogue.withinGranularity('record', 'state'));
});

test('a refusal is a QueryRefused, so routes answer 403 and not 500', async () => {
  await assert.rejects(authorise({ grants: [] }), (err) => {
    assert.ok(err instanceof QueryRefused);
    assert.equal(err.status, 403);
    return true;
  });
});
