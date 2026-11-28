'use strict';

const { supabaseAdmin } = require('../config/supabase');
const { ok, paginated, notFound } = require('../utils/response');
const { parsePagination } = require('../utils/pagination');
// FIXED — this file carried its own copy of `getProfilesForMany` (one of three
// in the codebase, each with a different select list and none checking the
// query error). Shared implementation now; see utils/profiles.js.
const { getProfilesForMany } = require('../utils/profiles');
const { flagEvents } = require('../services/audit');

/**
 * Action events.
 *
 * Rows now carry the actor's name and public ID on themselves, so the feed
 * reads "Ada Nwosu · HB-AD-0007 · Admin" rather than "user". The profile
 * join below is kept as a fallback for rows written before those columns
 * existed — removing it would blank the history rather than improve it.
 */
async function list(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  // NOTE: `actorId`, `action` and `entityType` were being stripped by the
  // route's `validate(v.listQuery, 'query')` because `listQuery` never
  // declared them, so all three admin audit-log filters silently did nothing.
  // Declared in validators/domain.js now.
  const { actorId, action, entityType, startDate, endDate, publicId, role, search } = req.query;

  let q = sb.from('activity_logs').select('*', { count: 'exact' });
  if (actorId) q = q.eq('actor_id', actorId);
  if (publicId) q = q.eq('actor_public_id', publicId);
  if (role) q = q.eq('actor_role', role);
  if (action) q = q.eq('action', action);
  if (entityType) q = q.eq('entity_type', entityType);
  if (startDate) q = q.gte('created_at', startDate);
  if (endDate) q = q.lte('created_at', endDate);
  if (search) q = q.ilike('actor_name', `%${search}%`);
  q = q.order('created_at', { ascending: false }).range(from, to);

  const { data, count, error } = await q;
  if (error) throw error;

  const needsLookup = (data || []).filter((r) => !r.actor_name).map((r) => r.actor_id);
  const profiles = await getProfilesForMany(sb, needsLookup, 'user_id, full_name, email, public_id');

  const enriched = (data || []).map((r) => {
    const fallback = profiles.get(r.actor_id);
    return {
      ...r,
      actor: {
        id: r.actor_id,
        name: r.actor_name || fallback?.full_name || null,
        publicId: r.actor_public_id || fallback?.public_id || null,
        role: r.actor_role || null,
      },
    };
  });

  return paginated(res, enriched, { page, pageSize, total: count || 0 });
}

/**
 * Authentication events, including the ones that failed.
 *
 * Failures are the reason this endpoint exists. Nothing in the platform
 * recorded them before, so repeated attempts against an administrator's
 * account were invisible — there was no screen that could have shown them
 * because there was no row.
 */
async function logins(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  const { publicId, role, event, outcome, country, startDate, endDate, search } = req.query;

  let q = sb.from('auth_events').select('*', { count: 'exact' });
  if (publicId) q = q.eq('public_id', publicId);
  if (role) q = q.eq('role', role);
  if (event) q = q.eq('event', event);
  if (outcome === 'success') q = q.eq('succeeded', true);
  if (outcome === 'failure') q = q.eq('succeeded', false);
  if (country) q = q.eq('country', country);
  if (startDate) q = q.gte('created_at', startDate);
  if (endDate) q = q.lte('created_at', endDate);
  if (search) q = q.ilike('email', `%${search.toLowerCase()}%`);
  q = q.order('created_at', { ascending: false }).range(from, to);

  const { data, count, error } = await q;
  if (error) throw error;

  const events = data || [];

  /**
   * Countries each of these users has signed in from before, so "first
   * sign-in from X" can be told from "signs in from X every day".
   *
   * One extra query for the whole page rather than one per row. Scoped to
   * the users actually on the page, and to successes, because a failed
   * attempt from a new country does not establish that country as known.
   */
  const userIds = [...new Set(events.map((e) => e.user_id).filter(Boolean))];
  const knownCountriesByUser = new Map();
  if (userIds.length > 0) {
    const { data: history, error: histErr } = await sb
      .from('auth_events')
      .select('user_id, country')
      .in('user_id', userIds)
      .eq('succeeded', true)
      .not('country', 'is', null)
      .limit(5000);
    if (histErr) throw histErr;
    for (const row of history || []) {
      const set = knownCountriesByUser.get(row.user_id) || new Set();
      set.add(row.country);
      knownCountriesByUser.set(row.user_id, set);
    }
  }

  return paginated(res, flagEvents(events, { knownCountriesByUser }), {
    page,
    pageSize,
    total: count || 0,
  });
}

/**
 * One person's whole history: who they are, what they did, how they signed in.
 *
 * Addressed by public ID rather than UUID, because the public ID is what
 * every other screen shows and what an administrator has in front of them.
 */
async function userHistory(req, res) {
  const sb = supabaseAdmin();
  const publicId = req.params.publicId;

  const { data: profile, error } = await sb
    .from('profiles')
    .select('user_id, public_id, full_name, email, status, state, registration_state, last_login_at, created_at')
    .eq('public_id', publicId)
    .maybeSingle();
  if (error) throw error;
  if (!profile) return notFound(res, 'No account with that ID');

  const { data: roleRow } = await sb
    .from('user_roles')
    .select('role, partner_id, org_role')
    .eq('user_id', profile.user_id)
    .maybeSingle();

  const [actions, auth] = await Promise.all([
    sb
      .from('activity_logs')
      .select('*')
      .eq('actor_id', profile.user_id)
      .order('created_at', { ascending: false })
      .limit(200),
    sb
      .from('auth_events')
      .select('*')
      .eq('user_id', profile.user_id)
      .order('created_at', { ascending: false })
      .limit(200),
  ]);
  if (actions.error) throw actions.error;
  if (auth.error) throw auth.error;

  return ok(res, {
    user: {
      id: profile.user_id,
      publicId: profile.public_id,
      name: profile.full_name,
      email: profile.email,
      status: profile.status,
      role: roleRow?.role || null,
      orgRole: roleRow?.org_role || null,
      partnerId: roleRow?.partner_id || null,
      currentArea: profile.state,
      registrationState: profile.registration_state,
      lastLoginAt: profile.last_login_at,
      createdAt: profile.created_at,
    },
    actions: actions.data || [],
    logins: flagEvents(auth.data || []),
  });
}

module.exports = { list, logins, userHistory };
