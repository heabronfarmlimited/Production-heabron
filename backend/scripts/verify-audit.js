#!/usr/bin/env node
'use strict';

/**
 * The audit trail — pinned.
 *
 * Run: node scripts/verify-audit.js
 *
 * The gap being closed is an absence, and absences are the hardest thing to
 * keep closed: nothing fails when a failed login stops being recorded. The
 * page still loads, the sign-in still works, and the row simply is not
 * there. So most of these assertions are about the recording happening at
 * all, and about it happening on the paths where it is easy to forget —
 * the error branches.
 */

process.env.IDENTITY_HASH_PEPPER = process.env.IDENTITY_HASH_PEPPER || 'test-pepper';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const { clientIp, approximateLocation, deviceFrom, requestContext } = require(
  path.join(ROOT, 'src/services/audit/context')
);
const { flagEvents, SUSPICION } = require(path.join(ROOT, 'src/services/audit'));
const { changedFields } = require(path.join(ROOT, 'src/utils/activity'));

const reqWith = (headers) => ({ headers, ip: '10.0.0.1' });

// ───────────────────────────────────────── where the request came from

test('the client IP is the first entry in the chain, not the last', () => {
  // x-forwarded-for is "client, proxy1, proxy2". Taking the last records
  // the proxy on every row and makes every request look like one place.
  assert.equal(
    clientIp(reqWith({ 'x-forwarded-for': '102.89.1.1, 10.1.2.3, 172.16.0.9' })),
    '102.89.1.1'
  );
});

test('platform headers are preferred over the generic chain', () => {
  const req = reqWith({
    'x-forwarded-for': '10.1.2.3',
    'cf-connecting-ip': '102.89.1.1',
  });
  assert.equal(clientIp(req), '102.89.1.1');
});

test('no headers falls back to the socket, not to a guess', () => {
  assert.equal(clientIp(reqWith({})), '10.0.0.1');
  assert.equal(clientIp({ headers: {} }), null);
});

test('a percent-encoded city is decoded', () => {
  // Vercel sends "Port%20Harcourt". Stored raw, every audit row for that
  // city reads wrong for the life of the table.
  const loc = approximateLocation(reqWith({ 'x-vercel-ip-city': 'Port%20Harcourt' }));
  assert.equal(loc.city, 'Port Harcourt');
});

test('a malformed encoding does not throw', () => {
  // decodeURIComponent('%E0%A4%A') raises URIError, and an audit helper that
  // throws takes the sign-in down with it.
  assert.doesNotThrow(() => approximateLocation(reqWith({ 'x-vercel-ip-city': '%E0%A4%A' })));
});

test('no location headers means null, not an invented place', () => {
  const loc = approximateLocation(reqWith({}));
  assert.deepEqual(loc, { city: null, region: null, country: null });
});

test('Cloudflare country is read when Vercel is absent', () => {
  assert.equal(approximateLocation(reqWith({ 'cf-ipcountry': 'NG' })).country, 'NG');
});

// ───────────────────────────────────────── what it came from

test('the mobile app is identified as the app, not as a browser', () => {
  // Expo's user agent also contains "Android", so a generic check reports
  // the field app as Chrome on Android.
  const d = deviceFrom('Heabron/1.0.0 (Android 14; SM-A057F) okhttp/4.12');
  assert.equal(d.client, 'Heabron app 1.0.0');
  assert.equal(d.os, 'Android');
  assert.equal(d.deviceType, 'mobile');
});

test('browsers are told apart, most specific first', () => {
  // Edge's UA contains "Chrome" and "Safari"; Chrome's contains "Safari".
  // Checked in the wrong order, every browser is Safari.
  const cases = [
    ['Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0', 'Edge 131'],
    ['Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'Chrome 131'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15', 'Safari 17'],
    ['Mozilla/5.0 (Windows NT 10.0; rv:121.0) Gecko/20100101 Firefox/121.0', 'Firefox 121'],
  ];
  for (const [ua, expected] of cases) {
    assert.equal(deviceFrom(ua).client, expected, ua.slice(0, 40));
  }
});

test('device class is read from the agent', () => {
  assert.equal(deviceFrom('Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X)').deviceType, 'mobile');
  assert.equal(deviceFrom('Mozilla/5.0 (iPad; CPU OS 17_1 like Mac OS X)').deviceType, 'tablet');
  assert.equal(deviceFrom('Mozilla/5.0 (Windows NT 10.0) Chrome/131.0.0.0').deviceType, 'desktop');
  assert.equal(deviceFrom('').deviceType, 'unknown');
  assert.equal(deviceFrom(null).deviceType, 'unknown');
});

test('requestContext returns every field an audit row needs', () => {
  const ctx = requestContext(
    reqWith({
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0.0.0 Safari/537.36',
      'x-vercel-ip-city': 'Lagos',
      'x-vercel-ip-country': 'NG',
      'x-forwarded-for': '102.89.1.1',
    })
  );
  assert.equal(ctx.ipAddress, '102.89.1.1');
  assert.equal(ctx.city, 'Lagos');
  assert.equal(ctx.country, 'NG');
  assert.equal(ctx.deviceType, 'desktop');
  assert.equal(ctx.client, 'Chrome 131');
});

// ───────────────────────────────────────── the flags

const at = (minutesAgo) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

test('a burst of failures against one address is flagged', () => {
  const events = Array.from({ length: SUSPICION.FAILURE_BURST }, (_, i) => ({
    id: `e${i}`,
    email: 'admin@heabron.com',
    succeeded: false,
    created_at: at(10 - i),
  }));
  const flagged = flagEvents(events);
  const last = flagged[flagged.length - 1];
  assert.ok(last.flags.some((f) => f.kind === 'failure_burst'), 'the burst must be flagged');
});

test('failures spread over hours are not a burst', () => {
  const events = Array.from({ length: 6 }, (_, i) => ({
    id: `e${i}`,
    email: 'ada@heabron.com',
    succeeded: false,
    created_at: at(i * 60),
  }));
  assert.equal(
    flagEvents(events).some((e) => e.flags.some((f) => f.kind === 'failure_burst')),
    false,
    'a forgetful user over a day is not an attack'
  );
});

test('failures against different addresses do not add up', () => {
  const events = Array.from({ length: 6 }, (_, i) => ({
    id: `e${i}`,
    email: `user${i}@heabron.com`,
    succeeded: false,
    created_at: at(1),
  }));
  assert.equal(flagEvents(events).some((e) => e.flags.length > 0), false);
});

test('a first sign-in from a new country is flagged', () => {
  const known = new Map([['u1', new Set(['NG'])]]);
  const flagged = flagEvents(
    [{ id: 'e1', user_id: 'u1', succeeded: true, country: 'RU', created_at: at(1) }],
    { knownCountriesByUser: known }
  );
  assert.ok(flagged[0].flags.some((f) => f.kind === 'new_country'));
});

test('a familiar country is not flagged', () => {
  const known = new Map([['u1', new Set(['NG'])]]);
  const flagged = flagEvents(
    [{ id: 'e1', user_id: 'u1', succeeded: true, country: 'NG', created_at: at(1) }],
    { knownCountriesByUser: known }
  );
  assert.deepEqual(flagged[0].flags, []);
});

test("a user's very first sign-in is not flagged as a new country", () => {
  // With no history, everywhere is new. Flagging every first login would
  // make the flag worthless on day one.
  const flagged = flagEvents(
    [{ id: 'e1', user_id: 'u1', succeeded: true, country: 'NG', created_at: at(1) }],
    { knownCountriesByUser: new Map() }
  );
  assert.deepEqual(flagged[0].flags, []);
});

test('flagging preserves the order it was given', () => {
  // The page is sorted newest-first for display; the burst detector sorts
  // oldest-first internally. If that leaked out, the feed would be upside
  // down.
  const events = [
    { id: 'new', email: 'a@b.c', succeeded: false, created_at: at(1) },
    { id: 'old', email: 'a@b.c', succeeded: false, created_at: at(99) },
  ];
  assert.deepEqual(flagEvents(events).map((e) => e.id), ['new', 'old']);
});

// ───────────────────────────────────────── before / after

test('only the fields that changed are recorded', () => {
  const { before, after } = changedFields(
    { full_name: 'Ada', phone: '0803', state: 'Benue' },
    { full_name: 'Ada Nwosu', phone: '0803', state: 'Benue' }
  );
  assert.deepEqual(before, { full_name: 'Ada' });
  assert.deepEqual(after, { full_name: 'Ada Nwosu' });
});

test('updated_at alone is not a change', () => {
  // It moves on every write and says nothing, so recording it would put a
  // meaningless entry in the log for every save.
  const { before, after } = changedFields(
    { full_name: 'Ada', updated_at: '2026-01-01' },
    { full_name: 'Ada', updated_at: '2026-02-02' }
  );
  assert.equal(before, null);
  assert.equal(after, null);
});

test('a cleared field is recorded as cleared, not as absent', () => {
  const { before, after } = changedFields({ phone: '0803' }, { phone: null });
  assert.deepEqual(before, { phone: '0803' });
  assert.deepEqual(after, { phone: null });
});

// ───────────────────────────────────────── the call sites

const auth = fs.readFileSync(path.join(ROOT, 'src/controllers/auth.controller.js'), 'utf8');

test('a failed login is recorded', () => {
  /**
   * The whole point. Nothing anywhere recorded this before, so somebody
   * trying passwords against an administrator's account left no trace.
   * Asserted against source because a service test passes just as happily
   * when nothing calls the service.
   */
  const start = auth.indexOf('async function login(');
  const body = auth.slice(start, auth.indexOf('async function finishLogin('));
  assert.match(body, /recordAuthEvent\(/, 'the failure branch must record');
  assert.match(body, /event: 'login_failure'/);
  // The real provider reason goes to the log, not to the caller.
  assert.match(body, /reason: error\.message/);
});

test('the vague response to the caller is kept', () => {
  // Telling an attacker which half they got right is what the vague message
  // exists to prevent; the real reason belongs in the audit row only.
  assert.match(auth, /unauthorized\(res, 'Invalid email or password'\)/);
});

test('a successful login is recorded with its identity', () => {
  const start = auth.indexOf('async function finishLogin(');
  const body = auth.slice(start, auth.indexOf('\n}\n', start));
  assert.match(body, /event: 'login_success'/);
  assert.match(body, /publicId: profile\.public_id/);
});

test('auth events are awaited, not fired and forgotten', () => {
  // On Vercel the lambda is frozen the moment the response is sent, so an
  // un-awaited insert is discarded — and the events lost would be the ones
  // that happen under load.
  const calls = auth.match(/recordAuthEvent\(/g) || [];
  const awaited = auth.match(/await recordAuthEvent\(/g) || [];
  assert.equal(calls.length, awaited.length, 'every recordAuthEvent call must be awaited');
  assert.ok(calls.length >= 4, 'login success, login failure, logout and password change');
});

test('the session carries the public ID, read fresh', () => {
  // Not from the token: the token is not reissued when an account is
  // approved, so a user who signed in before their ID existed would be
  // audited as null until their next login.
  const mw = fs.readFileSync(path.join(ROOT, 'src/middleware/auth.js'), 'utf8');
  assert.match(mw, /select\('user_id, full_name, email, status, public_id'\)/);
  assert.match(mw, /publicId: profile\.public_id/);
});

test('activity rows copy identity rather than referencing it', () => {
  // A join to a deleted account renders "user" — which is what the feed
  // showed, and exactly when the entry matters most.
  const activity = fs.readFileSync(path.join(ROOT, 'src/utils/activity.js'), 'utf8');
  assert.match(activity, /actor_public_id:/);
  assert.match(activity, /actor_name:/);
});

test('a failed audit insert is logged at error, not swallowed', () => {
  const activity = fs.readFileSync(path.join(ROOT, 'src/utils/activity.js'), 'utf8');
  assert.match(activity, /logger\.error\(/);
  assert.doesNotMatch(activity, /logger\.warn\(\{ err \}, 'activity log failed'\)/);
});

test('the append-only triggers are in the migration', () => {
  // Enforced in the database, because the API uses the service-role key and
  // bypasses RLS — a policy would not have held.
  const sql = fs.readFileSync(path.join(ROOT, 'migrations/018_audit_trail.sql'), 'utf8');
  assert.match(sql, /BEFORE UPDATE OR DELETE ON public\.auth_events/);
  assert.match(sql, /BEFORE UPDATE OR DELETE ON public\.activity_logs/);
  assert.match(sql, /RAISE\s+EXCEPTION/);
});

test('a failed login has no user to point at, and the column allows it', () => {
  const sql = fs.readFileSync(path.join(ROOT, 'migrations/018_audit_trail.sql'), 'utf8');
  const col = sql.slice(sql.indexOf('user_id      UUID REFERENCES'), sql.indexOf('public_id    TEXT'));
  assert.doesNotMatch(col, /NOT NULL/, 'user_id must stay nullable for unknown-address attempts');
});
