#!/usr/bin/env node
'use strict';

/**
 * What a partner can see — pinned.
 *
 * Run: node scripts/verify-partner-access.js
 *
 * Before this change `GET /partner/cooperatives` and `GET /partner/farmers`
 * returned the entire platform to any signed-in partner user, and the
 * comment above them described that as the feature. The failure mode of
 * getting this wrong again is silent and total: the endpoint works, the
 * page looks right, and every farmer on the system is in the response.
 *
 * So the tests are mostly about absence — that a filter is applied at all,
 * that an empty scope produces an empty list rather than an unfiltered
 * query, and that the three places which each used to carry their own copy
 * of the scope rule now share one.
 */

process.env.IDENTITY_HASH_PEPPER = process.env.IDENTITY_HASH_PEPPER || 'test-pepper';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const access = require(path.join(ROOT, 'src/services/partner-access'));

/**
 * A supabase-js double.
 *
 * The real client resolves `{ data, error }` rather than throwing, and the
 * difference matters here more than anywhere: code that forgets to read
 * `error` treats a failed scope lookup as an empty scope, which reads as
 * "this partner may see nothing" and silently blanks a lender's portfolio.
 */
function fakeDb(tables, { failOn = null } = {}) {
  return {
    from(table) {
      const state = { table, filters: [], isFilters: [] };
      const builder = {
        select() { return builder; },
        eq(col, val) { state.filters.push([col, val]); return builder; },
        is(col, val) { state.isFilters.push([col, val]); return builder; },
        in(col, vals) { state.filters.push([col, vals]); return builder; },
        order() { return builder; },
        maybeSingle() { return builder.then(); },
        limit() { return builder.then(); },
        then(resolve) {
          if (failOn === table) {
            return Promise.resolve({ data: null, error: { message: 'boom', code: 'XX000' } }).then(resolve);
          }
          let rows = tables[table] || [];
          for (const [col, val] of state.filters) {
            rows = Array.isArray(val)
              ? rows.filter((r) => val.includes(r[col]))
              : rows.filter((r) => r[col] === val);
          }
          for (const [col, val] of state.isFilters) {
            rows = rows.filter((r) => (val === null ? r[col] == null : r[col] === val));
          }
          const result = { data: rows, error: null };
          return resolve ? Promise.resolve(result).then(resolve) : Promise.resolve(result);
        },
      };
      return builder;
    },
  };
}

const PARTNER = 'p1';
const OTHER_PARTNER = 'p2';

// ───────────────────────────────────────── the scope

test('a partner with nothing granted and nothing financed sees nothing', () => {
  const db = fakeDb({ partner_data_grants: [], financing_requests: [] });
  return access.partnerVisibleIds(db, PARTNER).then(({ farmerIds, cooperativeIds }) => {
    assert.equal(farmerIds.size, 0);
    assert.equal(cooperativeIds.size, 0);
  });
});

test('granted records are visible', async () => {
  const db = fakeDb({
    partner_data_grants: [
      { partner_id: PARTNER, scope: 'farmer', entity_id: 'f1', revoked_at: null, expires_at: null },
      { partner_id: PARTNER, scope: 'cooperative', entity_id: 'c1', revoked_at: null, expires_at: null },
    ],
    financing_requests: [],
  });
  const { farmerIds, cooperativeIds } = await access.partnerVisibleIds(db, PARTNER);
  assert.deepEqual([...farmerIds], ['f1']);
  assert.deepEqual([...cooperativeIds], ['c1']);
});

test("another organisation's grants are not visible", async () => {
  const db = fakeDb({
    partner_data_grants: [
      { partner_id: OTHER_PARTNER, scope: 'farmer', entity_id: 'f9', revoked_at: null, expires_at: null },
    ],
    financing_requests: [],
  });
  const { farmerIds } = await access.partnerVisibleIds(db, PARTNER);
  assert.equal(farmerIds.size, 0);
});

test('an expired grant is not visible', async () => {
  const db = fakeDb({
    partner_data_grants: [
      {
        partner_id: PARTNER,
        scope: 'farmer',
        entity_id: 'f1',
        revoked_at: null,
        expires_at: '2020-01-01T00:00:00Z',
      },
    ],
    financing_requests: [],
  });
  const { farmerIds } = await access.partnerVisibleIds(db, PARTNER);
  assert.equal(farmerIds.size, 0, 'expiry must be enforced, not merely recorded');
});

test('a grant with no expiry does not expire', async () => {
  const db = fakeDb({
    partner_data_grants: [
      { partner_id: PARTNER, scope: 'farmer', entity_id: 'f1', revoked_at: null, expires_at: null },
    ],
    financing_requests: [],
  });
  const { farmerIds } = await access.partnerVisibleIds(db, PARTNER);
  assert.deepEqual([...farmerIds], ['f1']);
});

test('financed borrowers stay visible without a grant', async () => {
  // A lender must see a borrower whose money they are carrying. Dropping
  // this would empty every existing portfolio the day the change ships.
  const db = fakeDb({
    partner_data_grants: [],
    financing_requests: [{ forwarded_to_partner_id: PARTNER, farmer_id: 'f5', cooperative_id: 'c5' }],
  });
  const { farmerIds, cooperativeIds } = await access.partnerVisibleIds(db, PARTNER);
  assert.deepEqual([...farmerIds], ['f5']);
  assert.deepEqual([...cooperativeIds], ['c5']);
});

test('a failed scope read throws instead of reporting an empty scope', async () => {
  // The dangerous shape: every caller reads an empty scope as "may see
  // nothing", so a transient error would look exactly like a revocation and
  // blank a lender's portfolio with nothing in the logs tying the two.
  const db = fakeDb({ partner_data_grants: [], financing_requests: [] }, { failOn: 'partner_data_grants' });
  await assert.rejects(() => access.partnerVisibleIds(db, PARTNER));
});

test('a failed financing read throws too', async () => {
  const db = fakeDb({ partner_data_grants: [], financing_requests: [] }, { failOn: 'financing_requests' });
  await assert.rejects(() => access.partnerVisibleIds(db, PARTNER));
});

test('no partner id means no scope, not every scope', async () => {
  const db = fakeDb({ partner_data_grants: [], financing_requests: [] });
  const { farmerIds, cooperativeIds } = await access.partnerVisibleIds(db, null);
  assert.equal(farmerIds.size, 0);
  assert.equal(cooperativeIds.size, 0);
});

// ───────────────────────────────────────── one record at a time

test('partnerCanSee honours a live grant and refuses a revoked one', async () => {
  const live = fakeDb({
    partner_data_grants: [
      { partner_id: PARTNER, scope: 'farmer', entity_id: 'f1', revoked_at: null, expires_at: null },
    ],
    financing_requests: [],
  });
  assert.equal(await access.partnerCanSee(live, PARTNER, 'farmer', 'f1'), true);

  const revoked = fakeDb({
    partner_data_grants: [
      { partner_id: PARTNER, scope: 'farmer', entity_id: 'f1', revoked_at: '2026-01-01', expires_at: null },
    ],
    financing_requests: [],
  });
  assert.equal(await access.partnerCanSee(revoked, PARTNER, 'farmer', 'f1'), false);
});

test('a farmer and a cooperative with the same id do not grant each other', async () => {
  const db = fakeDb({
    partner_data_grants: [
      { partner_id: PARTNER, scope: 'cooperative', entity_id: 'x1', revoked_at: null, expires_at: null },
    ],
    financing_requests: [],
  });
  assert.equal(await access.partnerCanSee(db, PARTNER, 'cooperative', 'x1'), true);
  assert.equal(await access.partnerCanSee(db, PARTNER, 'farmer', 'x1'), false);
});

// ───────────────────────────────────────── the call sites

const partnerController = fs.readFileSync(
  path.join(ROOT, 'src/controllers/partner.controller.js'),
  'utf8',
);

test('every browse endpoint filters by the scope', () => {
  // The whole-platform queries had no id filter at all. A service test
  // cannot see that; only the call site can.
  for (const fn of ['browseCooperatives', 'browseFarmers', 'browseCooperativeFarmers']) {
    const start = partnerController.indexOf(`async function ${fn}(`);
    assert.notEqual(start, -1, `${fn} must exist`);
    const body = partnerController.slice(start, partnerController.indexOf('\n}\n', start));
    assert.match(body, /visibleScope\(/, `${fn} must resolve the partner's scope`);
    assert.match(body, /\.in\('id', \[\.\.\.scope\./, `${fn} must filter the query by that scope`);
  }
});

test('an empty scope returns early rather than running an unfiltered query', () => {
  const start = partnerController.indexOf('async function browseFarmers(');
  const body = partnerController.slice(start, partnerController.indexOf('\n}\n', start));
  assert.match(body, /scope\.farmerIds\.size === 0/);
});

test('the section is no longer labelled a full directory', () => {
  /**
   * The old banner called it "FULL-DIRECTORY BROWSE (partners can see ALL
   * cooperatives & farmers)" and described that as the feature. Leaving it
   * would invite the next person to restore the behaviour to match.
   *
   * Only the banner is checked, not the prose. The replacement explains what
   * was removed and quotes the old wording to do so — a test that forbade
   * the quotation could only be passed by deleting the explanation, which is
   * a trap this codebase has already fallen into three times.
   */
  assert.doesNotMatch(partnerController, /FULL-DIRECTORY BROWSE/);
  assert.doesNotMatch(partnerController, /partners can see ALL/);
  assert.match(partnerController, /GRANTED-RECORDS BROWSE/);
});

test('there is one definition of partner scope, not three', () => {
  // search, watchlist and the credit reports each had their own copy and
  // the three disagreed about what a partner could see.
  assert.doesNotMatch(partnerController, /async function partnerScopedIds/);
  const ownership = fs.readFileSync(path.join(ROOT, 'src/utils/ownership.js'), 'utf8');
  assert.doesNotMatch(ownership, /async function partnerVisibleScope/);
  assert.match(ownership, /require\('\.\.\/services\/partner-access'\)/);
});

test('cooperative visibility no longer cascades to every member', () => {
  /**
   * The hole this closes: `partnerMaySeeFarmer` used to return true for ANY
   * farmer in a visible cooperative, so one cooperative-level loan let a
   * lender pull the full credit file of every member — including members
   * whose consent does not permit third-party sharing.
   */
  const ownership = fs.readFileSync(path.join(ROOT, 'src/utils/ownership.js'), 'utf8');
  const start = ownership.indexOf('async function partnerMaySeeFarmer(');
  const body = ownership.slice(start, ownership.indexOf('\n}\n', start));
  assert.doesNotMatch(body, /cooperative_id/, 'membership must not confer visibility');
  assert.match(body, /partnerCanSee\(sb, partnerId, 'farmer', farmerId\)/);
});

test('being granted a cooperative does not list its farmers', () => {
  const start = partnerController.indexOf('async function browseCooperativeFarmers(');
  const body = partnerController.slice(start, partnerController.indexOf('\n}\n', start));
  assert.match(body, /scope\.cooperativeIds\.has/, 'the cooperative itself must be visible');
  assert.match(body, /\.in\('id', \[\.\.\.scope\.farmerIds\]\)/, 'and each farmer separately');
});

// ───────────────────────────────────────── the decision path

const controller = fs.readFileSync(path.join(ROOT, 'src/controllers/dataAccess.controller.js'), 'utf8');

test('an approval must name the records it approves', () => {
  // An approval that could mean "everything matching the request" would
  // reinstate browsing through the back door.
  assert.match(controller, /entityIds\.length === 0/);
  assert.match(controller, /An approval grants named records/);
});

test('a grant checks consent before disclosing', () => {
  const service = fs.readFileSync(path.join(ROOT, 'src/services/partner-access/index.js'), 'utf8');
  const start = service.indexOf('async function grantRecords(');
  const body = service.slice(start, service.indexOf('\n}\n', start));
  assert.match(body, /sharingConsentFor\(/, 'farmers must be consent-checked');
  assert.match(body, /allowsThirdPartySharing\(/, 'cooperatives must be consent-checked');
});

test("a farmer's cooperative can veto sharing", () => {
  // A farmer cannot grant what their cooperative refused — the
  // cooperative's agreement governs its members' data too.
  const service = fs.readFileSync(path.join(ROOT, 'src/services/partner-access/index.js'), 'utf8');
  const start = service.indexOf('async function sharingConsentFor(');
  const body = service.slice(start, service.indexOf('\n}\n', start));
  assert.match(body, /cooperative_id/);
  assert.match(body, /cooperative has not consented/);
});

test('a revoke that matched nothing is reported, not assumed', () => {
  // supabase-js reports no error when an UPDATE matches zero rows, so
  // "revoked" would otherwise be a claim with no evidence behind it.
  const service = fs.readFileSync(path.join(ROOT, 'src/services/partner-access/index.js'), 'utf8');
  const start = service.indexOf('async function revokeGrant(');
  const body = service.slice(start, service.indexOf('\n}\n', start));
  assert.match(body, /\.select\('id'\)/);
  assert.match(body, /return \(data \|\| \[\]\)\.length > 0/);
});

test('candidates come back with their ineligible records, not without them', () => {
  // An administrator shown 4 of 9 cooperatives with no explanation cannot
  // tell a short list from a filtered one. A cooperative that has refused
  // sharing is SHOWN, with the reason — otherwise a meetable request looks
  // unmeetable and nobody can say why.
  const match = fs.readFileSync(path.join(ROOT, 'src/services/partner-access/match.js'), 'utf8');
  assert.match(match, /ineligibleReason/);
  assert.match(controller, /ineligible: match\.cooperatives\.filter/);
});

test('matching a request never reads a farmer-identifying column', () => {
  /*
   * The reported problem: the admin screen showed farmers by name at the
   * request stage, before any decision. The fix is not to hide the names
   * in the UI — it is never to read them.
   *
   * So the matcher's ONLY select against `farmers` is asserted here. A
   * column added to it later is the exact mistake this guards.
   */
  // Comments stripped first: the file's own documentation NAMES the
  // columns it promises not to read, and matching that would be the test
  // grading the prose instead of the code.
  const match = withoutComments(
    fs.readFileSync(path.join(ROOT, 'src/services/partner-access/match.js'), 'utf8'),
  );
  const selects = [...match.matchAll(/from\('farmers'\)\s*\.select\(([^)]*)\)/g)].map((m) => m[1]);
  assert.strictEqual(selects.length, 1, `expected one farmers select, found ${selects.length}`);
  assert.strictEqual(
    selects[0].replace(/['"\s]/g, ''),
    'id,cooperative_id,credit_tier',
    'the matcher reads a farmer column it does not need',
  );

  // Farmer columns are also reached through the embed, which is the
  // easier place to add one without noticing.
  const embeds = [...match.matchAll(/farmers!inner\(([^)]*)\)/g)].map((m) => m[1]);
  assert.ok(embeds.length >= 1, 'the commodity join has gone');
  for (const e of embeds) {
    assert.strictEqual(
      e.replace(/\s/g, ''),
      'id,cooperative_id,credit_tier,state,lga',
      'the embed reads a farmer column it does not need',
    );
  }

  for (const pii of ['full_name', 'phone', 'nin', 'bvn', 'date_of_birth', 'address', 'gps']) {
    assert.ok(!match.includes(pii), `the matcher references ${pii}`);
  }
});

test('the candidates endpoint returns cooperatives and counts, never farmers', () => {
  const start = controller.indexOf('async function requestCandidates(');
  const body = controller.slice(start, controller.indexOf('\nasync function', start + 1));
  assert.ok(start > -1, 'requestCandidates is gone');
  assert.ok(!/farmerCandidates|full_name/.test(body), 'farmer-level candidates are back');
  assert.match(body, /matchCooperatives/, 'the endpoint no longer matches cooperatives');
  assert.match(body, /scope: 'cooperative'/, 'the endpoint no longer declares its scope');
});

test('an approval grants cooperative scope, whatever the stored criteria say', () => {
  /*
   * The ids in a decision body come from the candidates endpoint, which
   * only ever offers cooperatives. Reading the scope back out of the
   * stored criteria meant an older request saved with `scope: 'farmer'`
   * would grant FARMER-scope access to a list of cooperative ids.
   */
  const start = controller.indexOf('async function decideRequest(');
  const body = controller.slice(start, controller.indexOf('\nasync function', start + 1));
  assert.match(body, /const scope = 'cooperative';/, 'the grant scope is derived again');
  assert.doesNotMatch(body, /criteria\?\.scope/, 'the scope is read from the request criteria again');
});

test('a request says how many farmers, of what, at what grade, and where', () => {
  // Without all four an administrator cannot answer it, and the matcher
  // has nothing to match on.
  const v = require('../src/validators/domain');
  const schema = v.createDataRequest;

  const good = {
    purpose: 'Underwriting a maize input loan book for the 2027 season.',
    farmersNeeded: 200,
    commodity: 'Soya Bean',
    grade: 'A',
    states: ['Nasarawa'],
  };
  assert.ok(!schema.validate(good).error, 'a complete request was refused');

  for (const missing of ['farmersNeeded', 'commodity', 'grade', 'states']) {
    const body = { ...good };
    delete body[missing];
    assert.ok(schema.validate(body).error, `a request with no ${missing} was accepted`);
  }

  // `scope` is gone: a partner must not be able to ask for farmer-level
  // candidates and get names in front of an administrator.
  const withScope = schema.validate({ ...good, scope: 'farmer' });
  assert.ok(!withScope.error, 'stripUnknown should drop it rather than fail');
  assert.ok(!('scope' in withScope.value), 'a request can still ask for farmer scope');
});

test('a grade is a floor, so a better farmer still counts', () => {
  const { TIER_ORDER, gradesAtOrAbove } = require('../src/services/partner-access/match');
  assert.ok(TIER_ORDER.A > TIER_ORDER.B, 'A must outrank B');
  assert.ok(TIER_ORDER.B > TIER_ORDER.C && TIER_ORDER.C > TIER_ORDER.D);

  /*
   * The filter runs in the DATABASE now, as a set of acceptable grades,
   * so the behaviour is asserted on that set rather than on the shape of
   * a JavaScript comparison. A request for B must accept an A farmer,
   * who is a better risk, and must not accept a C.
   */
  assert.deepStrictEqual(gradesAtOrAbove('B').sort(), ['A', 'B'],
    'a Grade B request no longer accepts a Grade A farmer');
  assert.deepStrictEqual(gradesAtOrAbove('A').sort(), ['A']);
  assert.deepStrictEqual(gradesAtOrAbove('C').sort(), ['A', 'B', 'C']);
  assert.deepStrictEqual(gradesAtOrAbove('D').sort(), ['A', 'B', 'C', 'D']);

  // No grade asked for: no filter at all, rather than a filter matching
  // nothing — which would silently return zero cooperatives.
  assert.strictEqual(gradesAtOrAbove(null), null);
  assert.strictEqual(gradesAtOrAbove(''), null);
});

test('the matcher filters in the database, not by reading the table', () => {
  /*
   * The first version read every farmer in the requested states and every
   * farm profile growing the commodity ANYWHERE, then intersected them in
   * JavaScript. On real data that is hundreds of sequential pages and a
   * request that times out before it answers — which is what happened.
   *
   * `farm_profiles.farmer_id` references `farmers.id`, so the join and
   * all three filters belong in one query.
   */
  const match = withoutComments(
    fs.readFileSync(path.join(ROOT, 'src/services/partner-access/match.js'), 'utf8'),
  );
  assert.match(match, /farmers!inner\(/, 'the join is no longer pushed to the database');
  assert.match(match, /maxRows: MAX_FARMER_ROWS/, 'the row cap is gone');
  assert.ok(/MAX_FARMER_ROWS = \d+/.test(match), 'MAX_FARMER_ROWS is not defined');

  const cap = Number(match.match(/MAX_FARMER_ROWS = (\d+)/)[1]);
  assert.ok(cap > 0 && cap <= 50000, `the cap is ${cap}, which cannot finish inside a request`);

  // Consent must not be fetched one cooperative at a time.
  assert.ok(!/for \(const coop of coops[\s\S]{0,400}await sharingConsentFor/.test(match),
    'consent is being fetched per cooperative again');
  assert.match(match, /cooperativeConsent\(sb, ids\)/, 'the batched consent lookup is gone');
});

test('a farmer with several plots of the same crop is counted once', () => {
  /*
   * The commodity join returns a row per FARM PROFILE. A farmer with
   * three rice plots would otherwise add three to their cooperative's
   * number, and the total offered to a partner would be plots, not
   * people. Verified live against PostgREST: a cooperative of 70 farmers,
   * ten of them holding two soya plots each, counts 70 — not 80.
   */
  const match = withoutComments(
    fs.readFileSync(path.join(ROOT, 'src/services/partner-access/match.js'), 'utf8'),
  );
  assert.match(match, /byFarmer/, 'the de-duplication map has gone');
  assert.match(match, /!byFarmer\.has\(farmer\.id\)/, 'rows are no longer de-duplicated by farmer');
});

test('coverage counts only what can actually be disclosed', () => {
  const { coverageOf } = require('../src/services/partner-access/match');
  assert.strictEqual(coverageOf(215, 200), 'full');
  assert.strictEqual(coverageOf(200, 200), 'full');
  assert.strictEqual(coverageOf(140, 200), 'partial');
  assert.strictEqual(coverageOf(0, 200), 'none');
  // No number asked for: anything at all is a full answer.
  assert.strictEqual(coverageOf(12, null), 'full');
  assert.strictEqual(coverageOf(0, null), 'none');

  const match = fs.readFileSync(path.join(ROOT, 'src/services/partner-access/match.js'), 'utf8');
  // A request met entirely by cooperatives that refused sharing is NOT met.
  assert.match(match, /filter\(\(c\) => c\.eligible\)[\s\S]{0,120}matchingFarmers/,
    'coverage counts cooperatives that cannot be disclosed');
});

test('an old request made before this flow changed still reads sensibly', () => {
  const { readCriteria } = require('../src/services/partner-access/match');
  // The old shape: { crops: [], minTier, maxRecords }.
  const old = readCriteria({ crops: ['Maize'], minTier: 'B', maxRecords: 50, states: ['Kano'] });
  assert.strictEqual(old.commodity, 'Maize');
  assert.strictEqual(old.grade, 'B');
  assert.strictEqual(old.farmersNeeded, 50);
  assert.deepStrictEqual(old.states, ['Kano']);

  // The new shape wins where both somehow exist.
  const now = readCriteria({ commodity: 'Soya Bean', grade: 'A', farmersNeeded: 200, crops: ['Maize'], minTier: 'C' });
  assert.strictEqual(now.commodity, 'Soya Bean');
  assert.strictEqual(now.grade, 'A');
  assert.strictEqual(now.farmersNeeded, 200);

  // An empty request must not become a request for zero farmers.
  assert.strictEqual(readCriteria({}).farmersNeeded, null);
  assert.strictEqual(readCriteria({}).commodity, null);
});

test('the partner dashboard counts granted records, not the whole platform', () => {
  // The headline counters read `cooperativesInSystem` and `farmersInSystem`
  // — two unfiltered `count: 'exact'` queries over the entire platform,
  // labelled "On the CoopScore network". An institution granted forty
  // farmers was shown 1,248. The browse endpoints were scoped and this was
  // missed, because it is a number rather than a list.
  const src = withoutComments(
    fs.readFileSync(path.join(ROOT, 'src/controllers/dashboard.controller.js'), 'utf8'),
  );
  const start = src.indexOf('async function partnerDashboard(');
  assert.ok(start > -1, 'partnerDashboard is gone — this test needs rewriting');
  const body = src.slice(start, src.indexOf('\n}\n', start));

  assert.doesNotMatch(body, /InSystem/, 'a platform-wide count is back on the partner dashboard');
  for (const table of ['farmers', 'cooperatives']) {
    assert.doesNotMatch(
      body,
      new RegExp(`from\\('${table}'\\)[\\s\\S]{0,120}count: 'exact'`),
      `partnerDashboard counts every row of ${table}`,
    );
  }
  assert.match(body, /partnerVisibleIds\(sb, partnerId\)/, 'the counts must come from the grants');
  assert.match(body, /visible\.farmerIds\.size/);
  assert.match(body, /visible\.cooperativeIds\.size/);
});

/** Comments out first — a `)` or a comma inside one has broken this before. */
function withoutComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}
