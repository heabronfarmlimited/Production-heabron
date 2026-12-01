'use strict';

const { supabaseAdmin } = require('../config/supabase');
const { requestContext } = require('../services/audit/context');
const logger = require('./logger');

/**
 * Records an action to activity_logs.
 *
 * WHAT WAS MISSING
 *
 * The admin feed rendered every row as "login · user". The table held
 * actor_id and actor_role, but no name and no public ID, so a field agent,
 * an administrator and a lender were indistinguishable in the one place
 * anyone looks — and joining to the profile on read fails the moment an
 * account is deleted, which is exactly when the entry matters most.
 *
 * So identity is COPIED onto the row. It is denormalised on purpose: an
 * audit entry has to stay readable after its subject is gone.
 *
 * WHAT ELSE IT NOW CARRIES
 *
 *   before/after  the fields that changed, for the actions where "what did
 *                 they change it to" is the whole question.
 *   reason        required by the caller for the actions that demand one:
 *                 revealing a raw NIN or BVN, voiding a repayment,
 *                 overriding a duplicate flag.
 *   location      city, region, country from the platform's edge headers.
 *
 * Failure stays non-fatal. An audit insert must not turn a successful
 * action into an error — but it is logged at `error`, not `warn`, because a
 * silently missing audit trail is the kind of thing nobody notices until it
 * is needed.
 */
async function logActivity({
  actor,
  action,
  entityType,
  entityId,
  metadata,
  req,
  before = null,
  after = null,
  reason = null,
}) {
  try {
    const sb = supabaseAdmin();
    const ctx = req ? requestContext(req) : {};

    const { error } = await sb.from('activity_logs').insert({
      actor_id: actor?.userId || null,
      actor_role: actor?.role || null,
      // `req.user` carries these on every authenticated request; a caller
      // passing a bare `{ userId, role }` still works, with nulls.
      actor_public_id: actor?.publicId || req?.user?.publicId || null,
      actor_name: actor?.fullName || req?.user?.fullName || null,
      organization_id: actor?.partnerId || req?.user?.partnerId || null,
      action,
      entity_type: entityType,
      entity_id: entityId || null,
      metadata: metadata || null,
      before_values: before,
      after_values: after,
      reason,
      ip_address: ctx.ipAddress || req?.ip || null,
      user_agent: ctx.userAgent || req?.get?.('user-agent') || null,
      city: ctx.city || null,
      region: ctx.region || null,
      country: ctx.country || null,
      // 'edge' from the host's own header, 'geoip' from a lookup against
      // the stored address. A reviewer comparing two sign-ins needs to know
      // which, because they are not equally reliable.
      location_source: ctx.locationSource || null,
      device_type: ctx.deviceType || null,
      // The sign-in log has carried these since 018; the action log did
      // not, so the same device read as "desktop" on one screen and
      // "Windows · Chrome 131" on the other.
      os: ctx.os || null,
      client: ctx.client || null,
    });

    if (error) {
      logger.error({ err: error.message, code: error.code, action }, 'activity log insert failed');
    }
  } catch (err) {
    logger.error({ err: err.message, action }, 'activity log failed');
  }
}

/**
 * The subset of a row worth recording as "before" and "after".
 *
 * A whole-row snapshot of every edit would make activity_logs the largest
 * table in the database and still not answer what changed — the reader has
 * to diff forty identical fields to find the one that moved. This keeps only
 * the keys that differ, so the entry reads as the change itself.
 */
function changedFields(before, after) {
  if (!before || !after) return { before: null, after: null };
  const b = {};
  const a = {};
  for (const key of Object.keys(after)) {
    if (key === 'updated_at') continue; // changes on every write; says nothing
    const was = before[key];
    const now = after[key];
    if (JSON.stringify(was) === JSON.stringify(now)) continue;
    b[key] = was ?? null;
    a[key] = now ?? null;
  }
  return Object.keys(a).length > 0 ? { before: b, after: a } : { before: null, after: null };
}

module.exports = { logActivity, changedFields };
