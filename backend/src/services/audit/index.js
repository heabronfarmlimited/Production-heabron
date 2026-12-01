'use strict';

/**
 * Recording authentication events.
 *
 * The one that matters most is the one that was never recorded at all: a
 * FAILED login. Someone trying passwords against an administrator's account
 * currently leaves no trace anywhere in this system. A failure often has no
 * account to attribute it to either — the address may not be registered —
 * which is exactly why it cannot be squeezed into a table whose actor is a
 * foreign key to a real user.
 *
 * Two rules this module keeps:
 *
 *   1. Recording never breaks the thing it is recording. An audit insert
 *      that throws must not turn a successful sign-in into a 500, so every
 *      write here is caught and logged. The exception is deliberate and
 *      narrow — see `recordAuthEvent`.
 *
 *   2. Identity is copied, not referenced. The public ID, name, role and
 *      organisation are written onto the row, because an audit entry that
 *      renders as "user" once the account is deleted has failed at the one
 *      job it had.
 */

const { supabaseAdmin } = require('../../config/supabase');
const logger = require('../../utils/logger');
const { requestContext, resolveLocation } = require('./context');

/**
 * Writes one authentication event.
 *
 * `await`ed by callers rather than fired and forgotten: this runs on Vercel,
 * where the lambda is frozen the moment the response is sent, and an
 * un-awaited insert is simply discarded. A background write here would mean
 * the audit log quietly missing exactly the events that happen under load.
 */
async function recordAuthEvent({
  event,
  succeeded,
  req,
  user = null,
  email = null,
  reason = null,
  organization = null,
}) {
  try {
    const sb = supabaseAdmin();
    // Resolved before the context is read so that a host which forwards no
    // city still produces a located row. Cached on the request, so the
    // action-log row written by the same sign-in agrees with this one.
    await resolveLocation(req);
    const ctx = requestContext(req);

    const { error } = await sb.from('auth_events').insert({
      event,
      succeeded,
      user_id: user?.userId || user?.user_id || null,
      public_id: user?.publicId || user?.public_id || null,
      full_name: user?.fullName || user?.full_name || null,
      role: user?.role || null,
      // Lower-cased so "Ada@X.com" and "ada@x.com" group together when
      // counting failures against one address — otherwise alternating case
      // is enough to stay under any threshold.
      email: email ? String(email).toLowerCase().trim() : null,
      reason,
      organization_id: organization?.id || null,
      organization_name: organization?.name || null,
      organization_type: organization?.type || null,
      ip_address: ctx.ipAddress,
      city: ctx.city,
      region: ctx.region,
      country: ctx.country,
      location_source: ctx.locationSource || null,
      device_type: ctx.deviceType,
      os: ctx.os,
      client: ctx.client,
      user_agent: ctx.userAgent,
    });

    if (error) {
      logger.error({ err: error.message, code: error.code, event }, 'auth event insert failed');
    }
  } catch (err) {
    // Never rethrown. A sign-in that works must not fail because the audit
    // table is unavailable; the log line is how that becomes visible.
    logger.error({ err: err.message, event }, 'auth event could not be recorded');
  }
}

/**
 * Signals worth a second look, computed from the events themselves.
 *
 * Deliberately descriptive rather than a verdict. "Six failures in ten
 * minutes" is a fact an administrator can act on; "suspicious: true" is an
 * opinion they cannot check, and one that goes stale the first time a
 * legitimate user forgets their password on a Monday morning.
 */
const SUSPICION = Object.freeze({
  /** Failures against one address within the window before it is flagged. */
  FAILURE_BURST: 5,
  FAILURE_WINDOW_MINUTES: 15,
});

/**
 * Annotates a page of auth events with the flags that apply to each.
 *
 * Computed over the page handed in rather than queried per row: one request
 * for a hundred rows must not become a hundred-and-one queries.
 */
function flagEvents(events, { knownCountriesByUser = new Map() } = {}) {
  const failuresByEmail = new Map();
  const windowMs = SUSPICION.FAILURE_WINDOW_MINUTES * 60 * 1000;

  // Oldest first so a burst is counted in the order it happened.
  const ordered = [...events].sort(
    (a, b) => new Date(a.created_at) - new Date(b.created_at)
  );

  const flagsById = new Map();

  for (const event of ordered) {
    const flags = [];
    const at = new Date(event.created_at).getTime();

    if (!event.succeeded && event.email) {
      const prior = (failuresByEmail.get(event.email) || []).filter((t) => at - t <= windowMs);
      prior.push(at);
      failuresByEmail.set(event.email, prior);
      if (prior.length >= SUSPICION.FAILURE_BURST) {
        flags.push({
          kind: 'failure_burst',
          detail: `${prior.length} failed attempts in ${SUSPICION.FAILURE_WINDOW_MINUTES} minutes`,
        });
      }
    }

    if (event.succeeded && event.user_id && event.country) {
      const known = knownCountriesByUser.get(event.user_id);
      if (known && known.size > 0 && !known.has(event.country)) {
        flags.push({
          kind: 'new_country',
          detail: `First sign-in from ${event.country} (previously ${[...known].join(', ')})`,
        });
      }
    }

    if (flags.length > 0) flagsById.set(event.id, flags);
  }

  return events.map((e) => ({ ...e, flags: flagsById.get(e.id) || [] }));
}

module.exports = { recordAuthEvent, flagEvents, SUSPICION };
