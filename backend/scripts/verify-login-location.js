#!/usr/bin/env node
'use strict';

/**
 * Where a sign-in came from, and how we know.
 *
 * Run: node --test scripts/verify-login-location.js
 *
 * THREE THINGS THAT WOULD BE QUIET FAILURES
 *
 * An internal address sent to a third party. 10.x and 192.168.x cannot
 * resolve to a city, so a lookup on one buys nothing and ships the shape
 * of a private network to a stranger. The guard has to hold for the
 * IPv4-mapped IPv6 form too, because "::ffff:10.0.0.1" passes a naive
 * "starts with 10." check by not starting with 10.
 *
 * A third party deciding whether anyone can log in. The provider is
 * allowed to be slow, down, or to answer with an HTML error page. Every
 * one of those must come back as "no city", never as a thrown error on
 * the sign-in path.
 *
 * Two rows from one login disagreeing. A sign-in writes to the action log
 * and the sign-in log. If each resolved separately, one could get a city
 * and the other not, and an administrator comparing the two screens would
 * be comparing nonsense. One lookup per request, shared.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');

const SRC = path.join(__dirname, '..', 'src');

/** Loads context.js with a scripted stand-in for the provider call. */
function load({ reply = null, fail = null, enabled = true } = {}) {
  const calls = [];
  const ctxPath = require.resolve(path.join(SRC, 'services', 'audit', 'context.js'));
  const geoPath = require.resolve(path.join(SRC, 'services', 'audit', 'geoip.js'));
  delete require.cache[ctxPath];
  delete require.cache[geoPath];

  const originalLoad = Module._load;
  Module._load = function patched(request, parent, isMain) {
    if (request === 'axios') {
      return {
        get: async (url) => {
          calls.push(url);
          if (fail) throw new Error(fail);
          return { data: reply };
        },
      };
    }
    if (request.endsWith('utils/logger')) {
      return { info() {}, warn() {}, error() {}, debug() {} };
    }
    return originalLoad(request, parent, isMain);
  };

  const prev = process.env.GEOIP_ENABLED;
  process.env.GEOIP_ENABLED = enabled ? 'true' : 'false';
  try {
    const geoip = require(geoPath);
    geoip._resetCache();
    return { ctx: require(ctxPath), geoip, calls };
  } finally {
    Module._load = originalLoad;
    if (prev === undefined) delete process.env.GEOIP_ENABLED;
    else process.env.GEOIP_ENABLED = prev;
    // Deliberately left in require.cache. context.js requires ./geoip
    // lazily, inside the call, long after the loader patch is gone — so
    // evicting it here would hand the test the real module with the real
    // axios, and every assertion about outbound calls would pass by
    // measuring nothing. The next load() evicts both up front.
  }
}

const reqWith = (headers = {}) => ({ headers, ip: null, socket: {} });

/* ── addresses that must never be sent anywhere ────────────────────── */

test('private, loopback and link-local addresses are never looked up', () => {
  const { geoip } = load();
  for (const ip of [
    '10.0.0.4', '127.0.0.1', '192.168.1.20', '172.16.5.5', '172.31.255.1',
    '169.254.10.1', '0.0.0.0', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', '', null,
  ]) {
    assert.equal(geoip.isPrivate(ip), true, `${ip} should be private`);
  }
});

test('an IPv4-mapped IPv6 private address is still private', () => {
  const { geoip } = load();
  assert.equal(geoip.isPrivate('::ffff:10.0.0.1'), true);
  assert.equal(geoip.isPrivate('::ffff:192.168.0.9'), true);
});

test('a public address is not treated as private', () => {
  const { geoip } = load();
  assert.equal(geoip.isPrivate('102.89.33.1'), false);
  assert.equal(geoip.isPrivate('2c0f:fe38::1'), false);
  // 172.32 is outside the 172.16/12 private block and must not be caught.
  assert.equal(geoip.isPrivate('172.32.0.1'), false);
});

test('no outbound call is made for a private address', async () => {
  const { geoip, calls } = load({ reply: { city: 'Nowhere' } });
  assert.equal(await geoip.lookupIp('10.0.0.4'), null);
  assert.equal(calls.length, 0);
});

/* ── the edge header path ──────────────────────────────────────────── */

test('a city from the host is used and no lookup happens', async () => {
  const { ctx, calls } = load({ reply: { city: 'Wrong' } });
  const req = reqWith({
    'x-vercel-ip-city': 'Lagos',
    'x-vercel-ip-country-region': 'LA',
    'x-vercel-ip-country': 'NG',
    'x-forwarded-for': '102.89.33.1',
  });
  const out = await ctx.resolveLocation(req);
  assert.equal(out.city, 'Lagos');
  assert.equal(out.locationSource, 'edge');
  assert.equal(calls.length, 0, 'the edge answered; nothing should be fetched');
});

test('a percent-encoded city from the host is decoded', async () => {
  const { ctx } = load();
  const out = await ctx.resolveLocation(reqWith({ 'x-vercel-ip-city': 'Port%20Harcourt' }));
  assert.equal(out.city, 'Port Harcourt');
});

test('a country on its own is not enough and the lookup still runs', async () => {
  // This is the Vercel plan that forwards cf/country but no city. Stopping
  // at "NG" would put the same value on every row and answer nothing.
  const { ctx, calls } = load({ reply: { success: true, city: 'Abuja', region: 'FCT', country_code: 'NG' } });
  const out = await ctx.resolveLocation(
    reqWith({ 'x-vercel-ip-country': 'NG', 'x-forwarded-for': '102.89.33.1' })
  );
  assert.equal(out.city, 'Abuja');
  assert.equal(out.locationSource, 'geoip');
  assert.equal(calls.length, 1);
});

/* ── the fallback ──────────────────────────────────────────────────── */

test('with no headers at all, the address is resolved and marked as geoip', async () => {
  const { ctx } = load({ reply: { success: true, city: 'Kano', region: 'KN', country_code: 'NG' } });
  const out = await ctx.resolveLocation(reqWith({ 'x-forwarded-for': '102.89.33.1' }));
  assert.deepEqual(out, { city: 'Kano', region: 'KN', country: 'NG', locationSource: 'geoip' });
});

test('the first address in an x-forwarded-for chain is the one resolved', async () => {
  const { ctx, calls } = load({ reply: { success: true, city: 'Kano' } });
  await ctx.resolveLocation(reqWith({ 'x-forwarded-for': '102.89.33.1, 10.0.0.1, 10.0.0.2' }));
  assert.ok(calls[0].includes('102.89.33.1'), calls[0]);
});

test('a provider that reports failure yields no location, not a fake one', async () => {
  // The dangerous shape is a 200 that says it failed and still carries
  // location-looking fields. Reading those would stamp "Unknown, ZZ" onto
  // an audit row as if it were an answer.
  const { ctx } = load({
    reply: { success: false, message: 'Invalid IP address', city: 'Unknown', country_code: 'ZZ' },
  });
  const out = await ctx.resolveLocation(reqWith({ 'x-forwarded-for': '102.89.33.1' }));
  assert.equal(out.city, null);
  assert.equal(out.locationSource, null);

  // ip-api.com words the same thing differently.
  const alt = load({ reply: { status: 'fail', message: 'reserved range', city: 'Unknown' } });
  const out2 = await alt.ctx.resolveLocation(reqWith({ 'x-forwarded-for': '102.89.33.2' }));
  assert.equal(out2.city, null);
});

test('a provider that throws does not break the sign-in', async () => {
  const { ctx } = load({ fail: 'ETIMEDOUT' });
  const out = await ctx.resolveLocation(reqWith({ 'x-forwarded-for': '102.89.33.1' }));
  assert.equal(out.city, null);
  assert.equal(out.locationSource, null);
});

test('an HTML error page is not parsed into a location', async () => {
  const { ctx } = load({ reply: '<html>502 Bad Gateway</html>' });
  const out = await ctx.resolveLocation(reqWith({ 'x-forwarded-for': '102.89.33.1' }));
  assert.equal(out.city, null);
});

test('GEOIP_ENABLED=false stops every outbound call', async () => {
  const { ctx, calls } = load({ reply: { city: 'Kano' }, enabled: false });
  const out = await ctx.resolveLocation(reqWith({ 'x-forwarded-for': '102.89.33.1' }));
  assert.equal(out.city, null);
  assert.equal(calls.length, 0);
});

/* ── one lookup per request, one per address ───────────────────────── */

test('two writers on one request share a single lookup and the same answer', async () => {
  const { ctx, calls } = load({ reply: { success: true, city: 'Kano', country_code: 'NG' } });
  const req = reqWith({ 'x-forwarded-for': '102.89.33.1' });
  const [a, b] = await Promise.all([ctx.resolveLocation(req), ctx.resolveLocation(req)]);
  assert.deepEqual(a, b);
  assert.equal(calls.length, 1, 'a racing pair must not fetch twice');
  // And a later synchronous read sees the same thing.
  assert.equal(ctx.requestContext(req).city, 'Kano');
  assert.equal(ctx.requestContext(req).locationSource, 'geoip');
});

test('a repeated address is answered from cache', async () => {
  const { ctx, calls } = load({ reply: { success: true, city: 'Kano' } });
  await ctx.resolveLocation(reqWith({ 'x-forwarded-for': '102.89.33.1' }));
  await ctx.resolveLocation(reqWith({ 'x-forwarded-for': '102.89.33.1' }));
  assert.equal(calls.length, 1);
});

test('a failed lookup is cached too, so one outage is not one call per login', async () => {
  const { ctx, calls } = load({ fail: 'ECONNREFUSED' });
  await ctx.resolveLocation(reqWith({ 'x-forwarded-for': '102.89.33.1' }));
  await ctx.resolveLocation(reqWith({ 'x-forwarded-for': '102.89.33.1' }));
  assert.equal(calls.length, 1);
});

/* ── the device read still works ───────────────────────────────────── */

test('the audit context still reports device, os and client', () => {
  const { ctx } = load();
  const out = ctx.requestContext(
    reqWith({
      'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    })
  );
  assert.equal(out.deviceType, 'desktop');
  assert.equal(out.os, 'Windows');
  assert.equal(out.client, 'Chrome 131');
});

test('a phone is reported as mobile, which is what the review asks for', () => {
  const { ctx } = load();
  const out = ctx.requestContext(
    reqWith({ 'user-agent': 'Mozilla/5.0 (Linux; Android 14; Infinix X6831) Chrome/120.0.0.0 Mobile Safari/537.36' })
  );
  assert.equal(out.deviceType, 'mobile');
  assert.equal(out.os, 'Android');
});

test('with no request at all, nothing is invented', async () => {
  const { ctx } = load();
  const out = await ctx.resolveLocation(null);
  assert.deepEqual(out, { city: null, region: null, country: null, locationSource: null });
});
