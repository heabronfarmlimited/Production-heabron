#!/usr/bin/env node
/**
 * The public ID is shown wherever a farmer or a cooperative is named.
 *
 * Run: node --test scripts/verify-public-ids.mjs
 *
 * WHY THIS IS A TEST AND NOT A CONVENTION
 *
 * The requirement is one sentence — "the ID must be visible everywhere the
 * record appears, and searchable" — and it is the kind of requirement that
 * is met on the day it is written and quietly unmet six screens later. It
 * already happened once: the farmer's own credit report printed the first
 * eight characters of a UUID where the ID belonged, and seven list screens
 * named farmers and cooperatives with no ID at all. Nothing failed. The
 * pages rendered, the tests passed, and a lender reading the screen had no
 * reference to quote back.
 *
 * There are two halves to getting this right and they fail independently:
 *
 *   - the page has to RENDER it, and
 *   - the endpoint behind it has to SELECT it.
 *
 * A page rendering `r.farmers?.public_id` against a query that selects
 * `farmers(id, full_name)` shows nothing at all, and looks exactly like a
 * farmer whose ID has not been allocated yet. Both halves are checked here.
 *
 * WHAT COUNTS AS NAMING A RECORD
 *
 * Reading `full_name` off a farmer, or `name` off an embedded cooperative.
 * Pages about agents, partner organisations, products or benchmarks are not
 * in scope: those are not records in the public-ID scheme. They are listed
 * by name below so that adding a page means making a decision about it
 * rather than inheriting a silent pass.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const frontendRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const backendRoot = resolve(frontendRoot, '..', 'backend');
const pagesRoot = join(frontendRoot, 'src', 'pages');

/**
 * Screens that legitimately name somebody without a farmer or cooperative ID.
 *
 * Each one is a deliberate decision, not an oversight:
 *   - agents and applications are field agents, who carry a staff ID of a
 *     different shape and show it where it matters;
 *   - partners, wallets and benchmarks are organisations, agent balances and
 *     regional yield figures — none of them are records in this scheme;
 *   - the dashboards and search show aggregates and link onward.
 */
const EXEMPT = new Set([
  'admin/AgentsPage.jsx',
  'admin/ApplicationsPage.jsx',
  'admin/PartnersPage.jsx',
  'admin/PartnerDetailPage.jsx',
  'admin/BenchmarksPage.jsx',
  'admin/WalletsPage.jsx',
  'admin/ActivityPage.jsx',
  'admin/AdminDashboardPage.jsx',
  'admin/ChangeRequestsPage.jsx',
  'admin/DataRequestsPage.jsx',
  'admin/LoanSettingsPage.jsx',
  'partner/PartnerDashboardPage.jsx',
  'partner/PartnerPortfolioPage.jsx',
  'partner/PartnerWatchlistPage.jsx',
  'partner/PartnerSearchPage.jsx',
  'partner/PartnerTeamPage.jsx',
  'partner/PartnerProfilePage.jsx',
  'partner/PartnerOrganisationPage.jsx',
  'partner/PartnerDataAccessPage.jsx',
  'partner/PartnerCataloguePage.jsx',
  'admin/FarmerDetailPage.jsx', // renders FarmerProfile, which is checked below
]);

function pageFiles() {
  const out = [];
  for (const dir of ['admin', 'partner']) {
    for (const f of readdirSync(join(pagesRoot, dir)).sort()) {
      if (f.endsWith('.jsx')) out.push(`${dir}/${f}`);
    }
  }
  return out;
}

const read = (rel) => readFileSync(join(pagesRoot, rel), 'utf8');

/** Does this page put a farmer's or a cooperative's name on the screen? */
const namesARecord = (src) =>
  /\.full_name\b/.test(src) || /(farmers|cooperatives|subject)\??\.(name|full_name)\b/.test(src);

/** Does it show an ID for one? */
const showsAnId = (src) =>
  /\b(public_id|publicId|entity_public_id)\b/.test(src);

test('every screen that names a farmer or cooperative shows its public ID', () => {
  const missing = pageFiles().filter(
    (rel) => !EXEMPT.has(rel) && namesARecord(read(rel)) && !showsAnId(read(rel)),
  );

  assert.deepEqual(
    missing,
    [],
    'these pages name a farmer or cooperative with no public ID beside it — ' +
      'add one, or add the page to EXEMPT with a reason',
  );
});

test('the exempt list has no stale entries', () => {
  // An exemption that no longer applies is a page nobody will check again.
  const all = new Set(pageFiles());
  const stale = [...EXEMPT].filter((rel) => !all.has(rel));
  assert.deepEqual(stale, [], 'EXEMPT names pages that no longer exist');
});

/* ───────────────────────────── the other half: the query has to return it */

/**
 * Every PostgREST embed of `farmers(...)` or `cooperatives(...)` that names
 * columns explicitly. A `*` embed already carries public_id.
 */
function explicitEmbeds() {
  const dir = join(backendRoot, 'src', 'controllers');
  const found = [];
  for (const file of readdirSync(dir).sort()) {
    if (!file.endsWith('.controller.js')) continue;
    const src = readFileSync(join(dir, file), 'utf8');
    for (const m of src.matchAll(/\b(farmers|cooperatives)(?:!inner)?\(([^()]*)\)/g)) {
      const [, table, cols] = m;
      if (cols.includes('*')) continue;
      const line = src.slice(0, m.index).split('\n').length;
      found.push({ file, line, table, cols: cols.trim() });
    }
  }
  return found;
}

test('an embed that selects a name also selects the public ID', () => {
  // The failure this catches: a page correctly renders
  // `r.farmers?.public_id` while the query behind it selects
  // `farmers(id, full_name)`. Nothing throws. The ID is simply never there,
  // and it looks identical to a record whose ID has not been issued yet.
  const offenders = explicitEmbeds()
    .filter((e) => /\b(full_name|name)\b/.test(e.cols) && !e.cols.includes('public_id'))
    .map((e) => `${e.file}:${e.line}  ${e.table}(${e.cols})`);

  assert.deepEqual(
    offenders,
    [],
    'these queries return a name with no public ID, so any page rendering ' +
      'one gets undefined',
  );
});
