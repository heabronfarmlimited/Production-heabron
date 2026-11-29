'use strict';

/**
 * Partner data access: the request, the decision, and the grant.
 *
 * A partner can no longer browse the platform, so there has to be a way to
 * ask — and a way for an administrator to answer with specific records
 * rather than a switch that turns everything on.
 *
 * The shape of the answer matters. An approval is not "yes": it is a list of
 * named farmers or cooperatives, each checked for consent, each recorded
 * with who approved it and when, and each revocable on its own. That is what
 * makes "which institution can see this farmer, and why" a question with an
 * answer.
 */

const { supabaseAdmin } = require('../config/supabase');
const {
  ok,
  created,
  notFound,
  badRequest,
  conflict,
  forbidden,
  paginated,
} = require('../utils/response');
const { parsePagination } = require('../utils/pagination');
const { logActivity } = require('../utils/activity');
const { grantRecords, revokeGrant, sharingConsentFor } = require('../services/partner-access');
const logger = require('../utils/logger');

/** How many candidate records an administrator is shown at once. */
const MAX_CANDIDATES = 200;

/** Ceiling on one grant operation, so a mis-click cannot disclose the platform. */
const MAX_GRANT_BATCH = 500;

// ───────────────────────────────────────────────── partner side

/** POST /partner/data-requests */
async function createRequest(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  if (!partnerId) return forbidden(res, 'Partner ID missing on user');

  // One open request at a time. Without this, a partner clicking twice has
  // two identical items in the administrator's queue, and approving both
  // grants the same records twice — which then need revoking twice.
  const { data: open, error: openErr } = await sb
    .from('partner_data_requests')
    .select('id')
    .eq('partner_id', partnerId)
    .eq('status', 'pending')
    .limit(1);
  if (openErr) throw openErr;
  if ((open || []).length > 0) {
    return conflict(
      res,
      'You already have a request awaiting a decision. Heabron will respond to that one first.',
      { requestId: open[0].id }
    );
  }

  const row = {
    partner_id: partnerId,
    requested_by: req.user.userId,
    purpose: req.body.purpose,
    criteria: {
      scope: req.body.scope || 'farmer',
      states: req.body.states || [],
      lgas: req.body.lgas || [],
      crops: req.body.crops || [],
      minTier: req.body.minTier || null,
      maxRecords: req.body.maxRecords || null,
    },
  };

  const { data, error } = await sb.from('partner_data_requests').insert(row).select().single();
  if (error) throw error;

  await logActivity({
    actor: req.user,
    action: 'partner_data_requested',
    entityType: 'partner_data_request',
    entityId: data.id,
    metadata: { criteria: row.criteria },
    req,
  });

  return created(res, shapeRequest(data));
}

/** GET /partner/data-requests */
async function listMyRequests(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  if (!partnerId) return forbidden(res, 'Partner ID missing on user');

  const { page, pageSize, from, to } = parsePagination(req.query);
  const { data, count, error } = await sb
    .from('partner_data_requests')
    .select('*', { count: 'exact' })
    .eq('partner_id', partnerId)
    .order('created_at', { ascending: false })
    .range(from, to);
  if (error) throw error;

  return paginated(res, (data || []).map(shapeRequest), { page, pageSize, total: count || 0 });
}

// ───────────────────────────────────────────────── admin side

/** GET /admin/data-requests */
async function listRequests(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);

  let q = sb
    .from('partner_data_requests')
    .select('*, partners(id, organization_name, org_type)', { count: 'exact' });
  if (req.query.status) q = q.eq('status', req.query.status);
  if (req.query.partnerId) q = q.eq('partner_id', req.query.partnerId);

  const { data, count, error } = await q.order('created_at', { ascending: false }).range(from, to);
  if (error) throw error;

  return paginated(res, (data || []).map(shapeRequest), { page, pageSize, total: count || 0 });
}

/**
 * GET /admin/data-requests/:requestId/candidates
 *
 * The records that MATCH the request and MAY lawfully be disclosed.
 *
 * Both halves matter. Matching is the easy part; the consent check is what
 * stops an administrator granting in good faith something the farmer never
 * agreed to. Candidates come back annotated, including the ones that cannot
 * be granted and why — hiding them would leave an administrator wondering
 * why a cooperative of 60 shows 41 names.
 */
async function requestCandidates(req, res) {
  const sb = supabaseAdmin();

  const { data: request, error } = await sb
    .from('partner_data_requests')
    .select('*')
    .eq('id', req.params.requestId)
    .maybeSingle();
  if (error) throw error;
  if (!request) return notFound(res, 'Request not found');

  const criteria = request.criteria || {};
  const scope = criteria.scope === 'cooperative' ? 'cooperative' : 'farmer';

  const candidates =
    scope === 'farmer'
      ? await farmerCandidates(sb, criteria)
      : await cooperativeCandidates(sb, criteria);

  return ok(res, {
    request: shapeRequest(request),
    scope,
    candidates,
    eligible: candidates.filter((c) => c.eligible).length,
    ineligible: candidates.filter((c) => !c.eligible).length,
  });
}

async function farmerCandidates(sb, criteria) {
  let q = sb
    .from('farmers')
    .select(
      'id, full_name, state, lga, cooperative_id, cooperatives(id, public_id, name), ' +
        'credit_scores(final_credit_score, credit_tier, recommended_loan_status)'
    );

  if (criteria.states?.length) q = q.in('state', criteria.states);
  if (criteria.lgas?.length) q = q.in('lga', criteria.lgas);

  const { data, error } = await q
    .order('full_name', { ascending: true })
    .limit(Math.min(criteria.maxRecords || MAX_CANDIDATES, MAX_CANDIDATES));
  if (error) throw error;

  const tierOrder = { A: 4, B: 3, C: 2, D: 1 };
  const minTier = criteria.minTier ? tierOrder[criteria.minTier] || 0 : 0;

  const out = [];
  for (const farmer of data || []) {
    const score = Array.isArray(farmer.credit_scores) ? farmer.credit_scores[0] : farmer.credit_scores;
    const tier = score?.credit_tier || null;

    // Tier filtering happens here rather than in the query because an
    // unscored farmer has no credit_scores row at all, and a database-level
    // tier filter would drop them silently — when "this farmer is not yet
    // scored" is exactly what an administrator needs to see before deciding.
    if (minTier && (!tier || (tierOrder[tier] || 0) < minTier)) continue;

    const consent = await sharingConsentFor(sb, farmer);
    out.push({
      id: farmer.id,
      name: farmer.full_name,
      cooperative: farmer.cooperatives?.name || null,
      state: farmer.state,
      lga: farmer.lga,
      score: score?.final_credit_score ?? null,
      tier,
      loanStatus: score?.recommended_loan_status || null,
      eligible: consent.allowed,
      ineligibleReason: consent.allowed ? null : consent.reason,
    });
  }
  return out;
}

async function cooperativeCandidates(sb, criteria) {
  let q = sb
    .from('cooperatives')
    .select('id, name, state, lga, primary_crop, total_members, cooperative_credit_scores(average_score, cooperative_tier)');

  if (criteria.states?.length) q = q.in('state', criteria.states);
  if (criteria.lgas?.length) q = q.in('lga', criteria.lgas);

  const { data, error } = await q
    .order('name', { ascending: true })
    .limit(Math.min(criteria.maxRecords || MAX_CANDIDATES, MAX_CANDIDATES));
  if (error) throw error;

  const out = [];
  for (const coop of data || []) {
    const score = Array.isArray(coop.cooperative_credit_scores)
      ? coop.cooperative_credit_scores[0]
      : coop.cooperative_credit_scores;
    const consent = await sharingConsentFor(sb, { id: null, cooperative_id: coop.id });
    out.push({
      id: coop.id,
      name: coop.name,
      state: coop.state,
      lga: coop.lga,
      crop: coop.primary_crop,
      members: coop.total_members ?? 0,
      score: score?.average_score ?? null,
      tier: score?.cooperative_tier || null,
      eligible: consent.allowed,
      ineligibleReason: consent.allowed ? null : consent.reason,
    });
  }
  return out;
}

/**
 * POST /admin/data-requests/:requestId/decision
 *
 * `{ decision: 'approve' | 'decline', entityIds: [], expiresAt, note }`
 *
 * An approval with no ids is refused rather than treated as "approve
 * everything matching". The whole point of the model is that disclosure is a
 * list of named records, and a decision that silently expanded to a saved
 * search would put it straight back.
 */
async function decideRequest(req, res) {
  const sb = supabaseAdmin();

  const { data: request, error } = await sb
    .from('partner_data_requests')
    .select('*')
    .eq('id', req.params.requestId)
    .maybeSingle();
  if (error) throw error;
  if (!request) return notFound(res, 'Request not found');
  if (request.status !== 'pending') {
    return conflict(res, `That request was already ${request.status}.`);
  }

  const { decision, entityIds = [], expiresAt = null, note = null } = req.body;

  if (decision === 'decline') {
    await closeRequest(sb, request.id, 'declined', req.user.userId, note);
    await logActivity({
      actor: req.user,
      action: 'partner_data_declined',
      entityType: 'partner_data_request',
      entityId: request.id,
      metadata: { note },
      req,
    });
    return ok(res, { status: 'declined', granted: 0, refused: 0 });
  }

  if (entityIds.length === 0) {
    return badRequest(
      res,
      'Select the records to disclose. An approval grants named records, not everything matching the request.'
    );
  }
  if (entityIds.length > MAX_GRANT_BATCH) {
    return badRequest(res, `Grant at most ${MAX_GRANT_BATCH} records at a time.`);
  }

  const scope = request.criteria?.scope === 'cooperative' ? 'cooperative' : 'farmer';
  const results = await grantRecords(sb, {
    partnerId: request.partner_id,
    scope,
    entityIds,
    grantedBy: req.user.userId,
    requestId: request.id,
    expiresAt,
  });

  // "Partially approved" is its own status because it is its own thing: the
  // partner asked for a set and got some of it, and telling them "approved"
  // would leave them hunting for records that were deliberately withheld.
  const status = results.refused.length > 0 ? 'partially_approved' : 'approved';
  await closeRequest(sb, request.id, status, req.user.userId, note);

  await logActivity({
    actor: req.user,
    action: 'partner_data_granted',
    entityType: 'partner_data_request',
    entityId: request.id,
    metadata: {
      partnerId: request.partner_id,
      scope,
      granted: results.granted.length,
      already: results.already.length,
      refused: results.refused.length,
      expiresAt,
    },
    req,
  });

  return ok(res, {
    status,
    granted: results.granted.length,
    already: results.already.length,
    refused: results.refused,
  });
}

async function closeRequest(sb, requestId, status, decidedBy, note) {
  const { error } = await sb
    .from('partner_data_requests')
    .update({
      status,
      decided_by: decidedBy,
      decided_at: new Date().toISOString(),
      decision_note: note,
      updated_at: new Date().toISOString(),
    })
    .eq('id', requestId);
  if (error) throw error;
}

/** GET /admin/partners/:partnerId/grants */
async function listGrants(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);

  const { data, count, error } = await sb
    .from('partner_data_grants')
    .select('*', { count: 'exact' })
    .eq('partner_id', req.params.partnerId)
    .is('revoked_at', null)
    .order('granted_at', { ascending: false })
    .range(from, to);
  if (error) throw error;

  const grants = data || [];
  const farmerIds = grants.filter((g) => g.scope === 'farmer').map((g) => g.entity_id);
  const coopIds = grants.filter((g) => g.scope === 'cooperative').map((g) => g.entity_id);

  // Names, so the screen is readable. A list of UUIDs is not a list an
  // administrator can audit.
  const names = new Map();
  if (farmerIds.length > 0) {
    const { data: farmers } = await sb.from('farmers').select('id, full_name').in('id', farmerIds);
    for (const f of farmers || []) names.set(f.id, f.full_name);
  }
  if (coopIds.length > 0) {
    const { data: coops } = await sb.from('cooperatives').select('id, name').in('id', coopIds);
    for (const c of coops || []) names.set(c.id, c.name);
  }

  const shaped = grants.map((g) => ({
    id: g.id,
    scope: g.scope,
    entityId: g.entity_id,
    name: names.get(g.entity_id) || null,
    grantedAt: g.granted_at,
    expiresAt: g.expires_at,
    expired: Boolean(g.expires_at && new Date(g.expires_at) <= new Date()),
    requestId: g.request_id,
  }));

  return paginated(res, shaped, { page, pageSize, total: count || 0 });
}

/** POST /admin/partners/:partnerId/grants — disclose without a request. */
async function createGrants(req, res) {
  const sb = supabaseAdmin();
  const { scope, entityIds, expiresAt = null } = req.body;

  if (entityIds.length > MAX_GRANT_BATCH) {
    return badRequest(res, `Grant at most ${MAX_GRANT_BATCH} records at a time.`);
  }

  const results = await grantRecords(sb, {
    partnerId: req.params.partnerId,
    scope,
    entityIds,
    grantedBy: req.user.userId,
    expiresAt,
  });

  await logActivity({
    actor: req.user,
    action: 'partner_data_granted',
    entityType: 'partner',
    entityId: req.params.partnerId,
    metadata: { scope, granted: results.granted.length, refused: results.refused.length, expiresAt },
    req,
  });

  return ok(res, {
    granted: results.granted.length,
    already: results.already.length,
    refused: results.refused,
  });
}

/** DELETE /admin/partners/:partnerId/grants — take access back. */
async function revokeGrants(req, res) {
  const sb = supabaseAdmin();
  const { scope, entityIds, reason = null } = req.body;

  let revoked = 0;
  for (const entityId of entityIds) {
    const didRevoke = await revokeGrant(sb, {
      partnerId: req.params.partnerId,
      scope,
      entityId,
      revokedBy: req.user.userId,
      reason,
    });
    if (didRevoke) revoked += 1;
  }

  await logActivity({
    actor: req.user,
    action: 'partner_data_revoked',
    entityType: 'partner',
    entityId: req.params.partnerId,
    metadata: { scope, requested: entityIds.length, revoked, reason },
    req,
  });

  if (revoked === 0) {
    logger.info(
      { partnerId: req.params.partnerId, scope, requested: entityIds.length },
      'revoke matched no live grants'
    );
  }

  return ok(res, { revoked, requested: entityIds.length });
}

function shapeRequest(row) {
  if (!row) return null;
  return {
    id: row.id,
    partnerId: row.partner_id,
    partner: row.partners
      ? { id: row.partners.id, name: row.partners.organization_name, type: row.partners.org_type }
      : null,
    purpose: row.purpose,
    criteria: row.criteria || {},
    status: row.status,
    decidedAt: row.decided_at,
    decisionNote: row.decision_note,
    createdAt: row.created_at,
  };
}

module.exports = {
  createRequest,
  listMyRequests,
  listRequests,
  requestCandidates,
  decideRequest,
  listGrants,
  createGrants,
  revokeGrants,
};
