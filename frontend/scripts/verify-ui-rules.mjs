#!/usr/bin/env node
/**
 * Two rules the build cannot see.
 *
 * Run: node --test scripts/verify-ui-rules.mjs
 *
 * 1. PAGINATION ARITHMETIC. The range label had been printing backwards
 *    ranges — "41–23 of 23" — since it was written. Nothing caught it: it
 *    compiles, it lints, and it is only wrong on a page number past the end
 *    of a result set, which happens when a filter shrinks the list under
 *    someone who is on page 3. A screenshot found it.
 *
 * 2. THE ROLE GATES AGREE. Partner organisations now have four jobs in them,
 *    and three separate places decide what each may do: the sidebar, the
 *    route guards, and the API. If the UI is narrower than the API a role
 *    loses work it is entitled to, silently. If the UI is wider, someone
 *    clicks a link and gets a 403 on a page that looked like theirs. Both
 *    are silent in every other check, so the two codebases are compared
 *    here, directly.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { pageRange } from '../src/lib/pagination.js';
import {
  NAV_ADMIN,
  ORG_ACCESS,
  ORG_ACTIONS,
  ORG_ROLES,
  orgRoleAllows,
  orgRoleCan,
  partnerNav,
} from '../src/lib/brand.js';

const frontendRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ───────────────────────────────────────────── 1. pagination

test('a page past the end of the list does not print a backwards range', () => {
  // The exact failure: on page 3 of 20-row pages, after a filter cut the
  // result set to 23 rows.
  const r = pageRange({ page: 3, pageSize: 20, total: 23 });
  assert.equal(r.page, 2);
  assert.equal(r.first, 21);
  assert.equal(r.last, 23);
  assert.ok(r.first <= r.last, `range runs backwards: ${r.first}–${r.last}`);
});

test('the range never runs backwards, for any page of any list', () => {
  for (const total of [0, 1, 19, 20, 21, 23, 312, 1000]) {
    for (const pageSize of [10, 20, 50]) {
      for (const page of [1, 2, 3, 17, 99]) {
        const r = pageRange({ page, pageSize, total });
        assert.ok(r.first <= r.last || total === 0, `${page}/${pageSize}/${total}: ${r.first}–${r.last}`);
        assert.ok(r.last <= r.total, `${page}/${pageSize}/${total}: last past total`);
        assert.ok(r.page >= 1 && r.page <= r.totalPages, `${page}/${pageSize}/${total}: page out of range`);
      }
    }
  }
});

test('an ordinary page in the middle of a long list is unchanged', () => {
  // The fix must not quietly re-number pages that were already right.
  const r = pageRange({ page: 3, pageSize: 20, total: 312 });
  assert.deepEqual([r.page, r.first, r.last, r.totalPages], [3, 41, 60, 16]);
});

test('missing or junk meta does not throw or produce Infinity', () => {
  // Every one of these arrives on the first render, or after an error.
  for (const input of [
    {}, { page: undefined, pageSize: undefined, total: undefined },
    { page: 0, pageSize: 0, total: 0 }, { page: -4, pageSize: -1, total: 'x' },
    { page: '2', pageSize: '20', total: '45' },
  ]) {
    const r = pageRange(input);
    for (const [k, v] of Object.entries(r)) {
      assert.ok(Number.isFinite(v), `${k} is ${v} for ${JSON.stringify(input)}`);
      assert.ok(v >= 0, `${k} is negative`);
    }
  }
  assert.deepEqual(pageRange({ page: '2', pageSize: '20', total: '45' }), {
    page: 2, totalPages: 3, total: 45, first: 21, last: 40,
  });
});

// ───────────────────────────────────────────── 2. the role gates

/** Strip comments before matching: a `)` in one has truncated a list before. */
function withoutComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

/**
 * What the API enforces, read out of the backend's own route file.
 *
 * Endpoint → the named guard on it. Mirrors MUST_BE_GATED in the backend's
 * scripts/verify-org-roles.js; that test asserts the guard is present, this
 * one asserts the UI agrees with it.
 */
const API_GATES = [
  ['/partner/portfolio', "router.get('/portfolio'"],
  ['/partner/data-requests', "router.post('/data-requests'"],
  ['/partner/organisation', "router.patch('/organization'"],
];

function backendRoutes() {
  try {
    return withoutComments(
      readFileSync(resolve(frontendRoot, '..', 'backend', 'src', 'routes', 'partner.routes.js'), 'utf8')
    );
  } catch {
    return null; // deployed on its own; the backend's gate covers this side
  }
}

function guardRoles(src, name) {
  const m = src.match(new RegExp(`const\\s+${name}\\s*=\\s*requireOrgRole\\(([^)]*)\\)`));
  return m ? [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]) : null;
}

test('the UI allows exactly the roles the API allows', () => {
  const src = backendRoutes();
  if (!src) return;

  const mismatches = [];
  for (const [path, needle] of API_GATES) {
    const line = src.split('\n').find((l) => l.includes(needle));
    assert.ok(line, `backend has no route matching ${needle}`);
    const guardName = (line.match(/\b(ANY_MEMBER|CAN_DECIDE|CAN_SEE_MONEY|ADMIN_ONLY)\b/) || [])[1];
    assert.ok(guardName, `${needle} carries no org-role guard — the UI gate would be the only one`);

    const api = guardRoles(src, guardName).slice().sort();
    const ui = ORG_ROLES.filter((r) => orgRoleAllows(r, path)).sort();
    if (api.join(',') !== ui.join(',')) {
      mismatches.push(`${path}: UI [${ui}] vs API ${guardName} [${api}]`);
    }
  }
  assert.deepEqual(
    mismatches,
    [],
    'the sidebar and the API disagree about who may do what — either a role '
      + 'loses work it is entitled to, or someone clicks a link and gets a 403',
  );
});

test('answering a financing application is gated to the same roles both sides', () => {
  const src = backendRoutes();
  if (!src) return;
  const line = src.split('\n').find((l) => l.includes("/financing-requests/:requestId/decision'"));
  const guardName = (line.match(/\b(ANY_MEMBER|CAN_DECIDE|CAN_SEE_MONEY|ADMIN_ONLY)\b/) || [])[1];
  assert.ok(guardName, 'the financing decision endpoint has no org-role guard');

  const api = guardRoles(src, guardName).slice().sort();
  const ui = ORG_ROLES.filter((r) => orgRoleCan(r, 'decideFinancing')).sort();
  assert.deepEqual(ui, api, 'the Approve button and the endpoint disagree');
});

test('a role never sees a sidebar link to a page it cannot open', () => {
  const offenders = [];
  for (const orgType of ['financial_institution', 'insurance', 'supplier', 'processor']) {
    for (const role of ORG_ROLES) {
      for (const section of partnerNav(orgType, role)) {
        for (const item of section.items) {
          if (!orgRoleAllows(role, item.to)) offenders.push(`${orgType}/${role}: ${item.to}`);
        }
      }
    }
  }
  assert.deepEqual(offenders, [], 'these links lead to a page the role is refused');
});

test('every role keeps a usable menu, and no section is left as an empty heading', () => {
  for (const orgType of ['financial_institution', 'insurance', 'supplier', 'processor']) {
    for (const role of ORG_ROLES) {
      const nav = partnerNav(orgType, role);
      assert.ok(nav.length > 0, `${orgType}/${role} has no menu at all`);
      for (const section of nav) {
        assert.ok(section.items.length > 0, `${orgType}/${role}: "${section.group}" is empty`);
      }
      // Everyone can always get back to the dashboard.
      const paths = nav.flatMap((s) => s.items.map((i) => i.to));
      assert.ok(paths.includes('/partner'), `${orgType}/${role} cannot reach the dashboard`);
    }
  }
});

test('a membership with no role yet is treated as the organisation admin', () => {
  // Memberships created before organisation roles existed have none. Failing
  // closed would lock every existing institution out on deploy day.
  for (const path of Object.keys(ORG_ACCESS)) {
    assert.equal(orgRoleAllows(null, path), true, `null role refused at ${path}`);
  }
  for (const action of Object.keys(ORG_ACTIONS)) {
    assert.equal(orgRoleCan(null, action), true, `null role refused ${action}`);
  }
  // But it is org_admin specifically, not "anything goes": a path or action
  // org_admin cannot reach must refuse a null role too.
  assert.equal(orgRoleAllows('analyst', '/partner/organisation'), false);
});

test('an unlisted path or action is open, so a new page is not silently hidden', () => {
  assert.equal(orgRoleAllows('analyst', '/partner/some-new-page'), true);
  assert.equal(orgRoleCan('analyst', 'somethingNew'), true);
});

// ───────────────────────────────────────────── 3. the nav is not a promise

/**
 * Every sidebar link goes somewhere, and arrives with its icon.
 *
 * Two silent failures, both of which happened while this redesign was being
 * built:
 *
 *   A link to a path App.jsx does not register falls through to the
 *   catch-all `<Navigate>`, so clicking it bounces back to the dashboard
 *   with no error anywhere. Six links did this at once after the nav was
 *   regrouped and before the routes were added.
 *
 *   A link whose icon is not in NAV_ICONS renders a plain grey circle. It is
 *   not an error, it is not a warning, and in a list of twenty items with
 *   proper icons nobody reads it as a bug — they read it as a design choice.
 */
function readSrc(...parts) {
  return readFileSync(resolve(frontendRoot, 'src', ...parts), 'utf8');
}

/** Routes App.jsx actually serves, as full paths. */
function registeredRoutes() {
  const app = withoutComments(readSrc('App.jsx'));
  const paths = new Set();

  for (const m of app.matchAll(/<Route\s+path="([^"]+)"/g)) paths.add(m[1]);

  // Shell routes are absolute; their children are relative to them.
  const out = new Set();
  for (const p of paths) {
    if (p.startsWith('/')) out.add(p === '/' ? '/' : p.replace(/\/$/, ''));
    else for (const shell of ['/admin', '/partner']) out.add(`${shell}/${p}`);
  }
  // An index route serves its shell's own path.
  if (/<Route\s+index/.test(app)) {
    out.add('/admin');
    out.add('/partner');
  }
  return out;
}

/** Every link in both navs, for every organisation type and role. */
function allNavLinks() {
  const links = new Map();
  for (const section of NAV_ADMIN) {
    for (const i of section.items) links.set(i.to, i.icon);
  }
  for (const orgType of ['financial_institution', 'insurance', 'supplier', 'processor']) {
    for (const role of ORG_ROLES) {
      for (const section of partnerNav(orgType, role)) {
        for (const i of section.items) links.set(i.to, i.icon);
      }
    }
  }
  return links;
}

test('every sidebar link leads to a route that exists', () => {
  const routes = registeredRoutes();
  const dead = [...allNavLinks().keys()].filter((to) => !routes.has(to));
  assert.deepEqual(
    dead,
    [],
    'these links fall through to the catch-all redirect and bounce back to the dashboard',
  );
});

test('every sidebar link has an icon, rather than falling back to a circle', () => {
  const shell = withoutComments(readSrc('components', 'layout', 'AppShell.jsx'));
  const map = shell.slice(shell.indexOf('const NAV_ICONS = {'));
  const registered = new Set(
    map
      .slice(0, map.indexOf('};'))
      .replace(/const NAV_ICONS = \{/, '')
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean),
  );

  const missing = [];
  for (const [to, icon] of allNavLinks()) {
    if (!icon) missing.push(`${to}: no icon named at all`);
    else if (!registered.has(icon)) missing.push(`${to}: ${icon} is not in NAV_ICONS`);
  }
  assert.deepEqual(missing, [], 'these render a plain circle instead of their icon');
});
