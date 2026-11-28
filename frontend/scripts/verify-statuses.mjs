#!/usr/bin/env node
/**
 * The status guard, pinned.
 *
 * Run: node --test scripts/verify-statuses.mjs
 *
 * `statusTabs` is the thing standing between a mistyped filter value and a
 * screen that returns 400 instead of data — the failure the Yield
 * Verification page shipped with. A guard that silently stops guarding is
 * worse than none, so its refusals are asserted here rather than assumed.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { STATUS_LABELS, statusTabs, statusValues } from '../src/lib/statuses.js';

const frontendRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('the value that broke Yield Verification is refused', () => {
  assert.throws(
    () => statusTabs('yield_verification_status', [['unverified', 'Unverified']]),
    /not a valid status/,
  );
  // And the message says what IS allowed, so the fix is obvious.
  assert.throws(
    () => statusTabs('yield_verification_status', [['unverified', 'Unverified']]),
    /pending, verified, rejected/,
  );
});

test('a label from a different enum is still refused', () => {
  // `disbursed` is real — on financing_status. Being a real word somewhere
  // else is exactly how a wrong value looks right in review.
  assert.throws(() => statusValues('yield_verification_status', ['disbursed']), /not a valid status/);
  assert.throws(() => statusValues('settlement_status', ['disbursed']), /not a valid status/);
});

test("the empty string is allowed — it is the All tab, which filters nothing", () => {
  assert.doesNotThrow(() => statusTabs('user_status', [['', 'All'], ['active', 'Active']]));
});

test('every label of every type is accepted', () => {
  for (const [type, labels] of Object.entries(STATUS_LABELS)) {
    assert.doesNotThrow(
      () => statusValues(type, [...labels]),
      `${type} must accept its own labels`,
    );
  }
});

test('an unknown status type is refused, not quietly waved through', () => {
  assert.throws(() => statusTabs('made_up_status', [['x', 'X']]), /not a known status type/);
});

test('the pairs come back unchanged, so a page can render them', () => {
  const pairs = [['pending', 'Unverified'], ['', 'All']];
  assert.deepEqual(statusTabs('yield_verification_status', pairs), pairs);
  assert.deepEqual(statusValues('user_status', ['active']), ['active']);
});

/**
 * No page may go back to spelling its own status strings.
 *
 * This is the test that outlasts the fix: `statuses.js` only helps the pages
 * that use it, and the original bug was a page that did not.
 */
test('every page that filters on status goes through the guard', () => {
  const walk = (dir, out = []) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full, out);
      else if (entry.endsWith('.jsx')) out.push(full);
    }
    return out;
  };

  const offenders = [];
  for (const file of walk(join(frontendRoot, 'src', 'pages'))) {
    const src = readFileSync(file, 'utf8');
    // Does this page send a `status` filter to the API at all?
    if (!/params:\s*\{[^}]*\bstatus\b/.test(src)) continue;
    if (!/from '@\/lib\/statuses'/.test(src)) {
      offenders.push(file.replace(`${frontendRoot}/`, ''));
    }
  }
  assert.deepEqual(
    offenders,
    [],
    'these pages filter on status without going through statusTabs/statusValues, '
      + 'so a mistyped value would reach the database again',
  );
});

/**
 * The failure this file's own guard could not catch.
 *
 * `statusTabs` refuses an unknown TYPE by throwing — and the pages call it at
 * module scope, so the throw happens while the page is being imported, before
 * React renders anything. The error boundary never sees it. The result is a
 * white screen with a console message, which is worse than the 400 this file
 * was written to prevent.
 *
 * It happened: two new admin pages named `duplicate_flag_status` and
 * `partner_data_request_status`, which are real Postgres enums that had not
 * been added here, and both pages blanked. Lint passed, the build passed,
 * and the contract check passed, because nothing executed the import.
 */
test('every status type a page names actually exists', () => {
  const walk = (dir, out = []) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full, out);
      else if (/\.jsx?$/.test(entry)) out.push(full);
    }
    return out;
  };

  const unknown = [];
  for (const file of walk(join(frontendRoot, 'src'))) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\bstatus(?:Tabs|Values|Filter)\(\s*'([^']+)'/g)) {
      if (!Object.hasOwn(STATUS_LABELS, m[1])) {
        unknown.push(`${file.replace(`${frontendRoot}/`, '')}: ${m[1]}`);
      }
    }
  }
  assert.deepEqual(
    unknown,
    [],
    'these call statusTabs/statusValues/statusFilter with a type that is not in '
      + 'STATUS_LABELS — the page throws on import and renders a white screen. '
      + 'Add the type with the labels from the backend’s src/utils/enums.js.',
  );
});

/**
 * The claim at the top of statuses.js, made true.
 *
 * That comment said the contract check compares this file against the
 * backend's `src/utils/enums.js`. It did not — it checks routes. A label
 * added to a Postgres enum and not here is still a 400 waiting to happen, so
 * the comparison is done here instead.
 */
test('every shared type matches the backend, label for label', () => {
  const enumsPath = resolve(frontendRoot, '..', 'backend', 'src', 'utils', 'enums.js');
  let backend;
  try {
    backend = readFileSync(enumsPath, 'utf8');
  } catch {
    // The frontend is deployed on its own. Skipping is correct there; the
    // backend's own gate covers the same ground from the other side.
    return;
  }

  // Comments out before parsing: a `)` or a comma inside one has truncated a
  // label list in this repo before.
  const bare = backend
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');

  const mismatches = [];
  for (const [type, labels] of Object.entries(STATUS_LABELS)) {
    const m = bare.match(new RegExp(`\\b${type}\\s*:\\s*\\[([^\\]]*)\\]`));
    if (!m) {
      mismatches.push(`${type}: not in the backend's ENUM_LABELS`);
      continue;
    }
    const theirs = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
    const ours = [...labels];
    if (theirs.slice().sort().join(',') !== ours.slice().sort().join(',')) {
      mismatches.push(`${type}: frontend [${ours}] vs backend [${theirs}]`);
    }
  }
  assert.deepEqual(mismatches, [], 'STATUS_LABELS has drifted from the database');
});
