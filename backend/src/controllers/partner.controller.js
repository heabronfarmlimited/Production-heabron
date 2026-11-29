'use strict';

const { supabaseAdmin } = require('../config/supabase');
const { partnerVisibleIds } = require('../services/partner-access');
const { ok, paginated, forbidden, notFound } = require('../utils/response');
const { parsePagination } = require('../utils/pagination');
const { shapeFarmersForPartner } = require('../utils/shapeFarmer');
const logger = require('../utils/logger');
const { nameOrPublicId } = require('../utils/search');
const { chunk } = require('../utils/profiles');
const { organisationPublicId } = require('../services/public-id');

function riskLevel(score) {
  if (score == null) return 'unknown';
  if (score >= 80) return 'low';
  if (score >= 65) return 'moderate';
  return 'high';
}


/**
 * Partner-scoped search.
 *
 * The partner only sees cooperatives and farmers that have been **forwarded
 * to (or financed by) their organisation**. This is a deliberate security
 * boundary — the credit data in this system is sensitive, and partners
 * should not be able to browse the full farmer/cooperative population.
 *
 * Admin onboarding is the gating step: a partner sees nothing until an
 * admin has forwarded at least one financing request to them.
 */
async function search(req, res) {
  const sb = supabaseAdmin();
  const q = (req.query.q || '').trim();
  const type = req.query.type || 'all';
  const partnerId = req.user.partnerId;
  if (!partnerId) return forbidden(res, 'Partner ID missing on user');

  if (!q) return ok(res, { cooperatives: [], farmers: [] });

  const { cooperativeIds: coopIds, farmerIds } = await partnerVisibleIds(sb, partnerId);
  if (coopIds.size === 0 && farmerIds.size === 0) {
    return ok(res, { cooperatives: [], farmers: [] });
  }

  const out = { cooperatives: [], farmers: [] };

  if ((type === 'all' || type === 'cooperative') && coopIds.size > 0) {
    const { data: coops, error: coopErr } = await sb
      .from('cooperatives')
      .select(`id, name, state, lga, total_members, cooperative_credit_scores(average_score, cooperative_tier)`)
      .in('id', [...coopIds])
      .or(nameOrPublicId(q, 'name'))
      .limit(20);
    if (coopErr) throw coopErr;
    out.cooperatives = (coops || []).map((c) => {
      const s = Array.isArray(c.cooperative_credit_scores) ? c.cooperative_credit_scores[0] : c.cooperative_credit_scores;
      return {
        id: c.id,
        name: c.name,
        location: [c.lga, c.state].filter(Boolean).join(', '),
        members: c.total_members,
        score: s?.average_score ?? null,
        tier: s?.cooperative_tier ?? null,
        risk: riskLevel(s?.average_score),
      };
    });
  }

  if (type === 'all' || type === 'farmer') {
    // Farmers visible to this partner are: (a) explicitly named in a
    // forwarded financing request, or (b) members of a forwarded cooperative.
    //
    // FIXED — this used to SELECT EVERY MEMBER ID of every forwarded
    // cooperative into a JS Set, then send them all back as one
    // `.in('id', [...])`. With a few thousand members that request URL
    // exceeds PostgREST's limit; the resulting error was discarded, so search
    // simply returned no farmers and looked like "no matches". The name filter
    // now runs in the database for each branch and the two result sets are
    // merged, so no id list is ever built.
    const columns = `id, public_id, full_name, state, lga, credit_score, credit_tier, cooperatives(id, public_id, name)`;
    const byId = new Map();

    if (coopIds.size > 0) {
      const { data: members, error: memberErr } = await sb
        .from('farmers')
        .select(columns)
        .in('cooperative_id', [...coopIds])
        .or(nameOrPublicId(q, 'full_name'))
        .limit(20);
      if (memberErr) throw memberErr;
      for (const f of members || []) byId.set(f.id, f);
    }

    if (farmerIds.size > 0) {
      const { data: named, error: namedErr } = await sb
        .from('farmers')
        .select(columns)
        .in('id', [...farmerIds].slice(0, 200))
        .or(nameOrPublicId(q, 'full_name'))
        .limit(20);
      if (namedErr) throw namedErr;
      for (const f of named || []) byId.set(f.id, f);
    }

    out.farmers = [...byId.values()].slice(0, 20).map((f) => ({
      id: f.id,
      name: f.full_name,
      cooperative: f.cooperatives?.name,
      location: [f.lga, f.state].filter(Boolean).join(', '),
      score: f.credit_score,
      tier: f.credit_tier,
      risk: riskLevel(f.credit_score),
    }));
  }

  return ok(res, out);
}

/**
 * Portfolio monitoring: every cooperative this partner has been forwarded.
 */
async function portfolio(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;

  const { data: financings, error: finErr } = await sb
    .from('financing_requests')
    .select(`*, cooperatives(id, public_id, name, state, lga, cooperative_credit_scores(*))`)
    .eq('forwarded_to_partner_id', partnerId)
    .limit(2000);
  if (finErr) throw finErr;

  const byCoop = new Map();
  for (const f of financings || []) {
    const c = f.cooperatives;
    if (!c) continue;
    if (!byCoop.has(c.id)) {
      byCoop.set(c.id, {
        cooperativeId: c.id,
        name: c.name,
        state: c.state,
        lga: c.lga,
        averageScore: Array.isArray(c.cooperative_credit_scores) ? c.cooperative_credit_scores[0]?.average_score : c.cooperative_credit_scores?.average_score,
        tier: Array.isArray(c.cooperative_credit_scores) ? c.cooperative_credit_scores[0]?.cooperative_tier : c.cooperative_credit_scores?.cooperative_tier,
        totalApproved: 0,
        totalDisbursed: 0,
        loanCount: 0,
      });
    }
    const row = byCoop.get(c.id);
    row.loanCount += 1;
    if (f.partner_decision === 'approved' || f.status === 'disbursed' || f.status === 'completed') {
      row.totalApproved += Number(f.approved_amount || f.loan_amount || 0);
    }
    row.totalDisbursed += Number(f.disbursed_amount || 0);
  }

  const tierDist = { A: 0, B: 0, C: 0, D: 0 };
  const stateDist = {};
  let totalAmount = 0;
  const scores = [];
  for (const v of byCoop.values()) {
    // FIXED — `tierDist[v.tier] += 1` on an unexpected tier value evaluated
    // `undefined + 1`, writing NaN into the risk distribution the lender's
    // chart renders.
    if (v.tier && tierDist[v.tier] !== undefined) tierDist[v.tier] += 1;
    if (v.state) stateDist[v.state] = (stateDist[v.state] || 0) + v.totalApproved;
    totalAmount += v.totalApproved;
    const n = Number(v.averageScore);
    if (Number.isFinite(n)) scores.push(n);
  }

  return ok(res, {
    cooperatives: Array.from(byCoop.values()),
    summary: {
      totalCooperatives: byCoop.size,
      totalAmountFinanced: Math.round(totalAmount * 100) / 100,
      // FIXED — the mean divided by `byCoop.size` while counting a
      // cooperative with no score yet as a 0. One unscored cooperative in a
      // portfolio of three dragged the headline "average score" down by a
      // third. Only cooperatives that actually have a score are averaged.
      averageScore: scores.length > 0
        ? Math.round((scores.reduce((s, n) => s + n, 0) / scores.length) * 10) / 10
        : null,
    },
    riskDistribution: tierDist,
    geographicDistribution: stateDist,
  });
}

async function watchlist(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const { cooperativeIds: coopIds } = await partnerVisibleIds(sb, partnerId);
  if (coopIds.size === 0) return ok(res, []);

  const { data, error } = await sb
    .from('cooperative_credit_scores')
    .select(`*, cooperatives(id, public_id, name, state, lga)`)
    .in('cooperative_id', [...coopIds])
    .in('cooperative_tier', ['C', 'D'])
    .order('average_score', { ascending: true })
    .limit(500);
  if (error) throw error;
  return ok(res, data || []);
}

/**
 * GET /api/partner/organization
 * Returns the partner organisation linked to the logged-in partner user.
 */
async function getMyOrganization(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  if (!partnerId) return forbidden(res, 'Partner ID missing on user');

  const { data: partner, error: partnerErr } = await sb
    .from('partners')
    .select('*')
    .eq('id', partnerId)
    .maybeSingle();
  if (partnerErr) throw partnerErr;
  if (!partner) return ok(res, null);

  // Count linked seats + financing activity for the profile header
  const [{ count: userCount }, financing] = await Promise.all([
    sb.from('user_roles').select('user_id', { count: 'exact', head: true }).eq('partner_id', partnerId),
    sb.from('financing_requests').select('id, partner_decision, loan_amount').eq('forwarded_to_partner_id', partnerId),
  ]);
  const totals = { pending: 0, approved: 0, rejected: 0, totalAmount: 0 };
  for (const r of financing.data || []) {
    if (r.partner_decision === 'approved') { totals.approved += 1; totals.totalAmount += Number(r.loan_amount || 0); }
    else if (r.partner_decision === 'rejected') totals.rejected += 1;
    else totals.pending += 1;
  }

  return ok(res, {
    ...partner,
    // HB-ORG-0007, derived from the org_number already on the row. The page
    // printed the bare integer beside users carrying HB-FI-0003-U02, so the
    // one ID naming the organisation itself was the only one that did not
    // look like an ID.
    org_public_id: organisationPublicId(partner.org_number),
    stats: { users: userCount || 0, financing: totals },
  });
}

/**
 * PATCH /api/partner/organization
 * A partner can correct their own organisation details (in case the admin
 * made a mistake at onboarding). Email is intentionally NOT editable here —
 * it is the login identity and must be changed by an admin.
 */
async function updateMyOrganization(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  if (!partnerId) return forbidden(res, 'Partner ID missing on user');

  const patch = {};
  if (req.body.organizationName !== undefined) patch.organization_name = req.body.organizationName;
  if (req.body.contactPhone !== undefined) patch.contact_phone = req.body.contactPhone;
  if (req.body.address !== undefined) patch.address = req.body.address;
  if (req.body.state !== undefined) patch.state = req.body.state;
  if (req.body.logoUrl !== undefined) patch.logo_url = req.body.logoUrl;
  if (req.body.website !== undefined) patch.website = req.body.website;
  if (req.body.taxId !== undefined) patch.tax_id = req.body.taxId;
  if (req.body.contactName !== undefined) patch.contact_name = req.body.contactName;

  if (Object.keys(patch).length === 0) {
    const { data: current, error: curErr } = await sb
      .from('partners')
      .select('*')
      .eq('id', partnerId)
      .maybeSingle();
    if (curErr) throw curErr;
    return ok(res, current);
  }

  const { data, error } = await sb.from('partners').update(patch).eq('id', partnerId).select().single();
  if (error) {
    logger.error({ err: error.message, code: error.code, hint: error.hint, details: error.details }, 'partner self-update failed');
    throw error;
  }
  return ok(res, data);
}

/**
 * ===========================================================================
 * GRANTED-RECORDS BROWSE
 * ---------------------------------------------------------------------------
 * These three endpoints used to return the WHOLE PLATFORM to any signed-in
 * partner user — every cooperative and every farmer, with names, states,
 * crops, scores and tiers, to an institution that had never financed
 * anything. The comment that stood here described that as the feature: "so a
 * lender can get the full picture of available borrowers".
 *
 * It is not what a farmer consented to, and it is not what the platform is
 * for. A partner now sees the union of what an administrator has granted
 * them and what they are financing, resolved server-side from the token's
 * partner id — see services/partner-access.
 *
 * An empty result is therefore the correct and expected state for a new
 * partner. The portal says so rather than showing an empty table that reads
 * as a fault.
 * ===========================================================================
 */

/**
 * The scope, or an early return when it is empty.
 *
 * Returning `null` for "nothing visible" rather than an empty IN() list is
 * deliberate: PostgREST treats `.in('id', [])` as matching nothing, which
 * happens to be right here, but relying on that is one refactor away from a
 * query with no filter at all and the whole table in the response.
 */
async function visibleScope(sb, req) {
  const partnerId = req.user.partnerId;
  if (!partnerId) return null;
  return partnerVisibleIds(sb, partnerId);
}

// GET /partner/cooperatives?search&state&lga&crop&agentId
async function browseCooperatives(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  const { search: term, state, lga, crop, agentId } = req.query;

  const scope = await visibleScope(sb, req);
  if (!scope || scope.cooperativeIds.size === 0) {
    return paginated(res, [], { page, pageSize, total: 0 });
  }

  let q = sb.from('cooperatives').select(
    `*, cooperative_credit_scores(average_score, cooperative_tier, total_farmers, scored_farmers)`,
    { count: 'exact' }
  );
  q = q.in('id', [...scope.cooperativeIds]);
  if (agentId) q = q.eq('created_by_agent_id', agentId);
  if (term) q = q.or(nameOrPublicId(term, 'name'));
  if (state) q = q.eq('state', state);
  if (lga) q = q.eq('lga', lga);
  if (crop) q = q.contains('crops_supported', [crop]);
  q = q.order('name', { ascending: true }).range(from, to);

  const { data, count, error } = await q;
  if (error) throw error;
  const shaped = (data || []).map((row) => {
    const cs = Array.isArray(row.cooperative_credit_scores)
      ? row.cooperative_credit_scores[0]
      : row.cooperative_credit_scores;
    return {
      ...row,
      /*
        NULL WHERE THERE IS NO SCORE ROW, NOT ZERO AND NOT 'D'.

        `|| 'D'` gave every cooperative Heabron has not scored yet the worst
        grade the platform issues, on a lender's browse screen, from no
        assessment at all. The card already says "Not yet scored" for a
        missing average — so it was printing "Not yet scored" beside a Grade D
        pill and contradicting itself in the same tile.

        A tier of null is what `TierPill` renders as "Not yet scored", so the
        two halves of the card now agree. The counts stay 0, which is the
        truth: no farmers have been scored.
      */
      average_score: cs?.average_score ?? null,
      cooperative_tier: cs?.cooperative_tier || null,
      total_farmers: cs?.total_farmers ?? 0,
      scored_farmers: cs?.scored_farmers ?? 0,
    };
  });
  return paginated(res, shaped, { page, pageSize, total: count || 0 });
}

// GET /partner/farmers?search&cooperativeId&tier&state&lga&agentId
async function browseFarmers(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  const { search: term, cooperativeId, tier, state, lga, agentId } = req.query;

  const scope = await visibleScope(sb, req);
  if (!scope || scope.farmerIds.size === 0) {
    return paginated(res, [], { page, pageSize, total: 0 });
  }

  let q = sb.from('farmers').select(
    `*, cooperatives(id, public_id, name), farm_profiles(*), credit_scores(final_credit_score, credit_tier)`,
    { count: 'exact' }
  );
  q = q.in('id', [...scope.farmerIds]);
  if (agentId) q = q.eq('created_by_agent_id', agentId);
  if (cooperativeId) q = q.eq('cooperative_id', cooperativeId);
  if (term) q = q.or(nameOrPublicId(term, 'full_name'));
  if (state) q = q.eq('state', state);
  if (lga) q = q.eq('lga', lga);
  if (tier) q = q.eq('credit_tier', tier);
  q = q.order('full_name', { ascending: true }).range(from, to);

  const { data, count, error } = await q;
  if (error) throw error;
  // Masked — see `maskFarmerIdentity`: this endpoint was returning every
  // farmer's NIN, BVN, phone, address and ID-document URL to any lender.
  return paginated(res, shapeFarmersForPartner(data || []), { page, pageSize, total: count || 0 });
}

// GET /partner/cooperatives/:cooperativeId/farmers
async function browseCooperativeFarmers(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);

  const scope = await visibleScope(sb, req);
  if (!scope) return forbidden(res, 'Partner ID missing on user');

  // Two gates, not one. Being granted the cooperative does not grant its
  // members: an administrator may disclose a cooperative's aggregate
  // standing while disclosing only some of its farmers, and a farmer whose
  // consent does not allow sharing must stay out of the list even when
  // their cooperative is visible.
  if (!scope.cooperativeIds.has(req.params.cooperativeId)) {
    return notFound(res, 'Cooperative not found');
  }
  if (scope.farmerIds.size === 0) {
    return paginated(res, [], { page, pageSize, total: 0 });
  }

  const { count, data, error } = await sb
    .from('farmers')
    .select(
      `*, cooperatives(id, public_id, name), farm_profiles(*), credit_scores(final_credit_score, credit_tier)`,
      { count: 'exact' }
    )
    .eq('cooperative_id', req.params.cooperativeId)
    .in('id', [...scope.farmerIds])
    .order('full_name', { ascending: true })
    .range(from, to);
  if (error) throw error;
  return paginated(res, shapeFarmersForPartner(data || []), { page, pageSize, total: count || 0 });
}

// GET /partner/field-agents  — list of agents (to filter the directory by who manages farmers)
async function fieldAgents(req, res) {
  const sb = supabaseAdmin();
  const { data: roles, error: roleErr } = await sb
    .from('user_roles')
    .select('user_id')
    .eq('role', 'field_agent')
    .limit(5000);
  if (roleErr) throw roleErr;
  const ids = [...new Set((roles || []).map((r) => r.user_id).filter(Boolean))];
  if (ids.length === 0) return ok(res, []);

  // Chunked — a long `.in()` list previously returned an error that was
  // discarded, emptying the agent filter on the lender's directory.
  const out = [];
  for (const group of chunk(ids)) {
    const { data: profiles, error } = await sb
      .from('profiles')
      .select('user_id, full_name, state')
      .in('user_id', group)
      .eq('status', 'active')
      .order('full_name', { ascending: true });
    if (error) throw error;
    out.push(...(profiles || []));
  }
  out.sort((a, b) => String(a.full_name || '').localeCompare(String(b.full_name || '')));
  return ok(res, out);
}

/**
 * GET /partner/team — who else is in this organisation.
 *
 * Read-only on purpose. The roles document puts account creation with
 * Heabron ("Heabron creates the organisation and the first Org Admin"), so
 * this answers the question an Org Admin actually has — who has access, what
 * can they do, when were they last here — without implying they can hand
 * out logins themselves.
 */
async function listTeam(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  if (!partnerId) return forbidden(res, 'Partner ID missing on user');

  const { data: roles, error } = await sb
    .from('user_roles')
    .select('user_id, role, org_role, org_user_number')
    .eq('partner_id', partnerId)
    .order('org_user_number', { ascending: true });
  if (error) throw error;

  const userIds = (roles || []).map((r) => r.user_id);
  const profiles = new Map();
  if (userIds.length > 0) {
    const { data: rows, error: pErr } = await sb
      .from('profiles')
      .select('user_id, public_id, full_name, email, status, last_login_at')
      .in('user_id', userIds);
    if (pErr) throw pErr;
    for (const r of rows || []) profiles.set(r.user_id, r);
  }

  const members = (roles || []).map((r) => {
    const p = profiles.get(r.user_id) || {};
    return {
      id: r.user_id,
      publicId: p.public_id || null,
      name: p.full_name || null,
      email: p.email || null,
      status: p.status || null,
      orgRole: r.org_role || null,
      lastLoginAt: p.last_login_at || null,
    };
  });

  return ok(res, { members });
}

module.exports = { search, portfolio, watchlist, getMyOrganization, updateMyOrganization, browseCooperatives, browseFarmers, browseCooperativeFarmers, fieldAgents, listTeam };
