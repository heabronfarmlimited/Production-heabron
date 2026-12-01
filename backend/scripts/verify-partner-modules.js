#!/usr/bin/env node
'use strict';

/**
 * The partner modules, and the gate they must not get around.
 *
 * Run: node --test scripts/verify-partner-modules.js
 *
 * WHAT IS ACTUALLY AT RISK HERE
 *
 * Migration 017 says a partner sees only the farmers and cooperatives an
 * administrator has disclosed to them. These six new modules all write rows
 * that NAME a farmer or a cooperative, and every one of those writes is a
 * chance to undo that rule:
 *
 *   POST /partner/policies { farmerId: <guess>, ... }
 *
 * If the response is 201 for a real farmer and 404 for an invented one, the
 * endpoint is a farmer-enumeration oracle, and the grant system is
 * decorative. It does not matter that the partner cannot READ the farmer
 * afterwards — they have already learned the id is real.
 *
 * So the rule is: every handler that accepts a `farmerId` or `cooperativeId`
 * must put it through `resolveSubject`, and `resolveSubject` must answer the
 * same way for "not granted" and "does not exist". The tests below check
 * both, by reading the source rather than by trusting a convention, because
 * the failure mode is a handler somebody adds in six months that forgets.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '..', 'src');
const read = (...p) => fs.readFileSync(path.join(SRC, ...p), 'utf8');

const CONTROLLERS = [
  'partner.insurance.controller.js',
  'partner.supplier.controller.js',
  'partner.processor.controller.js',
];

const modules = require('../src/services/partner-modules');

/* ───────────────────────────────── the gate is on every write that needs it */

test('every handler taking a subject resolves it through the grant system', () => {
  for (const file of CONTROLLERS) {
    const src = read('controllers', file);

    // Split into functions so a single `resolveSubject` call somewhere in
    // the file cannot vouch for a handler that does not make one.
    const fns = src.split(/\nasync function /).slice(1);
    assert.ok(fns.length > 0, `${file}: no handlers found — has it been renamed?`);

    for (const fn of fns) {
      const name = fn.slice(0, fn.indexOf('('));

      /*
       * The rule is about what reaches the DATABASE, not what the handler
       * reads.
       *
       * Two handlers legitimately touch these names without writing them:
       * `updatePolicy` reads `b.farmerId` only to refuse moving a policy to
       * a different farmer, and `listClaims` builds `{farmer_id, ...}`
       * shapes to look up display names. Flagging either would push whoever
       * hits it to delete a refusal or a label — the opposite of the point.
       *
       * So the check reads the payload of each `.insert(` / `.update(` call
       * and requires that the subject columns arrive by spreading the
       * result of `resolveSubject`, never as literals.
       */
      for (const payload of writePayloads(fn)) {
        if (!/farmer_id|cooperative_id|\.\.\.subject/.test(payload)) continue;

        assert.match(
          payload,
          /\.\.\.subject/,
          `${file}:${name} writes farmer_id or cooperative_id as a literal instead of ` +
            'spreading resolveSubject() — that makes it a way to probe which farmers exist',
        );
        assert.match(
          fn,
          /resolveSubject\(/,
          `${file}:${name} spreads a subject it never resolved through the grant system`,
        );
      }
    }
  }
});

test('every read of another table is scoped to the caller’s partner', () => {
  for (const file of CONTROLLERS) {
    const src = read('controllers', file);
    const fns = src.split(/\nasync function /).slice(1);

    for (const fn of fns) {
      const name = fn.slice(0, fn.indexOf('('));
      // Any query against the module's own tables has to be filtered by
      // partner_id, or reached through loadOwned which does it.
      const queriesOwnTables =
        /\.from\('(insurance_policies|insurance_claims|supplier_products|supplier_orders|processor_intake|processor_batches)'\)/.test(
          fn,
        );
      if (!queriesOwnTables) continue;

      assert.ok(
        /partner_id|loadOwned\(/.test(fn),
        `${file}:${name} queries a module table without scoping to partner_id`,
      );
    }
  }
});

test('the routes guard every module by organisation type', () => {
  const routes = read('routes', 'partner.routes.js');
  const moduleRoutes = routes
    .split('\n')
    .filter((l) =>
      /router\.(get|post|patch|delete)\('\/(policies|claims|catalogue|orders|intake|batches)/.test(l),
    );

  assert.ok(moduleRoutes.length >= 18, `expected the six modules' routes, found ${moduleRoutes.length}`);

  for (const line of moduleRoutes) {
    assert.ok(
      /requireModule\(|\.\.\.INSURANCE/.test(line),
      `a module route is not guarded by requireModule:\n  ${line.trim()}`,
    );
  }
});

test('writing routes need a role that is allowed to decide', () => {
  const routes = read('routes', 'partner.routes.js');
  const writes = routes
    .split('\n')
    .filter((l) =>
      /router\.(post|patch)\('\/(policies|claims|catalogue|orders|intake|batches)/.test(l),
    );

  assert.ok(writes.length >= 11, `expected the module write routes, found ${writes.length}`);
  for (const line of writes) {
    assert.ok(
      /CAN_DECIDE|CAN_SEE_MONEY|ADMIN_ONLY/.test(line),
      `a module write route is open to any member:\n  ${line.trim()}`,
    );
  }
});

/* ───────────────────────────────────────── the gate behaves, not just exists */

test('an undisclosed farmer and an invented one answer identically', async () => {
  // The oracle test. Both must be 404 with the same message, or a partner
  // can tell a real farmer from a fake one by the shape of the refusal.
  const sb = fakeSupabase({ grantedFarmers: [], grantedCoops: [] });

  const real = await capture(() =>
    modules.resolveSubject(sb, {
      partnerId: 'p1',
      farmerId: '11111111-1111-1111-1111-111111111111',
    }),
  );
  const invented = await capture(() =>
    modules.resolveSubject(sb, {
      partnerId: 'p1',
      farmerId: '99999999-9999-9999-9999-999999999999',
    }),
  );

  assert.equal(real.status, 404);
  assert.equal(invented.status, 404);
  assert.equal(real.message, invented.message);
});

test('a granted farmer resolves, and comes back shaped for an insert', async () => {
  const sb = fakeSupabase({
    grantedFarmers: ['11111111-1111-1111-1111-111111111111'],
    grantedCoops: [],
  });

  const subject = await modules.resolveSubject(sb, {
    partnerId: 'p1',
    farmerId: '11111111-1111-1111-1111-111111111111',
  });

  // The unused side must be an explicit null, not absent: on an update,
  // an absent key leaves the old value and the row ends up naming two
  // subjects, which the database then refuses with a 500 instead of a 400.
  assert.deepEqual(subject, {
    farmer_id: '11111111-1111-1111-1111-111111111111',
    cooperative_id: null,
  });
});

test('naming both subjects, or neither, is a 400 and not a 404', async () => {
  const sb = fakeSupabase({ grantedFarmers: ['f1'], grantedCoops: ['c1'] });

  const both = await capture(() =>
    modules.resolveSubject(sb, { partnerId: 'p1', farmerId: 'f1', cooperativeId: 'c1' }),
  );
  const neither = await capture(() => modules.resolveSubject(sb, { partnerId: 'p1' }));

  // 400 rather than 404: this is a malformed request, and answering 404
  // would tell the caller nothing about how to fix it.
  assert.equal(both.status, 400);
  assert.equal(neither.status, 400);
});

test('each module belongs to exactly one organisation type', () => {
  assert.deepEqual(modules.MODULE_OWNER, {
    policies: 'insurance',
    claims: 'insurance',
    catalogue: 'supplier',
    orders: 'supplier',
    intake: 'processor',
    lpos: 'processor',
    lpo_payments: 'processor',
    batches: 'processor',
  });

  // And the guard actually refuses the wrong type.
  const guard = modules.requireModule('catalogue');
  const refused = [];
  guard({ user: { orgType: 'insurance' } }, {}, (err) => refused.push(err));
  assert.equal(refused.length, 1);
  assert.equal(refused[0].status, 403);

  const allowed = [];
  guard({ user: { orgType: 'supplier' } }, {}, (err) => allowed.push(err));
  assert.deepEqual(allowed, [undefined]);
});

test('an unknown module name fails at startup, not at request time', () => {
  // A typo in the route table must break the boot, not quietly guard
  // nothing on a route that then runs unprotected.
  assert.throws(() => modules.requireModule('polices'), /unknown partner module/);
});

/* ───────────────────────────────────────────────────────────────── helpers */

/**
 * The object literals passed to `.insert(` / `.update(` in a function.
 *
 * Brace-matched rather than regex-matched: these payloads contain nested
 * objects and the lazy regex version silently stopped at the first `}`,
 * which would have let a subject literal past the check.
 */
function writePayloads(fn) {
  const out = [];
  const call = /\.(insert|update)\(\s*\{/g;
  let m;
  while ((m = call.exec(fn)) !== null) {
    let depth = 1;
    let i = call.lastIndex;
    while (i < fn.length && depth > 0) {
      if (fn[i] === '{') depth += 1;
      else if (fn[i] === '}') depth -= 1;
      i += 1;
    }
    out.push(fn.slice(call.lastIndex, i - 1));
  }
  return out;
}

/** Enough of the Supabase client for `partnerVisibleIds` to run. */
function fakeSupabase({ grantedFarmers, grantedCoops }) {
  return {
    from(table) {
      const rows =
        table === 'partner_data_grants'
          ? [
              ...grantedFarmers.map((id) => ({ scope: 'farmer', entity_id: id, revoked_at: null, expires_at: null })),
              ...grantedCoops.map((id) => ({ scope: 'cooperative', entity_id: id, revoked_at: null, expires_at: null })),
            ]
          : [];
      const q = {
        select: () => q,
        eq: () => q,
        is: () => q,
        in: () => q,
        or: () => q,
        limit: () => q,
        then: (resolve) => resolve({ data: rows, error: null }),
      };
      return q;
    },
  };
}

/** Runs a thrower and returns the error, so assertions read in order. */
async function capture(fn) {
  try {
    await fn();
    return { status: null, message: 'did not throw' };
  } catch (err) {
    return { status: err.status, message: err.message };
  }
}
