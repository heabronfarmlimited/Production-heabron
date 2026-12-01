'use strict';

/**
 * Turning a stored IP address into a city, when the host will not.
 *
 * WHY THIS EXISTS AT ALL
 *
 * `context.js` reads the location the platform has already worked out at
 * the edge, which is free, instant and authoritative. That is still the
 * first choice and nothing here runs when it answers.
 *
 * It does not always answer. Some Vercel plans forward only the country
 * and not the city; a deployment behind another proxy, or run anywhere
 * else, forwards neither. On those the audit trail shows a blank "From"
 * column on every row forever, which reads as a broken feature rather
 * than as a host that did not say — and the whole point of the column is
 * to catch an account that usually signs in from Lagos signing in from
 * Abuja.
 *
 * WHAT IT COSTS, AND THE LIMITS THAT KEEP IT CHEAP
 *
 *   - It only runs when the edge gave no city. On a host that sets the
 *     headers, this module never makes a single request.
 *   - One lookup per address, cached in process. A field agent signing in
 *     forty times from the same phone costs one call.
 *   - A hard timeout, and failure is always null. Sign-in must not get
 *     slower or start failing because a third party is down. A missing
 *     city is a worse audit row; a failed login is a worse outage.
 *   - Private, loopback and link-local addresses are never sent anywhere.
 *     They cannot resolve to anything, and shipping internal addressing to
 *     a third party for no answer is the kind of leak nobody meant.
 *
 * WHAT IS RECORDED ALONGSIDE IT
 *
 * The caller stores `location_source: 'geoip'`, so an administrator
 * reading a row during a fraud review can tell the host's own answer from
 * a third party's guess. They are not equally good and the row should not
 * pretend they are.
 */

const axios = require('axios');
const logger = require('../../utils/logger');

/** `false` turns the fallback off entirely; anything else leaves it on. */
const ENABLED = String(process.env.GEOIP_ENABLED ?? 'true').toLowerCase() !== 'false';

/** Provider URL. `{ip}` is substituted. Keyless and HTTPS by default. */
const URL_TEMPLATE = process.env.GEOIP_URL || 'https://ipwho.is/{ip}';

const TIMEOUT_MS = Number(process.env.GEOIP_TIMEOUT_MS) || 1200;

/**
 * Entries live for a day and the map is capped.
 *
 * Unbounded, this is a memory leak keyed by attacker-controlled input: a
 * flood of failed logins from spoofed addresses would grow it without
 * limit. The cap is enforced by dropping the oldest insert, which is all
 * a cache this small needs.
 */
const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 5000;
const cache = new Map();

/** Addresses that cannot resolve and must never leave the server. */
function isPrivate(ip) {
  const v = String(ip || '').trim().toLowerCase();
  if (!v) return true;
  if (v === '::1' || v === 'localhost') return true;
  // IPv4-mapped IPv6 ("::ffff:10.0.0.1") hides a private v4 address behind
  // a v6 prefix, so it is unwrapped before the v4 checks rather than
  // falling through them.
  const unmapped = v.startsWith('::ffff:') ? v.slice(7) : v;
  if (/^(10|127)\./.test(unmapped)) return true;
  if (/^192\.168\./.test(unmapped)) return true;
  if (/^169\.254\./.test(unmapped)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(unmapped)) return true;
  if (/^0\./.test(unmapped)) return true;
  // IPv6 unique-local (fc00::/7) and link-local (fe80::/10).
  if (/^f[cd]/.test(v) || v.startsWith('fe80:')) return true;
  return false;
}

/** Pulls city/region/country out of whatever shape the provider returned. */
function readLocation(body) {
  if (!body || typeof body !== 'object') return null;
  // ipwho.is says so explicitly; most others omit the flag on success.
  if (body.success === false || body.status === 'fail') return null;

  const pick = (...keys) => {
    for (const k of keys) {
      const v = body[k];
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return null;
  };

  const city = pick('city');
  const region = pick('region', 'region_name', 'regionName', 'state');
  const country = pick('country_code', 'countryCode', 'country');

  if (!city && !region && !country) return null;
  return { city, region, country };
}

function cacheGet(ip) {
  const hit = cache.get(ip);
  if (!hit) return undefined;
  if (Date.now() - hit.at > TTL_MS) {
    cache.delete(ip);
    return undefined;
  }
  return hit.value;
}

function cacheSet(ip, value) {
  if (cache.size >= MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(ip, { at: Date.now(), value });
}

/**
 * Resolves one address, or returns null.
 *
 * Null covers every failure — disabled, private, timed out, refused,
 * unparseable — on purpose. A caller deciding what to do about each of
 * those would end up writing a guess into an audit row.
 *
 * A failed lookup is cached as null too, so one unreachable provider does
 * not mean one outbound attempt per login for the next hour.
 */
async function lookupIp(ip) {
  if (!ENABLED || isPrivate(ip)) return null;

  const cached = cacheGet(ip);
  if (cached !== undefined) return cached;

  try {
    const res = await axios.get(URL_TEMPLATE.replace('{ip}', encodeURIComponent(ip)), {
      timeout: TIMEOUT_MS,
      // A provider answering with an HTML error page should be treated as
      // no answer, not parsed hopefully.
      responseType: 'json',
      headers: { accept: 'application/json' },
      validateStatus: (s) => s >= 200 && s < 300,
    });
    const value = readLocation(res.data);
    cacheSet(ip, value);
    return value;
  } catch (err) {
    // `debug`, not `error`: a third party being slow is expected and is
    // not an incident. The missing city is visible on the row itself.
    logger.debug({ err: err.message }, 'geoip lookup failed');
    cacheSet(ip, null);
    return null;
  }
}

/** Test seam — the cache is process-wide and would leak between cases. */
function _resetCache() {
  cache.clear();
}

module.exports = { lookupIp, isPrivate, readLocation, _resetCache, ENABLED };
