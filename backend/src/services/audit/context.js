'use strict';

/**
 * Where a request came from and what it came from.
 *
 * LOCATION
 *
 * Derived from headers the hosting platform already sets, not from a geo-IP
 * service. Vercel resolves the client's location at the edge and passes it
 * as `x-vercel-ip-*`; Cloudflare sets `cf-ipcountry`. Reading those costs
 * nothing, needs no API key, no monthly database download and no outbound
 * call on the hot path of every login.
 *
 * When neither is present — a local machine, another host — the fields are
 * null. Null is the correct answer there. Guessing a location from an IP
 * range we have not looked up would put a city on an audit row that nobody
 * could stand behind, and an audit row that might be wrong is worse than a
 * blank one.
 *
 * DEVICE
 *
 * A deliberately coarse user-agent read: device class, OS family, client.
 * Audit review asks "was this the same kind of device from the same place",
 * not "which Chrome point release". A full UA parser is a dependency that
 * needs updating forever to answer a question nobody is asking.
 */

/** Header names, in the order they are trusted. */
const IP_HEADERS = [
  'x-vercel-forwarded-for',
  'cf-connecting-ip',
  'x-real-ip',
  'x-forwarded-for',
];

/**
 * The client's IP.
 *
 * `x-forwarded-for` is a chain — "client, proxy1, proxy2" — and the client
 * is the FIRST entry. Taking the last would record the proxy's address on
 * every row and make every request appear to come from one place.
 */
function clientIp(req) {
  for (const header of IP_HEADERS) {
    const value = req.headers?.[header];
    if (!value) continue;
    const first = String(value).split(',')[0].trim();
    if (first) return first;
  }
  return req.ip || req.socket?.remoteAddress || null;
}

/** City, region and country, or nulls. */
function approximateLocation(req) {
  const h = req.headers || {};
  const decode = (value) => {
    if (!value) return null;
    // Vercel percent-encodes these, so "Port%20Harcourt" arrives for a city
    // whose name has a space — and would otherwise be stored that way.
    try {
      return decodeURIComponent(String(value)) || null;
    } catch {
      return String(value) || null;
    }
  };

  return {
    city: decode(h['x-vercel-ip-city']),
    region: decode(h['x-vercel-ip-country-region']),
    country: decode(h['x-vercel-ip-country'] || h['cf-ipcountry']),
  };
}

/** A short, readable description of the client. */
function deviceFrom(userAgent) {
  const ua = String(userAgent || '');
  if (!ua) return { deviceType: 'unknown', os: null, client: null };

  // The mobile app identifies itself, so it is checked before the generic
  // patterns — Expo's user agent also contains "Android" or "iPhone" and
  // would otherwise be reported as a mobile browser.
  const app = /Heabron[/ ]?([\d.]+)?/i.exec(ua);

  const os =
    (/Windows NT ([\d.]+)/i.test(ua) && 'Windows') ||
    (/iPhone OS ([\d_]+)|iOS/i.test(ua) && 'iOS') ||
    (/Mac OS X/i.test(ua) && 'macOS') ||
    (/Android ([\d.]+)/i.test(ua) && 'Android') ||
    (/Linux/i.test(ua) && 'Linux') ||
    null;

  const deviceType = /iPad|Tablet/i.test(ua)
    ? 'tablet'
    : /Mobi|Android|iPhone/i.test(ua)
      ? 'mobile'
      : os
        ? 'desktop'
        : 'unknown';

  let client = null;
  if (app) {
    client = app[1] ? `Heabron app ${app[1]}` : 'Heabron app';
  } else {
    // Order matters: Edge's UA contains "Chrome" and "Safari", and Chrome's
    // contains "Safari". Most specific first, or every browser is Safari.
    const browser =
      /Edg\/([\d.]+)/i.exec(ua) ||
      /OPR\/([\d.]+)/i.exec(ua) ||
      /Firefox\/([\d.]+)/i.exec(ua) ||
      /Chrome\/([\d.]+)/i.exec(ua) ||
      /Version\/([\d.]+).*Safari/i.exec(ua);
    if (browser) {
      const name = /Edg\//i.test(browser[0])
        ? 'Edge'
        : /OPR\//i.test(browser[0])
          ? 'Opera'
          : /Firefox/i.test(browser[0])
            ? 'Firefox'
            : /Chrome/i.test(browser[0])
              ? 'Chrome'
              : 'Safari';
      client = `${name} ${browser[1].split('.')[0]}`;
    }
  }

  return { deviceType, os, client };
}

/** Everything an audit row needs about the request, in one call. */
function requestContext(req) {
  const userAgent = req?.headers?.['user-agent'] || null;
  const edge = approximateLocation(req);
  // A location already resolved for this request wins: `resolveLocation`
  // may have filled in a city the headers did not carry, and two writes in
  // the same request must not disagree about where it came from.
  const resolved = req?._resolvedLocation || null;
  const location = resolved || {
    ...edge,
    locationSource: edge.city || edge.region || edge.country ? 'edge' : null,
  };
  return {
    ipAddress: clientIp(req),
    userAgent,
    ...location,
    ...deviceFrom(userAgent),
  };
}

/**
 * The location for this request, looking one step further than the headers.
 *
 * Async, and therefore separate from `requestContext`, which stays
 * synchronous because seventy-odd call sites use it and none of them
 * should start awaiting a third party.
 *
 * Called once per sign-in, before the audit writes. The result is cached on
 * the request, so the two rows a login produces — one in the action log,
 * one in the sign-in log — carry the same city and the same source.
 *
 * The edge answer is preferred whenever it includes a city. A country on
 * its own is not enough: "NG" on every row cannot distinguish a Lagos
 * account signing in from Abuja, which is the question being asked.
 */
async function computeLocation(req) {
  const edge = approximateLocation(req);
  const fromEdge = {
    ...edge,
    locationSource: edge.city || edge.region || edge.country ? 'edge' : null,
  };
  if (edge.city) return fromEdge;

  const { lookupIp } = require('./geoip');
  const found = await lookupIp(clientIp(req));
  // Taken whole rather than merged with the edge country: a city from one
  // source sitting beside a country from another can contradict itself,
  // and an audit row that contradicts itself is worse than a sparse one.
  if (found && (found.city || found.region)) {
    return { ...found, locationSource: 'geoip' };
  }
  return fromEdge;
}

function resolveLocation(req) {
  if (!req) {
    return Promise.resolve({ city: null, region: null, country: null, locationSource: null });
  }
  if (req._resolvedLocation) return Promise.resolve(req._resolvedLocation);
  // The in-flight promise is stashed synchronously, before anything is
  // awaited. Two writers racing on the same request then share one lookup
  // and cannot assign conflicting answers over each other.
  if (!req._resolvingLocation) {
    req._resolvingLocation = computeLocation(req).then((result) => {
      req._resolvedLocation = result;
      return result;
    });
  }
  return req._resolvingLocation;
}

module.exports = {
  clientIp,
  approximateLocation,
  deviceFrom,
  requestContext,
  resolveLocation,
};
