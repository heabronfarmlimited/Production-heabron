#!/usr/bin/env node
'use strict';

/**
 * Every column the catalogue names is a column that exists.
 *
 * Run: node --test scripts/verify-research-catalogue.js
 *
 * The brief is explicit: map the catalogue to real available data and
 * flag what is missing rather than describing coverage the platform does
 * not have. A dataset that lists `yield_per_hectare` because it sounded
 * plausible sells a researcher a field that returns nothing — and they
 * would not find out until after paying.
 *
 * `check:schema` already walks the migrations for every statically
 * readable column reference in `src/`. This does the same for the
 * catalogue's declared fields and join keys, which are data rather than
 * code and so invisible to it.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const { DATASETS, selectableFields } = require(path.join(ROOT, 'src/services/research/catalogue.js'));

/** Every column name that appears in any CREATE TABLE or ALTER TABLE ADD. */
function columnsByTable() {
  const dir = path.join(ROOT, 'migrations');
  const sql = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
    .join('\n');

  const tables = new Map();
  const add = (table, column) => {
    if (!tables.has(table)) tables.set(table, new Set());
    tables.get(table).add(column);
  };

  const createRe = /CREATE TABLE (?:IF NOT EXISTS )?(?:public\.)?(\w+)\s*\(([\s\S]*?)\n\);/g;
  let m;
  while ((m = createRe.exec(sql))) {
    const [, table, body] = m;
    for (const line of body.split('\n')) {
      const col = /^\s{2,}(\w+)\s+[A-Za-z]/.exec(line);
      if (!col) continue;
      const name = col[1].toUpperCase();
      if (['CONSTRAINT', 'CHECK', 'UNIQUE', 'PRIMARY', 'FOREIGN'].includes(name)) continue;
      add(table, col[1]);
    }
  }

  const alterRe = /ALTER TABLE (?:ONLY )?(?:public\.)?(\w+)([\s\S]*?);/g;
  while ((m = alterRe.exec(sql))) {
    const [, table, body] = m;
    const colRe = /ADD COLUMN (?:IF NOT EXISTS )?(\w+)/g;
    let c;
    while ((c = colRe.exec(body))) add(table, c[1]);
  }

  return tables;
}

const TABLES = columnsByTable();

test('the migration scan found the tables it needs to check against', () => {
  // Without this the sweep below passes by comparing against nothing.
  assert.ok(TABLES.size > 20, `only found ${TABLES.size} tables`);
  assert.ok(TABLES.get('farmers')?.has('state'));
  assert.ok(TABLES.get('seasonal_productions')?.has('actual_yield_tonnes'));
});

test('every dataset points at a table that exists', () => {
  for (const [code, ds] of Object.entries(DATASETS)) {
    assert.ok(TABLES.has(ds.table), `${code} reads "${ds.table}", which no migration creates`);
    for (const t of ds.sourceTables) {
      assert.ok(TABLES.has(t), `${code} claims source table "${t}", which does not exist`);
    }
  }
});

test('every declared field is a real column', () => {
  const missing = [];
  for (const [code, ds] of Object.entries(DATASETS)) {
    const columns = TABLES.get(ds.table) || new Set();
    for (const f of ds.fields) {
      if (!columns.has(f.name)) missing.push(`${code}.${f.name} (not on ${ds.table})`);
    }
  }
  assert.deepEqual(missing, [], 'the catalogue describes columns that do not exist');
});

test('every join key is a real column', () => {
  const missing = [];
  for (const [code, ds] of Object.entries(DATASETS)) {
    const columns = TABLES.get(ds.table) || new Set();
    for (const key of ['farmerKey', 'stateColumn', 'lgaColumn', 'cooperativeColumn', 'dateColumn', 'cropColumn', 'seasonColumn']) {
      const col = ds[key];
      if (col && !columns.has(col)) missing.push(`${code}.${key} = "${col}" (not on ${ds.table})`);
    }
  }
  assert.deepEqual(missing, []);
});

test('a dataset billed per farmer record can actually identify the farmer', () => {
  // Otherwise the ledger cannot record what was sold and the double-charge
  // guard has nothing to key on.
  for (const [code, ds] of Object.entries(DATASETS)) {
    if (!ds.farmerKey) continue;
    const columns = TABLES.get(ds.table) || new Set();
    assert.ok(columns.has(ds.farmerKey), `${code} bills per farmer but has no ${ds.farmerKey}`);
  }
});

test('a dataset with no state column of its own can reach one through the farmer', () => {
  // `fetchRows` resolves geography through `farmers` in that case, which
  // only works if there is a farmer to resolve through.
  for (const [code, ds] of Object.entries(DATASETS)) {
    if (ds.stateColumn) continue;
    assert.ok(ds.farmerKey, `${code} has neither a state column nor a farmer to find one by`);
  }
});

test('every dataset says how verified its figures are', () => {
  // The brief forbids presenting estimated or self-reported data as
  // independently verified. A dataset with nothing to say here would be
  // published with no such warning at all.
  for (const [code, ds] of Object.entries(DATASETS)) {
    assert.ok(ds.verificationNote && ds.verificationNote.length > 30, `${code} has no verification note`);
    assert.ok(ds.limitations && ds.limitations.length > 20, `${code} states no limitations`);
  }
});

test('every dataset offers at least one field a researcher may have', () => {
  for (const code of Object.keys(DATASETS)) {
    assert.ok(selectableFields(code).length > 0, `${code} releases nothing and should not be listed`);
  }
});

test('field names are unique within a dataset', () => {
  for (const [code, ds] of Object.entries(DATASETS)) {
    const names = ds.fields.map((f) => f.name);
    assert.equal(new Set(names).size, names.length, `${code} declares a field twice`);
  }
});
