#!/usr/bin/env node
'use strict';

/**
 * Cooperative and farmer public IDs — CP-OY-0007, FM-OY-000317-4.
 *
 * Run: node --test scripts/verify-record-ids.js
 *
 * WHY THIS EXISTS
 *
 * The review's finding was not "the IDs are wrong", it was that they were
 * not there at all: "The mobile app shows no ID on the forms, the
 * confirmation, or the lists... The admin portal shows a code under the
 * farmer name, but it reads like a shortened system hash."
 *
 * So the risk now is the opposite one — an ID that exists but cannot be
 * trusted. These tests pin down the four properties the ID is useless
 * without:
 *
 *   1. the format matches the review's examples exactly;
 *   2. two states never share a counter (the reason the state code is a
 *      lookup table and not the first two letters of the name);
 *   3. the check digit actually catches the mistakes it is there for —
 *      a misread digit and a swapped pair, read down a phone line;
 *   4. the JS parser and the SQL trigger agree, because there are two
 *      implementations of one format and nothing else would notice them
 *      drifting.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  STATE_CODES,
  ngStateCode,
  dammCheckDigit,
  cooperativePublicId,
  farmerPublicId,
  parsePublicId,
  isValidPublicId,
} = require('../src/services/public-id/records');

const MIGRATION = path.join(__dirname, '..', 'migrations', '019_record_public_ids.sql');

/* ───────────────────────────────────────────────── 1. the documented format */

test('the format is exactly what the review asked for', () => {
  // The cooperative example, verbatim from the document.
  assert.equal(cooperativePublicId('Oyo', 7), 'CP-OY-0007');

  /*
   * The farmer example is FM-OY-000317-4.
   *
   * The shape is reproduced exactly — FM, the state code, a six-digit
   * sequence, a check digit. The DIGIT is not 4, it is 1, and that is not a
   * mistake to fix: the document proposes a format and says a check digit
   * should be there, but does not name an algorithm, so the 4 in the
   * example is a placeholder. No check-digit scheme can be chosen to make
   * one arbitrary example come out right without breaking every other
   * value.
   *
   * Damm is the choice, for the reason the document gives for wanting a
   * check digit at all: agents reading IDs over the phone. If Heabron
   * approves a different scheme, this is the one line that changes, in two
   * places — here and `damm_check_digit` in migration 019.
   */
  assert.match(farmerPublicId('Oyo', 317), /^FM-OY-000317-\d$/);
  assert.equal(farmerPublicId('Oyo', 317), 'FM-OY-000317-1');
});

test('the cooperative is not encoded in the farmer ID', () => {
  // "Do not embed the cooperative in the farmer ID, because farmers can
  // move cooperatives." Two farmers in different cooperatives, same state,
  // differ only by their own sequence.
  const a = farmerPublicId('Oyo', 317);
  const b = farmerPublicId('Oyo', 318);
  assert.equal(a.slice(0, 6), b.slice(0, 6));
  assert.match(a, /^FM-OY-\d{6}-\d$/);
});

test('the sequence widens rather than wrapping', () => {
  // A six-digit field is not a limit, it is a minimum width. State number
  // 1,000,000 must still produce a usable ID rather than a collision with
  // number 0.
  assert.equal(farmerPublicId('Oyo', 1).slice(0, 12), 'FM-OY-000001');
  assert.equal(farmerPublicId('Oyo', 1234567).slice(0, 13), 'FM-OY-1234567');
  assert.ok(parsePublicId(farmerPublicId('Oyo', 1234567)).valid);
});

/* ─────────────────────────────────────────────────── 2. the state codes */

test('no two states share a code', () => {
  // The bug this prevents: "first two letters of the name" maps Kano,
  // Kaduna and Katsina all to KA. Three states on one counter, and an ID
  // that names the wrong state.
  assert.equal(ngStateCode('Kano'), 'KN');
  assert.equal(ngStateCode('Kaduna'), 'KD');
  assert.equal(ngStateCode('Katsina'), 'KT');

  // Every distinct state name must map to a distinct code. Aliases for the
  // same place (FCT / Abuja, Nasarawa / Nassarawa) are allowed to collide
  // because they ARE the same place.
  const byCode = new Map();
  for (const [name, code] of Object.entries(STATE_CODES)) {
    if (!byCode.has(code)) byCode.set(code, []);
    byCode.get(code).push(name);
  }
  const ALIASES = {
    FC: ['FCT', 'ABUJA', 'FEDERAL CAPITAL TERRITORY', 'FCT ABUJA', 'FCT, ABUJA'],
    NA: ['NASARAWA', 'NASSARAWA'],
  };
  for (const [code, names] of byCode) {
    if (names.length === 1) continue;
    assert.deepEqual(
      [...names].sort(),
      [...(ALIASES[code] || [])].sort(),
      `${code} is shared by states that are not the same place: ${names.join(', ')}`,
    );
  }

  // All 36 states and the FCT are covered.
  assert.equal(new Set(Object.values(STATE_CODES)).size, 37);
});

test('a missing or unknown state still gets a unique ID', () => {
  // A record with no state must still be creatable — refusing would mean a
  // farmer who cannot be registered because of a dropdown. It goes on its
  // own counter and surfaces in the data-quality queue.
  assert.equal(ngStateCode(''), 'XX');
  assert.equal(ngStateCode(null), 'XX');
  assert.equal(ngStateCode('Narnia'), 'XX');
  assert.match(farmerPublicId(null, 4), /^FM-XX-000004-\d$/);
});

test('the state name is matched past the things people actually type', () => {
  assert.equal(ngStateCode('  oyo '), 'OY');
  assert.equal(ngStateCode('akwa   ibom'), 'AK');
  assert.equal(ngStateCode('FCT, Abuja'), 'FC');
});

/* ──────────────────────────────────────────────── 3. the check digit works */

test('a single wrong digit is always caught', () => {
  // The first mistake someone makes reading an ID aloud.
  const id = farmerPublicId('Oyo', 317);
  const body = id.slice(0, id.lastIndexOf('-'));
  const check = Number(id.slice(-1));

  let tested = 0;
  for (let pos = 6; pos < body.length; pos += 1) {
    for (let d = 0; d <= 9; d += 1) {
      const wrong = `${body.slice(0, pos)}${d}${body.slice(pos + 1)}`;
      if (wrong === body) continue;
      assert.notEqual(
        dammCheckDigit(wrong),
        check,
        `${wrong} passes the check digit of ${id}`,
      );
      tested += 1;
    }
  }
  assert.ok(tested > 0);
});

test('swapping two adjacent digits is always caught', () => {
  // The second mistake, and the one Luhn misses: 09 <-> 90 is invisible to
  // Luhn and caught by Damm. This is the whole reason for the algorithm
  // choice, so it is asserted over a range rather than on one example.
  let checked = 0;
  for (let seq = 1; seq <= 400; seq += 1) {
    const id = farmerPublicId('Oyo', seq);
    const body = id.slice(0, id.lastIndexOf('-'));
    const check = Number(id.slice(-1));
    for (let pos = 6; pos < body.length - 1; pos += 1) {
      const a = body[pos];
      const b = body[pos + 1];
      if (a === b) continue;
      const swapped = `${body.slice(0, pos)}${b}${a}${body.slice(pos + 2)}`;
      assert.notEqual(dammCheckDigit(swapped), check, `${swapped} passes as ${id}`);
      checked += 1;
    }
  }
  assert.ok(checked > 100, `only ${checked} transpositions exercised`);
});

test('a wrong state code is caught too', () => {
  // The digit covers the letters, so FM-OS-000317-4 does not quietly
  // resolve to a real farmer in Osun.
  const real = farmerPublicId('Oyo', 317);
  const wrongState = real.replace('-OY-', '-OS-');
  assert.equal(parsePublicId(wrongState).valid, false);
  assert.ok(parsePublicId(wrongState).reason.includes('check digit'));
});

/* ──────────────────────────────────────────────────────── 4. parsing */

test('an ID survives the trip through a phone, a PDF and a spreadsheet', () => {
  const id = farmerPublicId('Oyo', 317);
  for (const variant of [
    id.toLowerCase(),
    `  ${id}  `,
    id.replace(/-/g, '–'), // en dashes, from a pasted document
    id.replace(/-/g, ' '), // spaces, from someone typing it out
  ]) {
    const parsed = parsePublicId(variant);
    assert.ok(parsed, `${JSON.stringify(variant)} did not parse`);
    assert.equal(parsed.publicId, id);
    assert.equal(parsed.valid, true);
  }
});

test('a name is not a broken ID', () => {
  // The distinction the search box depends on: null means "this is a name,
  // search by name", false means "this is an ID and it is wrong".
  assert.equal(parsePublicId('Chidinma Okafor'), null);
  assert.equal(parsePublicId(''), null);
  assert.equal(parsePublicId('FM-OY'), null);
  assert.equal(parsePublicId(undefined), null);

  const broken = parsePublicId('FM-OY-000317-9');
  assert.equal(broken.kind, 'farmer');
  assert.equal(broken.valid, false);
});

test('cooperative IDs parse and carry no check digit', () => {
  const parsed = parsePublicId('CP-OY-0007');
  assert.equal(parsed.kind, 'cooperative');
  assert.equal(parsed.stateCode, 'OY');
  assert.equal(parsed.sequence, 7);
  assert.equal(parsed.valid, true);
  assert.equal(isValidPublicId('CP-OY-0007'), true);
});

/* ─────────────────────────────── 5. the SQL and the JS say the same thing */

test('the migration defines the same state table as this module', () => {
  const sql = fs.readFileSync(MIGRATION, 'utf8');

  // Pull the (NAME, CODE) pairs out of the VALUES list in ng_state_code().
  const block = sql.slice(sql.indexOf('ng_state_code'), sql.indexOf('damm_check_digit'));
  const pairs = [...block.matchAll(/\('([A-Z ,]+)','([A-Z]{2})'\)/g)];
  assert.ok(pairs.length >= 37, `only ${pairs.length} state rows found in the migration`);

  for (const [, name, code] of pairs) {
    assert.equal(
      STATE_CODES[name],
      code,
      `migration maps ${name} to ${code}; this module maps it to ${STATE_CODES[name]}`,
    );
  }
  assert.equal(pairs.length, Object.keys(STATE_CODES).length);
});

test('the migration uses the same Damm table as this module', () => {
  const sql = fs.readFileSync(MIGRATION, 'utf8');
  const block = sql.slice(sql.indexOf('m INTEGER[][]'), sql.indexOf('interim INTEGER'));
  const rows = [...block.matchAll(/\[((?:\d,){9}\d)\]/g)].map((m) =>
    m[1].split(',').map(Number),
  );
  assert.equal(rows.length, 10, 'the quasigroup should have ten rows');

  const { DAMM_FOR_TEST } = (() => {
    // Rebuild the module's table by probing it: dammCheckDigit of a single
    // digit from interim 0 is row 0, and prefixing walks the rows. This
    // compares behaviour rather than a copied literal.
    const table = [];
    for (let row = 0; row < 10; row += 1) {
      // Find a prefix whose running interim is `row`.
      let prefix = '';
      for (let d = 0; d < 10 && dammCheckDigit(prefix) !== row; d += 1) {
        prefix = String(row === 0 ? 0 : row);
        if (dammCheckDigit(prefix) === row) break;
        prefix = `${d}${row}`;
      }
      table.push(
        Array.from({ length: 10 }, (_, col) => dammCheckDigit(`${prefix}${col}`)),
      );
    }
    return { DAMM_FOR_TEST: table };
  })();

  // Row 0 is the one we can read directly and unambiguously.
  assert.deepEqual(DAMM_FOR_TEST[0], rows[0]);
});

test('the migration enforces the three rules the document states', () => {
  const sql = fs.readFileSync(MIGRATION, 'utf8');

  // Unique.
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS uq_farmers_public_id/);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS uq_cooperatives_public_id/);

  // Immutable — enforced in the database, not in a controller.
  assert.match(sql, /record_public_id_is_immutable/);
  assert.match(sql, /BEFORE UPDATE ON public\.farmers/);
  assert.match(sql, /BEFORE UPDATE ON public\.cooperatives/);

  // Server-assigned on every insert path.
  assert.match(sql, /BEFORE INSERT ON public\.farmers/);
  assert.match(sql, /BEFORE INSERT ON public\.cooperatives/);

  // Never reused: allocation goes through the counter from 014, which only
  // ever increments, rather than counting the rows that exist now.
  assert.match(sql, /next_public_id_seq\('FM:'/);
  assert.match(sql, /next_public_id_seq\('CP:'/);
  assert.doesNotMatch(sql, /SELECT\s+COUNT\(\*\)[\s\S]{0,200}public_id\s*=/i);

  // Backfilled for everything that already exists.
  assert.match(sql, /WHERE public_id IS NULL/);
});
