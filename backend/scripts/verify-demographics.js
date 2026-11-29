#!/usr/bin/env node
'use strict';

/**
 * The youth / adult x male / female split on the admin dashboard.
 *
 * Run: node --test scripts/verify-demographics.js
 *
 * WHY A DASHBOARD CARD NEEDS TESTS AT ALL
 *
 * Because it is the kind of thing that is wrong quietly. A failing endpoint
 * is reported within the hour; a count that is 6% low because farmers with
 * no recorded gender were dropped on the floor looks exactly like a correct
 * count, and it gets quoted in a report to a funder.
 *
 * The money totals on this same page were wrong that way once — they summed
 * the first 1000 rows and then stopped moving, and nothing said so.
 *
 * So these tests pin the three things that would be silently wrong:
 *
 *   1. The buckets are exhaustive. Every farmer lands in exactly one, so
 *      the parts always sum to the whole and the four headline figures can
 *      be reconciled against the farmer count at the top of the page.
 *
 *   2. The boundaries are where the band says they are, from both sides —
 *      35 is a youth and 36 is an adult.
 *
 *   3. The SQL and the JavaScript agree about the band. Two copies of 35
 *      is a drift waiting to happen, exactly like the credit tiers.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  farmerDemographics,
  YOUTH_MIN_AGE,
  YOUTH_MAX_AGE,
} = require('../src/controllers/dashboard.controller');

const MIGRATION = path.join(__dirname, '..', 'migrations', '020_farmer_demographics.sql');

/** A Supabase stand-in whose `rpc` returns the rows the function would. */
const rpc = (rows) => ({
  rpc: async () => ({ data: rows, error: null }),
});

/** A Supabase stand-in whose `rpc` fails, as it does before migration 020. */
const rpcFails = () => ({
  rpc: async () => ({ data: null, error: { message: 'function does not exist' } }),
});

/* ─────────────────────────────────────────────── the shape of the answer */

test('counts land in the bucket they belong to', async () => {
  const out = await farmerDemographics(
    rpc([
      { age_band: 'youth', gender: 'female', farmer_count: 402 },
      { age_band: 'youth', gender: 'male', farmer_count: 318 },
      { age_band: 'adult', gender: 'female', farmer_count: 271 },
      { age_band: 'adult', gender: 'male', farmer_count: 244 },
    ]),
  );

  assert.equal(out.youth.female, 402);
  assert.equal(out.youth.male, 318);
  assert.equal(out.adult.female, 271);
  assert.equal(out.adult.male, 244);
  assert.equal(out.total, 402 + 318 + 271 + 244);
});

test('the parts always add up to the whole', async () => {
  // The property the card's footnote promises. A farmer with no date of
  // birth, one recorded as under 18 and one with no gender are all real
  // rows; if any of them were dropped, the figures on the card would not
  // reconcile against the farmer count at the top of the same page.
  const rows = [
    { age_band: 'youth', gender: 'female', farmer_count: 10 },
    { age_band: 'youth', gender: 'male', farmer_count: 9 },
    { age_band: 'youth', gender: 'unknown', farmer_count: 2 },
    { age_band: 'adult', gender: 'female', farmer_count: 8 },
    { age_band: 'adult', gender: 'male', farmer_count: 7 },
    { age_band: 'adult', gender: 'unknown', farmer_count: 1 },
    { age_band: 'minor', gender: 'male', farmer_count: 3 },
    { age_band: 'unknown', gender: 'unknown', farmer_count: 5 },
    { age_band: 'unknown', gender: 'female', farmer_count: 4 },
  ];
  const out = await farmerDemographics(rpc(rows));

  const everyRow = rows.reduce((s, r) => s + r.farmer_count, 0);
  assert.equal(out.total, everyRow);

  const everyBucket =
    out.youth.total + out.adult.total + out.minor.total + out.unknown.total;
  assert.equal(everyBucket, everyRow);

  // And within a bucket, the three genders are the bucket.
  for (const band of ['youth', 'adult', 'minor', 'unknown']) {
    assert.equal(
      out[band].male + out[band].female + out[band].unknown,
      out[band].total,
      `${band} does not add up`,
    );
  }
});

test('what is missing is reported, not hidden', async () => {
  const out = await farmerDemographics(
    rpc([
      { age_band: 'youth', gender: 'female', farmer_count: 10 },
      { age_band: 'youth', gender: 'unknown', farmer_count: 2 },
      { age_band: 'adult', gender: 'unknown', farmer_count: 1 },
      { age_band: 'unknown', gender: 'male', farmer_count: 4 },
      { age_band: 'unknown', gender: 'unknown', farmer_count: 5 },
    ]),
  );

  // Everyone whose age could not be read, whatever their gender.
  assert.equal(out.missingData.age, 9);
  // Everyone whose gender was not recorded, whatever their age. A farmer
  // missing BOTH is in both figures — they are two separate questions, and
  // the card does not present them as a sum.
  assert.equal(out.missingData.gender, 2 + 1 + 5);
});

test('an unexpected band or gender cannot corrupt the totals', async () => {
  // Defence against a future migration adding a label the API has not been
  // taught. The old tier chart did `counts[row.tier] += 1` on an unknown
  // value, evaluated `undefined + 1`, and wrote NaN into the page.
  const out = await farmerDemographics(
    rpc([
      { age_band: 'youth', gender: 'female', farmer_count: 10 },
      { age_band: 'elder', gender: 'female', farmer_count: 99 },
      { age_band: 'youth', gender: 'non_binary', farmer_count: 3 },
    ]),
  );

  assert.equal(Number.isFinite(out.total), true);
  assert.equal(out.youth.female, 10);
  // An unrecognised gender is counted as unrecorded rather than dropped,
  // so the bucket still adds up.
  assert.equal(out.youth.unknown, 3);
  assert.equal(out.youth.total, 13);
  // An unrecognised BAND is skipped: there is no bucket to put it in, and
  // inventing one would put a label on the dashboard nobody designed.
  assert.equal(out.total, 13);
});

test('a non-numeric count does not become NaN', async () => {
  // PostgREST returns BIGINT as a string in some configurations.
  const out = await farmerDemographics(
    rpc([
      { age_band: 'youth', gender: 'female', farmer_count: '402' },
      { age_band: 'adult', gender: 'male', farmer_count: null },
    ]),
  );
  assert.equal(out.youth.female, 402);
  assert.equal(out.adult.male, 0);
  assert.equal(out.total, 402);
});

test('no farmers is zero, not an error and not a blank', async () => {
  const out = await farmerDemographics(rpc([]));
  assert.equal(out.total, 0);
  assert.equal(out.youth.total, 0);
  assert.equal(out.missingData.age, 0);
});

test('a missing migration hides the card, it does not break the page', async () => {
  // The card ships ahead of migration 020 by design. A dashboard that 500s
  // because one card's function is not there yet is a worse outcome than a
  // dashboard with one card missing.
  const out = await farmerDemographics(rpcFails());
  assert.equal(out, null);
});

/* ───────────────────────────────── the band, in one place and only one */

test('the API reports the band it actually counted', async () => {
  // The card labels itself from this rather than printing "18-35", so the
  // label cannot drift from the query behind it.
  const out = await farmerDemographics(rpc([]));
  assert.deepEqual(out.band, { youthMinAge: YOUTH_MIN_AGE, youthMaxAge: YOUTH_MAX_AGE });
  assert.equal(YOUTH_MIN_AGE, 18);
  assert.equal(YOUTH_MAX_AGE, 35);
});

test('the migration bands farmers on the same numbers as the API', () => {
  const sql = fs.readFileSync(MIGRATION, 'utf8')
    // The header explains the choice in prose and names other bands —
    // 15-29 from the National Youth Policy. A test that read its own
    // documentation would pass while the code disagreed.
    .replace(/^--[^\n]*$/gm, '');

  const minor = sql.match(/AGE\(CURRENT_DATE, f\.date_of_birth\)\)\s*<\s*(\d+)/);
  const youth = sql.match(/AGE\(CURRENT_DATE, f\.date_of_birth\)\)\s*<=\s*(\d+)/);

  assert.ok(minor, 'could not find the minor cutoff in the migration');
  assert.ok(youth, 'could not find the youth cutoff in the migration');

  assert.equal(
    Number(minor[1]),
    YOUTH_MIN_AGE,
    'the migration and the API disagree about where childhood ends',
  );
  assert.equal(
    Number(youth[1]),
    YOUTH_MAX_AGE,
    'the migration and the API disagree about where youth ends',
  );
});

test('the migration reads the boundaries inclusively', () => {
  const sql = fs.readFileSync(MIGRATION, 'utf8').replace(/^--[^\n]*$/gm, '');
  // `<= 35` and not `< 35`: somebody aged exactly 35 is a youth. An off-by-
  // one here moves a whole birth year between the two headline figures.
  assert.match(sql, /<=\s*35\s*\n?\s*THEN 'youth'/);
  assert.match(sql, /<\s*18\s*\n?\s*THEN 'minor'/);
});

test('the migration casts the gender enum before comparing it', () => {
  // The bug this caught on deploy: `farmers.gender` is the enum
  // `gender_type`, so `COALESCE(f.gender, '')` asks Postgres to read '' as
  // a gender_type and the whole migration aborts. It has to be cast.
  const sql = fs.readFileSync(MIGRATION, 'utf8').replace(/^--[^\n]*$/gm, '');
  assert.match(sql, /COALESCE\(f\.gender::TEXT/);
  assert.doesNotMatch(sql, /COALESCE\(f\.gender\s*,/);
});

test('the migration counts every farmer exactly once', () => {
  const sql = fs.readFileSync(MIGRATION, 'utf8').replace(/^--[^\n]*$/gm, '');
  // No WHERE clause on the scan. A filter here — "where date_of_birth is
  // not null", say — is precisely how the figures would stop reconciling
  // with the farmer count on the same screen.
  const body = sql.slice(sql.indexOf('FROM public.farmers'));
  assert.doesNotMatch(body, /\bWHERE\b/i, 'the demographics query filters rows out');
  assert.match(body, /GROUP BY/);
  // Every CASE ends in ELSE, so there is no NULL band for a row to vanish into.
  assert.equal((sql.match(/ELSE 'adult'/g) || []).length, 1);
  assert.equal((sql.match(/ELSE 'unknown'/g) || []).length, 1);
});
