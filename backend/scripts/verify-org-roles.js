#!/usr/bin/env node
'use strict';

/**
 * Partner organisation roles, as enforced.
 *
 * Run: node --test scripts/verify-org-roles.js
 *
 * WHY
 *
 * A partner organisation used to have one kind of user. Whoever signed in
 * could do everything the organisation could do: an analyst could approve a
 * ₦4m input loan, a finance officer could rewrite the organisation's
 * registered CAC details, and nothing anywhere knew the difference, because
 * the only roles that existed were `partner_admin` and `partner_analyst` and
 * neither was consulted for anything but "is this a partner".
 *
 * Organisations now have four jobs in them — org_admin, decision, analyst,
 * finance_officer — and the sidebar shows each one a different menu. A menu
 * is not a permission: the endpoint is still one fetch away. These tests
 * assert the endpoints themselves refuse.
 *
 * The three things pinned here:
 *
 *   1. requireOrgRole admits exactly the roles named and refuses the rest;
 *   2. the four decisions that must never widen — approving financing,
 *      asking Heabron for records, editing the organisation, reading the
 *      money view — carry a guard on their route;
 *   3. a membership with no org_role still works, because organisations
 *      onboarded before roles existed have none and locking them out of
 *      their own account is not an acceptable way to ship this.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const { requireOrgRole, ORG_ROLES } = require(path.join(ROOT, 'src', 'middleware', 'auth.js'));

/** Run a guard against one user and report what happened. */
function run(guard, user) {
  let status = null;
  let body = null;
  let passed = false;
  const res = {
    status(code) { status = code; return this; },
    json(payload) { body = payload; return this; },
  };
  guard({ user }, res, () => { passed = true; });
  return { passed, status, body };
}

// ───────────────────────────────────────────── 1. the guard

test('a guard admits the roles it names and refuses the others', () => {
  const guard = requireOrgRole('org_admin', 'decision');

  for (const role of ['org_admin', 'decision']) {
    assert.equal(run(guard, { orgRole: role }).passed, true, `${role} must pass`);
  }
  for (const role of ['analyst', 'finance_officer']) {
    const out = run(guard, { orgRole: role });
    assert.equal(out.passed, false, `${role} must be refused`);
    assert.equal(out.status, 403);
    // The message has to say it is about their role, or the reader concludes
    // the record is missing and goes looking for a record that is right there.
    assert.match(out.body.error.message, /role/i);
  }
});

test('a membership with no org_role is treated as the organisation admin', () => {
  // Every partner membership created before migration 014 has a null
  // org_role. Failing closed here would mean every existing institution
  // losing access to its own account the moment this deploys.
  for (const user of [{ orgRole: null }, { orgRole: undefined }, {}]) {
    assert.equal(run(requireOrgRole('org_admin'), user).passed, true);
  }
  // But the fallback is org_admin specifically, not "anything goes".
  assert.equal(run(requireOrgRole('analyst'), { orgRole: null }).passed, false);
});

test('an unauthenticated request is 401, not 403', () => {
  const out = run(requireOrgRole('org_admin'), null);
  assert.equal(out.passed, false);
  assert.equal(out.status, 401);
});

test('a guard built on a role that does not exist fails at load, not at request time', () => {
  // A typo in a route file ("finance" for "finance_officer") would otherwise
  // produce a guard that refuses everyone, discovered by a user.
  assert.throws(() => requireOrgRole('finance'), /unknown org role/);
  assert.throws(() => requireOrgRole('org_admin', 'underwriter'), /unknown org role/);
});

test('ORG_ROLES matches the partner_org_role enum in the migration', () => {
  const sql = fs.readFileSync(path.join(ROOT, 'migrations', '014_public_ids_and_roles.sql'), 'utf8');
  // Comments first: a label list has been truncated by a stray `)` or `;`
  // inside a comment more than once in this repo.
  const bare = withoutComments(sql);
  const m = bare.match(/CREATE\s+TYPE\s+(?:public\.)?partner_org_role\s+AS\s+ENUM\s*\(([^)]*)\)/i);
  assert.ok(m, 'partner_org_role enum not found in migration 014');
  const labels = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  assert.deepEqual(ORG_ROLES.slice().sort(), labels.slice().sort());
});

// ───────────────────────────────────────────── 2. the routes

/**
 * Endpoints that must carry an org-role guard, and the guard they must carry.
 *
 * Read out of the source rather than by mounting the app, which needs
 * Supabase credentials this has to run without.
 */
const MUST_BE_GATED = [
  // The approval. A loan decision is the one action on the partner side with
  // money behind it.
  ["router.post('/financing-requests/:requestId/decision'", 'CAN_DECIDE'],
  // Asking Heabron to disclose smallholders' records commits the
  // organisation and is answered in someone's name.
  ["router.post('/data-requests'", 'CAN_DECIDE'],
  // The organisation's registered identity — CAC number, licence, address.
  ["router.patch('/organization'", 'ADMIN_ONLY'],
  // Outstanding principal, arrears, settlement figures.
  ["router.get('/portfolio'", 'CAN_SEE_MONEY'],
];

/** What each named guard in the route file is allowed to expand to. */
const GUARD_DEFINITIONS = {
  CAN_DECIDE: ['org_admin', 'decision'],
  CAN_SEE_MONEY: ['org_admin', 'decision', 'finance_officer'],
  ADMIN_ONLY: ['org_admin'],
  ANY_MEMBER: ['org_admin', 'decision', 'analyst', 'finance_officer'],
};

const ROUTES_SRC = fs.readFileSync(path.join(ROOT, 'src', 'routes', 'partner.routes.js'), 'utf8');

test('every decision that must not widen carries its guard', () => {
  const lines = withoutComments(ROUTES_SRC).split('\n');
  for (const [needle, guard] of MUST_BE_GATED) {
    const line = lines.find((l) => l.includes(needle));
    assert.ok(line, `partner.routes.js: no route matching ${needle}`);
    assert.ok(
      new RegExp(`\\b${guard}\\b`).test(line),
      `${needle} must be gated with ${guard} — found: ${line.trim()}`,
    );
  }
});

test('each named guard expands to exactly the roles it is meant to', () => {
  const bare = withoutComments(ROUTES_SRC);
  for (const [name, expected] of Object.entries(GUARD_DEFINITIONS)) {
    const m = bare.match(new RegExp(`const\\s+${name}\\s*=\\s*requireOrgRole\\(([^)]*)\\)`));
    assert.ok(m, `partner.routes.js does not define ${name}`);
    const roles = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
    assert.deepEqual(
      roles.slice().sort(),
      expected.slice().sort(),
      `${name} has drifted from what the route comments promise`,
    );
  }
});

test('ADMIN_ONLY is not accidentally the widest guard', () => {
  // The failure this catches is a one-word edit: ADMIN_ONLY redefined to
  // include `decision` while every route that uses it still reads as if only
  // the organisation admin can get through.
  const guard = requireOrgRole(...GUARD_DEFINITIONS.ADMIN_ONLY);
  for (const role of ORG_ROLES.filter((r) => r !== 'org_admin')) {
    assert.equal(run(guard, { orgRole: role }).passed, false, `${role} must not pass ADMIN_ONLY`);
  }
});

// ───────────────────────────────────────────── 3. the role reaches the guard

test('requireAuth reads org_role from the database and puts it on req.user', () => {
  // The guards above are inert unless the role is actually loaded. It must
  // come from the row, never from the token: a member moved from decision to
  // analyst has to lose the approval button on their next request, not at
  // their next sign-in.
  const src = withoutComments(fs.readFileSync(path.join(ROOT, 'src', 'middleware', 'auth.js'), 'utf8'));
  assert.match(src, /\.select\('role, partner_id, org_role'\)/, 'auth must select org_role');
  assert.match(src, /orgRole:\s*roleRow\?\.org_role/, 'req.user.orgRole must come from the role row');
  assert.doesNotMatch(src, /orgRole:[^\n]*payload\./, 'orgRole must not fall back to the token claim');
});

test('/auth/me returns org_role, so a page reload keeps the same menu', () => {
  // Login returned orgRole and /auth/me did not, so refreshing the page
  // widened or narrowed the sidebar until the next sign-in.
  const src = withoutComments(
    fs.readFileSync(path.join(ROOT, 'src', 'controllers', 'auth.controller.js'), 'utf8'),
  );
  const meBody = src.slice(src.indexOf('async function me(req, res)'));
  assert.match(meBody.slice(0, 1200), /org_role/, '/auth/me must load org_role');
});

/**
 * Strip comments before matching.
 *
 * Four separate bugs in this repo came from asserting against source that
 * still had its comments in: a comma inside a column comment split a list, an
 * apostrophe opened a string that never closed, a semicolon ended a statement
 * match early, and a `)` truncated an enum's labels. Twice a test matched its
 * own explanatory prose and passed while the bug was live.
 */
function withoutComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
    .replace(/--[^\n]*/g, '');
}
