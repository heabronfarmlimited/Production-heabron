'use strict';

const { supabaseAdmin } = require('../config/supabase');
const { ok, notFound, forbidden, paginated } = require('../utils/response');
const { parsePagination } = require('../utils/pagination');
const {
  recalculateFarmerScore, recalculateCooperativeScore, MODEL_VERSION, TIER_THRESHOLDS,
} = require('../services/credit-score');
const {
  staleCount, rescoreBatch, rescoreCooperatives, BATCH_SIZE,
} = require('../services/credit-score/rescore');
const { logActivity } = require('../services/audit');
const { partnerMaySeeFarmer, partnerMaySeeCooperative, isPartner } = require('../utils/ownership');

async function listFarmerScores(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  const { tier, cooperativeId } = req.query;

  let q = sb.from('credit_scores').select(
    `*, farmers(id, public_id, full_name, cooperative_id, cooperatives(id, public_id, name))`,
    { count: 'exact' }
  );
  if (tier) q = q.eq('credit_tier', tier);

  // FIXED — `cooperativeId` was applied with a JS `.filter()` AFTER
  // `.range()`, so the database returned page N of ALL scored farmers and the
  // filter then discarded the ones outside the cooperative. Filtering a
  // 40-farmer cooperative out of 2000 scores returned an empty first page
  // while `meta.total` reported 2000 — the admin saw "2000 results" and no
  // rows, and paging forward hit scattered single entries. The filter is now
  // part of the query, so both the page and the total are correct.
  if (cooperativeId) {
    const { data: members, error: memberErr } = await sb
      .from('farmers')
      .select('id')
      .eq('cooperative_id', cooperativeId)
      .limit(5000);
    if (memberErr) throw memberErr;
    const ids = (members || []).map((m) => m.id);
    if (ids.length === 0) return paginated(res, [], { page, pageSize, total: 0 });
    q = q.in('farmer_id', ids);
  }

  const { data, count, error } = await q
    .order('final_credit_score', { ascending: false })
    .range(from, to);
  if (error) throw error;
  return paginated(res, data || [], { page, pageSize, total: count || 0 });
}

async function getFarmerScore(req, res) {
  const sb = supabaseAdmin();
  const [scoreRes, histRes, farmerRes] = await Promise.all([
    sb.from('credit_scores').select('*').eq('farmer_id', req.params.farmerId).maybeSingle(),
    sb.from('credit_score_history').select('*').eq('farmer_id', req.params.farmerId).order('calculated_at', { ascending: false }).limit(50),
    sb.from('farmers').select(`*, cooperatives(*), farm_profiles(*)`).eq('id', req.params.farmerId).maybeSingle(),
  ]);
  // FIXED — all three queries discarded their error. A failed score lookup
  // rendered as `current: null`, which the admin UI shows as "not yet scored"
  // for a farmer who is in fact scored.
  for (const r of [scoreRes, histRes, farmerRes]) {
    if (r.error) throw r.error;
  }
  if (!farmerRes.data) return notFound(res, 'Farmer not found');
  return ok(res, {
    farmer: farmerRes.data,
    current: scoreRes.data,
    history: histRes.data || [],
  });
}

async function listCooperativeScores(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  const { tier } = req.query;
  let q = sb.from('cooperative_credit_scores').select(`*, cooperatives(id, public_id, name, state, lga)`, { count: 'exact' });
  if (tier) q = q.eq('cooperative_tier', tier);
  q = q.order('average_score', { ascending: false }).range(from, to);
  const { data, count, error } = await q;
  if (error) throw error;
  return paginated(res, data || [], { page, pageSize, total: count || 0 });
}

async function getCooperativeScore(req, res) {
  const sb = supabaseAdmin();
  const [scoreRes, coopRes, members] = await Promise.all([
    sb.from('cooperative_credit_scores').select('*').eq('cooperative_id', req.params.cooperativeId).maybeSingle(),
    sb.from('cooperatives').select('*').eq('id', req.params.cooperativeId).maybeSingle(),
    sb.from('farmers').select(`id, full_name, credit_scores(final_credit_score, credit_tier)`).eq('cooperative_id', req.params.cooperativeId),
  ]);
  for (const r of [scoreRes, coopRes, members]) {
    if (r.error) throw r.error;
  }
  if (!coopRes.data) return notFound(res, 'Cooperative not found');
  return ok(res, {
    cooperative: coopRes.data,
    score: scoreRes.data,
    members: members.data || [],
  });
}

async function recalcFarmer(req, res) {
  const result = await recalculateFarmerScore(req.params.farmerId, { triggerReason: 'admin_manual' });
  return ok(res, result);
}

async function recalcCooperative(req, res) {
  const result = await recalculateCooperativeScore(req.params.cooperativeId);
  return ok(res, result);
}

/**
 * Credit Report — the lender-facing aggregated report for one cooperative or farmer.
 * Includes score, breakdown, trends, loan + repayment history, risk flags.
 */
async function farmerCreditReport(req, res) {
  const sb = supabaseAdmin();
  const farmerId = req.params.farmerId;

  // FIXED — AUTHORISATION HOLE. `partner.routes.js` mounts this endpoint under
  // the comment "Credit reports — partner-scoped (enforced in
  // credit.controller.js)". Nothing here enforced anything: any partner user
  // could pull the complete credit file for ANY farmer in the system by id,
  // including the raw `farmers` row (NIN, BVN, phone, address, date of birth),
  // every loan, every repayment, every field note.
  //
  // The scope applied is the same one `partner.controller.search` already
  // uses: a farmer named in a financing request forwarded to this partner, or
  // a member of a cooperative so forwarded. Partners keep their read-only
  // directory browse (`/partner/farmers`) — that is deliberate per the route
  // comments — but the full credit file is now restricted to their portfolio.
  const viewerIsPartner = isPartner(req.user);
  if (viewerIsPartner) {
    const allowed = await partnerMaySeeFarmer(sb, req.user.partnerId, farmerId);
    if (!allowed) {
      return forbidden(res, 'This farmer is not in your organization\'s portfolio');
    }
  }

  const [farmer, score, history, financings, repayments, deliveries, productions, marketAccess, fieldNotes] = await Promise.all([
    sb.from('farmers').select(`*, cooperatives(id, public_id, name, state, lga), farm_profiles(*)`).eq('id', farmerId).maybeSingle(),
    sb.from('credit_scores').select('*').eq('farmer_id', farmerId).maybeSingle(),
    // FIXED — these five had no `.limit()`. PostgREST silently truncates an
    // un-ranged select at `db-max-rows` (1000 by default) with NO error, so a
    // long-running farmer's report quietly dropped the oldest history and the
    // report presented the remainder as complete. Explicit limits make the
    // cap visible and intentional.
    sb.from('credit_score_history').select('final_score, credit_tier, calculated_at').eq('farmer_id', farmerId).order('calculated_at', { ascending: true }).limit(500),
    sb.from('financing_requests').select('*').eq('farmer_id', farmerId).order('created_at', { ascending: false }).limit(200),
    sb.from('repayment_records').select('*').eq('farmer_id', farmerId).eq('voided', false).order('payment_date', { ascending: false }).limit(1000),
    sb.from('produce_deliveries').select('*').eq('farmer_id', farmerId).order('date_delivered', { ascending: false }).limit(20),
    sb.from('seasonal_productions').select('*').eq('farmer_id', farmerId).order('expected_harvest_date', { ascending: true, nullsFirst: true }).limit(200),
    sb.from('market_access_records').select('*').eq('farmer_id', farmerId).order('season_year', { ascending: true, nullsFirst: true }).limit(200),
    /*
      FIELD NOTES ARE INTERNAL. THEY ARE NOT READ FOR A PARTNER AT ALL.

      A field note is the agent's own account of a visit — what the farmer
      said, what the agent suspected, who else was on the plot. Heabron
      decided (29 Nov 2026) that no partner organisation sees them, and the
      safest way to honour that is not to load them: a row that was never
      fetched cannot be leaked by a later change to the response, a log line
      or an export. The admin report is unchanged.
    */
    viewerIsPartner
      ? Promise.resolve({ data: null, error: null })
      : sb.from('field_notes').select('*').eq('farmer_id', farmerId).order('event_date', { ascending: false }).limit(500),
  ]);
  for (const r of [farmer, score, history, financings, repayments, deliveries, productions, marketAccess, fieldNotes]) {
    if (r.error) throw r.error;
  }
  if (!farmer.data) return notFound(res, 'Farmer not found');

  /**
   * HAS THIS FARMER BEEN ASSESSED AT ALL?
   *
   * The scorer runs for every farmer, and a farmer with no recorded season
   * and no financing scores 0 — which `tierForScore` reads as Grade D, the
   * At-Risk tier. So a farmer onboarded yesterday reached a lender's screen
   * carrying the worst grade in the system and a red banner saying their
   * score was at risk, on the strength of no evidence whatsoever.
   *
   * That is not an assessment the platform has made; it is the absence of
   * one. The two mean opposite things to a lender and must not look alike.
   * `scoreStatus` says which it is, decided by the evidence rather than by
   * the number, so a client does not have to infer "unscored" from a zero.
   *
   * Note what this deliberately does NOT do: a first-cycle farmer WITH a
   * recorded season IS assessed, and can be Grade D on production alone.
   * That is a real signal from real data and it stands.
   */
  const hasEvidence =
    (productions.data?.length || 0) > 0 || (financings.data?.length || 0) > 0;
  const scoreStatus = score.data && hasEvidence ? 'scored' : 'unscored';

  const flags = [];
  if (score.data?.has_active_default) flags.push({ type: 'active_default', severity: 'high', message: 'Has an outstanding loan past its due date' });
  // Only where there is something to be at risk about — see `scoreStatus`.
  if (scoreStatus === 'scored' && score.data?.credit_tier === 'D') {
    flags.push({ type: 'low_tier', severity: 'medium', message: 'Score is in the At-Risk tier' });
  }
  // FIXED — `Number(h.final_score)` on a NULL history row produced NaN, and
  // `NaN < x - 10` is false, so a score drop immediately after a NULL entry
  // was never flagged. Non-numeric entries are dropped before comparing.
  const recentScores = (history.data || [])
    .map((h) => Number(h.final_score))
    .filter((n) => Number.isFinite(n))
    .slice(-3);
  if (recentScores.length === 3 && recentScores[2] < recentScores[0] - 10) {
    flags.push({ type: 'score_drop', severity: 'medium', message: 'Score dropped 10+ points over the last 3 calculations' });
  }

  return ok(res, {
    subject: farmer.data,
    score: score.data,
    scoreStatus,
    trend: history.data || [],
    financingHistory: financings.data || [],
    repaymentHistory: repayments.data || [],
    recentDeliveries: deliveries.data || [],
    seasonalProductions: productions.data || [],
    marketAccess: marketAccess.data || [],
    /*
      Absent for a partner, rather than an empty array.

      The difference matters to the client: an empty array says "this farmer
      has no notes", which invites a lender to conclude nothing was observed.
      A missing key says "notes are not part of your report", and the portal
      drops the tab entirely instead of offering an empty one.
    */
    ...(viewerIsPartner ? {} : { fieldNotes: fieldNotes.data || [] }),
    riskFlags: flags,
  });
}

async function cooperativeCreditReport(req, res) {
  const sb = supabaseAdmin();
  const id = req.params.cooperativeId;

  // Same authorisation hole as `farmerCreditReport` — see the note there.
  if (isPartner(req.user)) {
    const allowed = await partnerMaySeeCooperative(sb, req.user.partnerId, id);
    if (!allowed) {
      return forbidden(res, 'This cooperative is not in your organization\'s portfolio');
    }
  }

  const [coop, score, farmers, financings, history] = await Promise.all([
    sb.from('cooperatives').select('*').eq('id', id).maybeSingle(),
    sb.from('cooperative_credit_scores').select('*').eq('cooperative_id', id).maybeSingle(),
    sb.from('farmers').select(`id, public_id, full_name, gender, lga, nin_verification_status, credit_scores(final_credit_score, credit_tier), farm_profiles(crop_type, farm_size_acres)`).eq('cooperative_id', id).limit(5000),
    sb.from('financing_requests').select('*').eq('cooperative_id', id).order('created_at', { ascending: false }).limit(500),
    // NOTE (not fixed — see AUDIT_BACKEND.md "Open"): `credit_score_history`
    // holds one row PER FARMER per recalculation, tagged with the farmer's
    // cooperative. So this "cooperative score trend" is actually a stream of
    // individual farmers' scores interleaved, not the cooperative average over
    // time. Correcting it needs a cooperative-level history table; changing
    // the shape here would break the dashboard chart that consumes it.
    sb.from('credit_score_history').select('final_score, calculated_at').eq('cooperative_id', id).order('calculated_at', { ascending: true }).limit(1000),
  ]);
  for (const r of [coop, score, farmers, financings, history]) {
    if (r.error) throw r.error;
  }
  if (!coop.data) return notFound(res, 'Cooperative not found');
  return ok(res, {
    cooperative: coop.data,
    score: score.data,
    members: farmers.data || [],
    financingHistory: financings.data || [],
    scoreTrend: history.data || [],
  });
}

/* ────────────────────────────────────── the scoring model itself */

/**
 * What model is in force, and how far behind the stored scores are.
 *
 * The formula lives in one place in the code, so it is reported from
 * there rather than typed out again here: a description that can drift
 * from the arithmetic it describes is worse than no description.
 */
async function creditModel(req, res) {
  const status = await staleCount();
  return ok(res, {
    ...status,
    batchSize: BATCH_SIZE,
    formula: {
      // Robinson's worked example: 80 and 90 give 85.
      final: '(Production Score + Repayment Score) / 2',
      production: 'min(actual yield / benchmark yield, 1.0) x 100',
      repayment: 'Repayment rate (60) + Timeliness (25) + Default history (15), out of 100',
      firstCycle: 'Production only, capped at 84 until a repayment exists',
      tiers: TIER_THRESHOLDS,
    },
  });
}

/**
 * Re-score one slice of the farmers an older model last touched.
 *
 * Deliberately NOT "recalculate everything in one request": this runs on
 * a function with a wall-clock limit, and a long run would be killed
 * part-way with no record of where it stopped. The caller repeats until
 * `remaining` is zero; a farmer counts as done once their row carries the
 * current model version, so an interrupted run simply resumes.
 */
async function recalcStaleFarmers(req, res) {
  const result = await rescoreBatch({});

  await logActivity({
    actor: req.user,
    action: 'credit_model_rescore_batch',
    entityType: 'credit_score',
    entityId: null,
    metadata: {
      modelVersion: MODEL_VERSION,
      processed: result.processed,
      failed: result.failed,
      remaining: result.remaining,
    },
    req,
  });

  return ok(res, result);
}

/** The cooperatives no farmer re-score reached — the empty ones. */
async function recalcStaleCooperatives(req, res) {
  const result = await rescoreCooperatives({});

  await logActivity({
    actor: req.user,
    action: 'credit_model_rescore_cooperatives',
    entityType: 'credit_score',
    entityId: null,
    metadata: {
      modelVersion: MODEL_VERSION,
      processed: result.processed,
      failed: result.failed,
      remaining: result.remaining,
    },
    req,
  });

  return ok(res, result);
}

module.exports = {
  creditModel,
  recalcStaleFarmers,
  recalcStaleCooperatives,
  listFarmerScores,
  getFarmerScore,
  listCooperativeScores,
  getCooperativeScore,
  recalcFarmer,
  recalcCooperative,
  farmerCreditReport,
  cooperativeCreditReport,
};
