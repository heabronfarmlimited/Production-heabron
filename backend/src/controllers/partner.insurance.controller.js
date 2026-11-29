'use strict';

/**
 * Policies and claims, for an insurance partner.
 *
 * WHAT AN INSURER IS DOING HERE
 *
 * Writing cover against farmers and cooperatives Heabron has disclosed to
 * them, and settling claims against that cover. The platform already knows
 * the things that price the risk — verified acreage, crop, credit grade,
 * yield history — so the insurer's own records live next to them rather
 * than in a spreadsheet that has to be reconciled later.
 *
 * WHAT IS DELIBERATELY NOT HERE
 *
 * Pricing. No premium calculator, no rate table, no "suggested premium".
 * An insurer prices its own book, that pricing is regulated, and a number
 * this platform invented would either be ignored or — worse — trusted. The
 * API takes the premium the insurer sets and records it.
 *
 * THE GATE
 *
 * Every write that names a farmer or cooperative goes through
 * `resolveSubject`, which refuses anything not granted to this partner and
 * answers 404 whether the record is undisclosed or does not exist. Without
 * that, this module would be a farmer-enumeration endpoint.
 */

const { supabaseAdmin } = require('../config/supabase');
const { ok, created, paginated } = require('../utils/response');
const { parsePagination } = require('../utils/pagination');
const { logActivity } = require('../utils/activity');
const {
  ModuleAccessError,
  resolveSubject,
  loadOwned,
  subjectLabels,
  withSubjects,
} = require('../services/partner-modules');

/* ────────────────────────────────────────────────────────────── policies */

async function listPolicies(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const { page, pageSize, from, to } = parsePagination(req.query);
  const { status, search } = req.query;

  let q = sb
    .from('insurance_policies')
    .select('*', { count: 'exact' })
    .eq('partner_id', partnerId);

  if (status) q = q.eq('status', status);
  // Policy number only. Searching the farmer's name would mean joining
  // across a subject that is sometimes a cooperative, and an insurer
  // looking for a policy has the policy number in front of them.
  if (search) q = q.ilike('policy_no', `%${String(search).trim()}%`);

  const { data, count, error } = await q
    .order('created_at', { ascending: false })
    .range(from, to);
  if (error) throw error;

  const labels = await subjectLabels(sb, data || []);
  return paginated(res, withSubjects(data, labels), {
    page,
    pageSize,
    total: count || 0,
  });
}

async function getPolicy(req, res) {
  const sb = supabaseAdmin();
  const policy = await loadOwned(sb, 'insurance_policies', req.params.policyId, req.user.partnerId);

  const { data: claims, error } = await sb
    .from('insurance_claims')
    .select('*')
    .eq('policy_id', policy.id)
    .order('created_at', { ascending: false });
  if (error) throw error;

  const labels = await subjectLabels(sb, [policy]);
  const [withSubject] = withSubjects([policy], labels);
  return ok(res, { ...withSubject, claims: claims || [] });
}

async function createPolicy(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const b = req.body;

  const subject = await resolveSubject(sb, {
    partnerId,
    farmerId: b.farmerId,
    cooperativeId: b.cooperativeId,
  });

  const { data, error } = await sb
    .from('insurance_policies')
    .insert({
      partner_id: partnerId,
      ...subject,
      cover_type: b.coverType || 'multi_peril',
      crop: b.crop || null,
      season: b.season || null,
      insured_acres: b.insuredAcres ?? null,
      sum_insured: b.sumInsured,
      premium: b.premium,
      // A new policy is a quote until the insurer says otherwise. Defaulting
      // to `active` would make an unaccepted quote look like live cover, and
      // live cover is a liability.
      status: b.status || 'quoted',
      start_date: b.startDate || null,
      end_date: b.endDate || null,
      notes: b.notes || null,
      created_by: req.user.userId,
    })
    .select()
    .single();
  if (error) throw error;

  await logActivity({
    actor: req.user,
    action: 'policy_created',
    entityType: 'insurance_policy',
    entityId: data.id,
    metadata: { policyNo: data.policy_no, sumInsured: data.sum_insured },
    req,
  });

  return created(res, data);
}

async function updatePolicy(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const existing = await loadOwned(sb, 'insurance_policies', req.params.policyId, partnerId);
  const b = req.body;

  /*
   * The subject cannot be changed.
   *
   * Moving a live policy from one farmer to another is not an edit, it is a
   * different policy — and allowing it would let a partner point existing
   * cover at a record they were granted later, which quietly rewrites what
   * the claim history refers to. Cancel and write a new one.
   */
  if (
    (b.farmerId && b.farmerId !== existing.farmer_id) ||
    (b.cooperativeId && b.cooperativeId !== existing.cooperative_id)
  ) {
    throw new ModuleAccessError(
      'A policy cannot be moved to a different farmer or cooperative. Cancel it and write a new one.',
      400,
    );
  }

  const patch = {};
  if (b.coverType !== undefined) patch.cover_type = b.coverType;
  if (b.crop !== undefined) patch.crop = b.crop;
  if (b.season !== undefined) patch.season = b.season;
  if (b.insuredAcres !== undefined) patch.insured_acres = b.insuredAcres;
  if (b.sumInsured !== undefined) patch.sum_insured = b.sumInsured;
  if (b.premium !== undefined) patch.premium = b.premium;
  if (b.status !== undefined) patch.status = b.status;
  if (b.startDate !== undefined) patch.start_date = b.startDate;
  if (b.endDate !== undefined) patch.end_date = b.endDate;
  if (b.notes !== undefined) patch.notes = b.notes;

  if (Object.keys(patch).length === 0) return ok(res, existing);

  const { data, error } = await sb
    .from('insurance_policies')
    .update(patch)
    .eq('id', existing.id)
    .eq('partner_id', partnerId)
    .select()
    .single();
  if (error) throw error;

  await logActivity({
    actor: req.user,
    action: 'policy_updated',
    entityType: 'insurance_policy',
    entityId: data.id,
    metadata: { policyNo: data.policy_no, fields: Object.keys(patch) },
    req,
  });

  return ok(res, data);
}

/* ──────────────────────────────────────────────────────────────── claims */

async function listClaims(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const { page, pageSize, from, to } = parsePagination(req.query);
  const { status, policyId } = req.query;

  let q = sb
    .from('insurance_claims')
    .select('*, insurance_policies(policy_no, farmer_id, cooperative_id, crop, season)', {
      count: 'exact',
    })
    .eq('partner_id', partnerId);

  if (status) q = q.eq('status', status);
  if (policyId) q = q.eq('policy_id', policyId);

  const { data, count, error } = await q
    .order('created_at', { ascending: false })
    .range(from, to);
  if (error) throw error;

  // The subject hangs off the policy, so it is lifted from the embed.
  const carriers = (data || []).map((c) => ({
    farmer_id: c.insurance_policies?.farmer_id || null,
    cooperative_id: c.insurance_policies?.cooperative_id || null,
  }));
  const labels = await subjectLabels(sb, carriers);
  const rows = (data || []).map((c, i) => ({
    ...c,
    subject:
      (carriers[i].farmer_id && labels.get(`farmer:${carriers[i].farmer_id}`)) ||
      (carriers[i].cooperative_id && labels.get(`cooperative:${carriers[i].cooperative_id}`)) ||
      null,
  }));

  return paginated(res, rows, { page, pageSize, total: count || 0 });
}

async function createClaim(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const b = req.body;

  // Ownership of the policy is the gate here: a claim inherits its subject
  // from the policy, so a partner who owns the policy is entitled to the
  // claim. `loadOwned` 404s on anyone else's.
  const policy = await loadOwned(sb, 'insurance_policies', b.policyId, partnerId);

  if (policy.status === 'quoted') {
    throw new ModuleAccessError(
      'That policy is still a quote. Activate it before recording a claim against it.',
      400,
    );
  }

  const { data, error } = await sb
    .from('insurance_claims')
    .insert({
      partner_id: partnerId,
      policy_id: policy.id,
      peril: b.peril,
      incident_date: b.incidentDate || null,
      claimed_amount: b.claimedAmount,
      status: 'submitted',
      created_by: req.user.userId,
    })
    .select()
    .single();
  if (error) throw error;

  await logActivity({
    actor: req.user,
    action: 'claim_created',
    entityType: 'insurance_claim',
    entityId: data.id,
    metadata: { claimNo: data.claim_no, policyNo: policy.policy_no, amount: data.claimed_amount },
    req,
  });

  return created(res, data);
}

async function decideClaim(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const existing = await loadOwned(sb, 'insurance_claims', req.params.claimId, partnerId);
  const b = req.body;

  /*
   * A settled claim does not move again.
   *
   * Paid is money out of the door; rejected is a decision the claimant was
   * told about. Reopening either by PATCH would leave no trace of the first
   * outcome, and the audit row is the whole point of recording a decision.
   */
  if (['paid', 'withdrawn'].includes(existing.status)) {
    throw new ModuleAccessError(`This claim is already ${existing.status}.`, 409);
  }

  const patch = { status: b.status };
  if (b.assessedAmount !== undefined) patch.assessed_amount = b.assessedAmount;
  if (b.decisionNote !== undefined) patch.decision_note = b.decisionNote;

  if (['approved', 'rejected'].includes(b.status)) {
    patch.decided_by = req.user.userId;
    patch.decided_at = new Date().toISOString();
  }
  if (b.status === 'paid') {
    if (existing.status !== 'approved') {
      throw new ModuleAccessError('A claim has to be approved before it can be paid.', 400);
    }
    patch.paid_at = new Date().toISOString();
  }
  if (b.status === 'approved' && patch.assessed_amount == null && existing.assessed_amount == null) {
    throw new ModuleAccessError('Set the assessed amount before approving.', 400);
  }

  const { data, error } = await sb
    .from('insurance_claims')
    .update(patch)
    .eq('id', existing.id)
    .eq('partner_id', partnerId)
    .select()
    .single();
  if (error) throw error;

  await logActivity({
    actor: req.user,
    action: `claim_${b.status}`,
    entityType: 'insurance_claim',
    entityId: data.id,
    metadata: { claimNo: data.claim_no, assessed: data.assessed_amount },
    req,
  });

  return ok(res, data);
}

module.exports = {
  listPolicies,
  getPolicy,
  createPolicy,
  updatePolicy,
  listClaims,
  createClaim,
  decideClaim,
};
