#!/usr/bin/env node
'use strict';

/**
 * Public IDs — HB-[ROLE]-[SCOPE]-[NUMBER].
 *
 * Run: node --test scripts/verify-public-id.js
 *
 * WHY
 *
 * Migration 014 created `profiles.public_id`, the counter table, the
 * allocator function and the immutability trigger, and documented the
 * format. Nothing called any of it. Every profile's ID was null, the
 * activity feed still read "login · user", and the team page showed a dash
 * where each person's ID belonged — a feature that existed entirely in a
 * schema and a comment.
 *
 * The three properties the Role IDs document actually requires, all asserted
 * here, and the first two also checked against a real Postgres (the
 * immutability trigger refuses an update; the partial unique index refuses a
 * reused ID; an unrelated UPDATE on the same row still works):
 *
 *   1. the format is exactly as documented, for every role and org type;
 *   2. an ID is never handed out twice, and the counter never goes back;
 *   3. an allocation failure never fails the thing it was part of —
 *      onboarding a partner must not fall over because a counter did.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const {
  ROLE_CODES,
  ORG_CODES,
  stateCode,
  nextSeq,
  nextOrgNumber,
  allocatePartnerUserId,
  allocateStaffId,
  assignProfilePublicId,
} = require(path.join(ROOT, 'src', 'services', 'public-id'));

/**
 * A supabase double.
 *
 * `counters` is shared state on purpose: it is the thing under test. The RPC
 * increments exactly the way `next_public_id_seq` does — allocate, then
 * return what you were given.
 */
function fakeSb({ counters = new Map(), profile = {}, failRpc = false, updated = [{}] } = {}) {
  const calls = { rpc: [], updates: [] };
  return {
    calls,
    counters,
    async rpc(fn, args) {
      calls.rpc.push([fn, args]);
      if (failRpc) return { data: null, error: { message: 'counter unavailable' } };
      const key = args.p_scope_key;
      const n = counters.get(key) || 1;
      counters.set(key, n + 1);
      return { data: n, error: null };
    },
    from(table) {
      const q = {
        _table: table,
        select() { return this; },
        eq() { return this; },
        async maybeSingle() { return { data: profile, error: null }; },
        update(values) {
          calls.updates.push([table, values]);
          return {
            eq: () => ({
              select: async () => ({ data: updated, error: null }),
            }),
          };
        },
      };
      return q;
    },
  };
}

// ───────────────────────────────────────────── 1. the format

test('a staff ID looks exactly like the document says', async () => {
  const sb = fakeSb();
  assert.equal((await allocateStaffId(sb, { role: 'super_admin' })).publicId, 'HB-SA-0001');
  assert.equal((await allocateStaffId(sb, { role: 'ops_admin' })).publicId, 'HB-AD-0001');
  // Both admin roles share one sequence, because the interface calls them
  // all "Admin" and two parallel runs of HB-AD numbers would collide.
  assert.equal((await allocateStaffId(sb, { role: 'finance_admin' })).publicId, 'HB-AD-0002');
});

test('a field agent is numbered within their own state', async () => {
  const sb = fakeSb();
  assert.equal((await allocateStaffId(sb, { role: 'field_agent', state: 'Nasarawa' })).publicId, 'HB-FA-NAS-0001');
  assert.equal((await allocateStaffId(sb, { role: 'field_agent', state: 'Nasarawa' })).publicId, 'HB-FA-NAS-0002');
  // A different state starts again at 1 — that is the point of the scope.
  assert.equal((await allocateStaffId(sb, { role: 'field_agent', state: 'Benue' })).publicId, 'HB-FA-BEN-0001');
});

test('a partner user carries their organisation in the middle of their ID', async () => {
  const sb = fakeSb();
  const a = await allocatePartnerUserId(sb, { orgType: 'financial_institution', orgNumber: 3 });
  assert.equal(a.publicId, 'HB-FI-0003-U01');
  assert.equal(a.orgUserNumber, 1);

  const b = await allocatePartnerUserId(sb, { orgType: 'financial_institution', orgNumber: 3 });
  assert.equal(b.publicId, 'HB-FI-0003-U02');

  // Each organisation counts its own seats.
  const c = await allocatePartnerUserId(sb, { orgType: 'insurance', orgNumber: 2 });
  assert.equal(c.publicId, 'HB-IN-0002-U01');
});

test('every organisation type has its own prefix, and they are all distinct', async () => {
  const seen = new Set();
  for (const [orgType, code] of Object.entries(ORG_CODES)) {
    const sb = fakeSb();
    const { publicId } = await allocatePartnerUserId(sb, { orgType, orgNumber: 5 });
    assert.equal(publicId, `HB-${code}-0005-U01`);
    assert.ok(!seen.has(code), `${code} is used by two organisation types`);
    seen.add(code);
  }
  // The four from the document: FI, IN, SU, PA.
  assert.deepEqual([...seen].sort(), ['FI', 'IN', 'PA', 'SU']);
});

test('the prefixes match the ones the migration documents', () => {
  // The format lives in two places — this service and the comment block in
  // migration 014 that specifies it. They drift silently otherwise.
  const sql = fs.readFileSync(path.join(ROOT, 'migrations', '014_public_ids_and_roles.sql'), 'utf8');
  for (const sample of ['HB-SA-0001', 'HB-AD-0007', 'HB-FA-NAS-0042', 'HB-FI-0003-U02', 'HB-IN-0002-U01']) {
    assert.ok(sql.includes(sample), `migration 014 no longer documents ${sample}`);
  }
  assert.deepEqual([...new Set(Object.values(ROLE_CODES))].sort(), ['AD', 'FA', 'SA']);
});

test('a state code is three letters, whatever the state is called', () => {
  assert.equal(stateCode('Nasarawa'), 'NAS');
  assert.equal(stateCode('Akwa Ibom'), 'AKW');   // the space is not a letter
  assert.equal(stateCode('FCT'), 'FCT');
  assert.equal(stateCode('Oyo'), 'OYO');         // exactly three
  assert.equal(stateCode(''), 'XXX');            // never an empty scope key
  assert.equal(stateCode(null), 'XXX');
  assert.equal(stateCode('  benue '), 'BEN');
});

test('an unknown role is refused rather than given a wrong ID', async () => {
  // "HB-undefined-0001" written into an immutable column is unrecoverable.
  await assert.rejects(() => allocateStaffId(fakeSb(), { role: 'researcher' }), /no public ID role code/);
  await assert.rejects(() => allocateStaffId(fakeSb(), { role: undefined }), /no public ID role code/);
});

test('a partner ID cannot be built without the organisation number', async () => {
  for (const orgNumber of [undefined, null, 0, -1, 'three']) {
    await assert.rejects(
      () => allocatePartnerUserId(fakeSb(), { orgType: 'insurance', orgNumber }),
      /needs the organisation number/,
    );
  }
});

// ───────────────────────────────────────────── 2. never twice, never back

test('a thousand allocations in one scope produce a thousand distinct IDs', async () => {
  const sb = fakeSb();
  const seen = new Set();
  for (let i = 0; i < 1000; i += 1) {
    const { publicId } = await allocateStaffId(sb, { role: 'field_agent', state: 'Kano' });
    assert.ok(!seen.has(publicId), `${publicId} handed out twice`);
    seen.add(publicId);
  }
  assert.equal(seen.size, 1000);
  // Four digits hold it without widening or wrapping.
  assert.ok(seen.has('HB-FA-KAN-1000'));
});

test('the allocator is one statement, so a race cannot hand out one number twice', () => {
  // The guarantee is in the SQL, not in JavaScript: INSERT ... ON CONFLICT DO
  // UPDATE ... RETURNING is atomic. A read-then-write in the service would
  // look identical in every test here and fail under two concurrent admins.
  const sql = fs.readFileSync(path.join(ROOT, 'migrations', '014_public_ids_and_roles.sql'), 'utf8');
  const fn = sql.slice(sql.indexOf('FUNCTION public.next_public_id_seq'));
  const body = fn.slice(fn.indexOf('AS $$'), fn.indexOf('$$;'));
  assert.match(body, /INSERT INTO/);
  assert.match(body, /ON CONFLICT \(scope_key\) DO UPDATE/);
  assert.match(body, /RETURNING/);
  assert.doesNotMatch(body, /SELECT[\s\S]*FROM public\.public_id_counters[\s\S]*UPDATE/i);

  const service = fs.readFileSync(path.join(ROOT, 'src', 'services', 'public-id', 'index.js'), 'utf8');
  assert.match(service, /\.rpc\('next_public_id_seq'/, 'the counter must be read through the function');
});

test('a counter that answers with nonsense is an error, not a malformed ID', async () => {
  for (const data of [null, undefined, 0, -3, 1.5, 'x', {}]) {
    const sb = {
      async rpc() { return { data, error: null }; },
    };
    await assert.rejects(() => nextSeq(sb, 'AD'), /next_public_id_seq/);
  }
});

test('the organisation counter has a scope of its own', async () => {
  // Sharing "AD" or "ORG:1" would interleave organisation numbers with
  // something else and skip values for no reason anyone could later explain.
  const sb = fakeSb();
  assert.equal(await nextOrgNumber(sb), 1);
  assert.equal(await nextOrgNumber(sb), 2);
  assert.deepEqual(sb.calls.rpc.map(([, a]) => a.p_scope_key), ['ORGNO', 'ORGNO']);
});

// ───────────────────────────────────────────── 3. never fails the caller

test('an ID that already exists is kept, and no number is spent', async () => {
  const sb = fakeSb({ profile: { public_id: 'HB-FA-NAS-0007' } });
  const got = await assignProfilePublicId(sb, 'u1', { role: 'field_agent', state: 'Nasarawa' });
  assert.equal(got, 'HB-FA-NAS-0007');
  assert.equal(sb.calls.rpc.length, 0, 'a number was allocated for a profile that already had one');
  assert.equal(sb.calls.updates.length, 0, 'the immutability trigger would have refused this');
});

test('a counter failure returns null instead of throwing', async () => {
  // This runs inside partner onboarding, after the auth user and the role
  // row exist. Throwing here would fail an onboarding that has already
  // happened, and the rollback would delete a working account over a
  // cosmetic identifier.
  const sb = fakeSb({ failRpc: true });
  assert.equal(await assignProfilePublicId(sb, 'u1', { role: 'ops_admin' }), null);
});

test('an update that matched no rows is treated as a failure, not a success', async () => {
  // PostgREST reports no error when an UPDATE matches nothing — the exact
  // reason this column could stay null while everything claimed to work.
  const sb = fakeSb({ updated: [] });
  assert.equal(await assignProfilePublicId(sb, 'ghost', { role: 'ops_admin' }), null);
});

test('a successful allocation writes the ID and reports it', async () => {
  const sb = fakeSb({ updated: [{ public_id: 'HB-AD-0001' }] });
  assert.equal(await assignProfilePublicId(sb, 'u1', { role: 'ops_admin' }), 'HB-AD-0001');
  const [table, values] = sb.calls.updates[0];
  assert.equal(table, 'profiles');
  assert.equal(values.public_id, 'HB-AD-0001');
});

test('a partner user also gets their seat number written to user_roles', async () => {
  // The seat is half the ID. Written to the membership row so the team page
  // can order people by when they joined rather than by name.
  const sb = fakeSb({ updated: [{ public_id: 'HB-SU-0004-U01' }] });
  await assignProfilePublicId(sb, 'u1', {
    partner: { orgType: 'supplier', orgNumber: 4 },
  });
  const tables = sb.calls.updates.map(([t]) => t);
  assert.deepEqual(tables, ['profiles', 'user_roles']);
  assert.equal(sb.calls.updates[1][1].org_user_number, 1);
});

// ───────────────────────────────────────────── 4. it is actually called

test('partner onboarding allocates an organisation number and an ID', () => {
  const src = withoutComments(
    fs.readFileSync(path.join(ROOT, 'src', 'controllers', 'admin.partners.controller.js'), 'utf8'),
  );
  const body = src.slice(src.indexOf('async function createPartner('));

  assert.match(body, /nextOrgNumber\(sb\)/, 'the organisation gets no number');
  assert.match(body, /org_number: orgNumber/, 'the number is not written to the row');
  assert.match(body, /assignProfilePublicId\(/, 'the first user gets no public ID');
  assert.match(body, /org_role: orgRole/, 'the first user gets no organisation role');
  // The number must exist before the row that carries it, not be patched on
  // afterwards by another UPDATE that could match nothing.
  assert.ok(
    body.indexOf('nextOrgNumber(sb)') < body.indexOf("from('partners').insert"),
    'the organisation number must be allocated before the row is inserted',
  );
});

test('approving a field agent allocates their ID, and rejecting one does not', () => {
  const src = withoutComments(
    fs.readFileSync(path.join(ROOT, 'src', 'controllers', 'admin.agents.controller.js'), 'utf8'),
  );
  assert.match(src, /if \(approved\) \{\s*publicId = await assignProfilePublicId\(/);
  assert.match(src, /role: 'field_agent'/);
  assert.match(src, /state: app\.state/, 'the state scopes the number');
});

test('creating a partner requires the organisation type', () => {
  const v = require(path.join(ROOT, 'src', 'validators', 'domain.js'));
  const base = {
    organizationName: 'Sterling Agri Finance',
    organizationEmail: 'ops@sterlingagri.ng',
  };
  assert.ok(v.createPartner.validate(base).error, 'orgType must be required');
  assert.match(v.createPartner.validate(base).error.message, /orgType/);

  const good = v.createPartner.validate({ ...base, orgType: 'insurance' });
  assert.equal(good.error, undefined);
  // Somebody has to be able to maintain the organisation.
  assert.equal(good.value.orgRole, 'org_admin');

  assert.ok(v.createPartner.validate({ ...base, orgType: 'bank' }).error, 'an invented type is refused');
});

test('the organisation type cannot be changed afterwards', () => {
  // It is printed on every public ID this organisation's users hold, and
  // those are immutable. Letting the type change would leave an insurer
  // whose whole team is numbered HB-FI.
  const v = require(path.join(ROOT, 'src', 'validators', 'domain.js'));
  assert.ok(v.updatePartner.validate({ orgType: 'supplier' }).error);
  assert.ok(v.updatePartner.validate({ orgRole: 'analyst' }).error);
  assert.equal(v.updatePartner.validate({ organizationName: 'New name' }).error, undefined);
});

test('every field an admin may edit on a partner has a column to write it to', () => {
  /*
   * The bug this prevents has now happened twice.
   *
   * `updatePartner` builds its patch from PARTNER_COLUMNS, and a key the
   * validator accepts but that map does not mention is dropped in silence —
   * the admin gets a 200 and the change does not happen. It shipped that way
   * for contact name, website and tax ID; adding six registration fields to
   * the validator was the second chance to do it again.
   *
   * Read out of the source because the map is a module-private constant, and
   * exporting it only to test it would be worse than matching on it.
   */
  const v = require(path.join(ROOT, 'src', 'validators', 'domain.js'));
  const editable = Object.keys(v.updatePartner.describe().keys).filter(
    (k) => v.updatePartner.describe().keys[k].flags?.presence !== 'forbidden',
  );

  const src = withoutComments(
    fs.readFileSync(path.join(ROOT, 'src', 'controllers', 'admin.partners.controller.js'), 'utf8'),
  );
  const map = src.slice(src.indexOf('const PARTNER_COLUMNS = {'));
  const mapped = new Set(
    [...map.slice(0, map.indexOf('};')).matchAll(/^\s*(\w+):/gm)].map((m) => m[1]),
  );

  const missing = editable.filter((k) => !mapped.has(k));
  assert.deepEqual(
    missing,
    [],
    'these are accepted by the validator and silently dropped by updatePartner',
  );
});

/* ────────────────────────────────── the organisation's own ID: HB-ORG-0007 */

test('an organisation ID is the org number in the documented shape', () => {
  const { organisationPublicId } = require(path.join(ROOT, 'src', 'services', 'public-id'));

  assert.equal(organisationPublicId(7), 'HB-ORG-0007');
  assert.equal(organisationPublicId(1), 'HB-ORG-0001');
  assert.equal(organisationPublicId(1234), 'HB-ORG-1234');
  // Five digits rather than a truncated four: an ID that silently wraps at
  // 10,000 organisations would collide, which is the one thing it may not do.
  assert.equal(organisationPublicId(12345), 'HB-ORG-12345');
});

test('an organisation with no number has no ID, rather than a made-up one', () => {
  // Partners created before migration 014 have a null org_number. Showing
  // HB-ORG-0000 for all of them would be worse than showing nothing: it
  // reads as a real identifier and it is the same one for every such row.
  for (const bad of [null, undefined, 0, -1, 1.5, '', 'seven', NaN, Infinity]) {
    assert.equal(organisationPublicIdOf(bad), null, `${String(bad)} produced an ID`);
  }
});

test('it is derived, never stored', () => {
  // The point of deriving it: there is no second copy to fall out of step
  // with org_number, which is the number every user ID in that organisation
  // is built from. A column would need a backfill and could drift.
  const migrations = fs.readdirSync(path.join(ROOT, 'migrations'))
    .filter((f) => f.endsWith('.sql'))
    .map((f) => fs.readFileSync(path.join(ROOT, 'migrations', f), 'utf8'))
    .join('\n');
  assert.doesNotMatch(
    migrations,
    /org_public_id/,
    'org_public_id was added as a column — it is derived from org_number',
  );
});

function organisationPublicIdOf(v) {
  const { organisationPublicId } = require(path.join(ROOT, 'src', 'services', 'public-id'));
  return organisationPublicId(v);
}

/** Comments out before matching: a `)` in one has truncated a match before. */
function withoutComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}
