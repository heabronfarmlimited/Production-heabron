'use strict';

const { supabaseAdmin } = require('../config/supabase');
const { ok, notFound, forbidden } = require('../utils/response');
const { sumColumn, fetchAllRows } = require('../utils/pagination');
const { chunk } = require('../utils/profiles');
const { normaliseCrop, plantingWindow } = require('../services/crop-calendar');
const { loanPrincipal } = require('../services/credit-score');
const { partnerVisibleIds } = require('../services/partner-access');
const { summarizeFarms, toFarmList, cooperativeLandTotal } = require('../services/farms');
const logger = require('../utils/logger');

// ============================================================================
// DASHBOARDS
// ============================================================================

/**
 * Count rows by status with cheap HEAD counts instead of pulling every row.
 *
 * FIXED — both dashboards did `select('id, status')` over the WHOLE
 * `financing_requests` table and tallied the statuses in JavaScript. Besides
 * transferring the entire table on every dashboard load, PostgREST truncates
 * an un-ranged select at `db-max-rows` (1000 by default) and reports NO error,
 * so past 1000 requests the status counts silently became "the first 1000
 * rows" and stopped growing — on the screen the whole team manages from.
 */
const FINANCING_STATUSES = ['pending', 'approved', 'rejected', 'disbursed', 'completed'];

async function countByStatus(sb, table, statuses, extra) {
  const counts = {};
  await Promise.all(
    statuses.map(async (status) => {
      let q = sb.from(table).select('id', { count: 'exact', head: true }).eq('status', status);
      if (extra) q = extra(q);
      const { count, error } = await q;
      if (error) throw error;
      counts[status] = count || 0;
    })
  );
  return counts;
}

async function agentDashboard(req, res) {
  const sb = supabaseAdmin();
  const userId = req.user.userId;

  const [coopCount, farmerCount, deliveryCount, financingCounts, recentActivity, landRes] = await Promise.all([
    sb.from('cooperatives').select('id', { count: 'exact', head: true }).eq('created_by_agent_id', userId),
    sb.from('farmers').select('id', { count: 'exact', head: true }).eq('created_by_agent_id', userId),
    sb.from('produce_deliveries').select('id', { count: 'exact', head: true }).eq('logged_by_agent_id', userId),
    countByStatus(sb, 'financing_requests', FINANCING_STATUSES, (q) => q.eq('submitted_by_agent_id', userId)),
    sb.from('activity_logs').select('*').eq('actor_id', userId).order('created_at', { ascending: false }).limit(15),
    // v2 home tiles: land recorded, and how many farmers still have no farm
    // area. The second number is the one an agent acts on — a farmer without
    // an area cannot be credit-scored, so it is work outstanding rather than
    // a statistic.
    sb
      .from('farmers')
      .select('id, farm_profiles(id, farm_size_acres, computed_area_acres, is_primary, created_at)')
      .eq('created_by_agent_id', userId)
      .limit(5000),
  ]);

  // FIXED — every count query discarded its error, so a transient database
  // failure rendered as a confident dashboard of zeroes.
  for (const r of [coopCount, farmerCount, deliveryCount, recentActivity, landRes]) {
    if (r.error) throw r.error;
  }

  const farmerRows = landRes.data || [];
  const land = cooperativeLandTotal(farmerRows);
  // A farmer with a farm row but no acreage on any of them: the record looks
  // complete on the list screen but cannot be scored.
  const farmersWithoutArea = farmerRows.filter((f) => {
    const summary = summarizeFarms(f.farm_profiles);
    return summary.farmCount > 0 && summary.totalAcres === 0;
  }).length;

  return ok(res, {
    cooperatives: coopCount.count || 0,
    farmers: farmerCount.count || 0,
    deliveries: deliveryCount.count || 0,
    financing: financingCounts,
    recentActivity: recentActivity.data || [],
    land: {
      total_land_acres: land.total_land_acres,
      farm_count: land.farm_count,
      farmers_with_farms: land.members_with_farms,
      // Two different gaps, deliberately separate: no farm record at all,
      // versus a farm record with no area. The first needs onboarding
      // finished, the second needs a measurement.
      farmers_without_farms: land.members_without_farms,
      farmers_without_area: farmersWithoutArea,
    },
  });
}

/**
 * The youth ceiling, in years, inclusive.
 *
 * Must match `admin_farmer_demographics()` in migration 020. Reported to the
 * client so the dashboard can label the band from the server rather than
 * printing "18-35" in the UI and drifting from what is actually counted.
 */
const YOUTH_MAX_AGE = 35;
const YOUTH_MIN_AGE = 18;

/**
 * Farmer counts by age band and gender, for the admin dashboard.
 *
 * One grouped scan in the database rather than paging every farmer row into
 * Node to count them — the mistake the money totals on this same dashboard
 * made once, where the figure was the sum of the first 1000 rows and then
 * stopped moving.
 *
 * Returns null rather than throwing when the function is not there yet. A
 * dashboard that 500s because one card's migration has not been run is worse
 * than a dashboard with one card missing, and this deploys ahead of the
 * migration by design.
 */
async function farmerDemographics(sb) {
  const { data, error } = await sb.rpc('admin_farmer_demographics');
  if (error) {
    logger.warn({ err: error.message }, 'farmer demographics unavailable (migration 020 not run?)');
    return null;
  }

  const empty = () => ({ male: 0, female: 0, unknown: 0, total: 0 });
  const out = {
    youth: empty(),
    adult: empty(),
    minor: empty(),
    unknown: empty(),
  };

  for (const row of data || []) {
    const band = out[row.age_band];
    if (!band) continue;
    const n = Number(row.farmer_count) || 0;
    const gender = ['male', 'female'].includes(row.gender) ? row.gender : 'unknown';
    band[gender] += n;
    band.total += n;
  }

  const total = Object.values(out).reduce((sum, b) => sum + b.total, 0);

  return {
    ...out,
    total,
    /*
     * What is NOT known, stated rather than hidden.
     *
     * The four headline numbers have to add up to the farmer count on the
     * same screen. If a farmer with no date of birth simply vanished from
     * this card, somebody would eventually add the four figures, find they
     * are short, and stop believing the dashboard.
     */
    missingData: {
      age: out.unknown.total,
      gender: out.youth.unknown + out.adult.unknown + out.minor.unknown + out.unknown.unknown,
    },
    band: { youthMinAge: YOUTH_MIN_AGE, youthMaxAge: YOUTH_MAX_AGE },
  };
}

/**
 * WHAT THE PARTNERS ARE DOING, ACROSS ALL OF THEM, FOR HEABRON.
 *
 * An admin could open one insurer and see their book, or one supplier and
 * see theirs, but nowhere on the platform answered the questions Heabron
 * actually asks: how many of our farmers are insured, what premium has
 * been written through us, how many tonnes have been aggregated, how much
 * input has been sold. Those are the numbers that go in a funder report,
 * and they were being assembled by hand from four screens.
 *
 * ONE QUERY PER TABLE, COUNTED IN THE DATABASE WHERE IT CAN BE
 *
 * `head: true` with `count: 'exact'` returns a count and no rows, which is
 * what the counts here want. The sums cannot be done that way over
 * PostgREST, so those rows are read — scoped to the statuses that count,
 * and capped. The cap is the honest weakness of this card and is why
 * `truncated` is returned: a figure built from the first N rows that
 * silently stops moving is the exact fault this dashboard's money totals
 * had once before.
 *
 * STATUS RULES MATCH THE PARTNER-FACING DASHBOARDS
 *
 * Premium is `active` and `expired` policies; a sale is a supplier order
 * that is not a draft and not cancelled. If these drifted from the
 * partners' own screens, an insurer and Heabron would quote different
 * premium at each other, which is worse than either figure being absent.
 */
const PARTNER_ROLLUP_CAP = 20000;

async function partnerRollup(sb) {
  const cap = PARTNER_ROLLUP_CAP;

  const [policies, claims, orders, intake, partners] = await Promise.all([
    sb.from('insurance_policies').select('farmer_id, cooperative_id, premium, status').limit(cap),
    sb.from('insurance_claims').select('status, claimed_amount, assessed_amount').limit(cap),
    sb.from('supplier_orders').select('farmer_id, status, total_amount').limit(cap),
    sb.from('processor_intake').select('farmer_id, net_weight_kg, amount').limit(cap),
    sb.from('partners').select('org_type, status').limit(cap),
  ]);

  for (const res of [policies, claims, orders, intake, partners]) {
    // A card that is missing is better than a card that is wrong, and this
    // one is allowed to be missing: the rest of the dashboard still loads.
    if (res.error) return null;
  }

  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };

  // --- insurance ---------------------------------------------------------
  const EARNED = new Set(['active', 'expired']);
  const insuredFarmers = new Set();
  // A policy may be written over a whole cooperative instead of one farmer,
  // and those members are insured too. Counting only farmer_id would have
  // reported a group insurer as covering nobody, so both are returned and
  // the card shows them side by side rather than adding them together.
  const insuredCooperatives = new Set();
  let premium = 0;
  let activePolicies = 0;
  for (const p of policies.data || []) {
    const inForce = p.status !== 'quoted';
    if (inForce && p.farmer_id) insuredFarmers.add(p.farmer_id);
    if (inForce && p.cooperative_id) insuredCooperatives.add(p.cooperative_id);
    if (EARNED.has(p.status)) premium += num(p.premium);
    if (p.status === 'active') activePolicies += 1;
  }
  let claimsPaid = 0;
  let claimsPaidCount = 0;
  for (const c of claims.data || []) {
    if (c.status !== 'paid') continue;
    claimsPaidCount += 1;
    claimsPaid += c.assessed_amount === null || c.assessed_amount === undefined
      ? num(c.claimed_amount)
      : num(c.assessed_amount);
  }

  // --- input supply ------------------------------------------------------
  const SOLD = new Set(['placed', 'confirmed', 'dispatched', 'failed_delivery', 'delivered']);
  const buyingFarmers = new Set();
  let salesValue = 0;
  let orderCount = 0;
  for (const o of orders.data || []) {
    if (!SOLD.has(o.status)) continue;
    orderCount += 1;
    salesValue += num(o.total_amount);
    if (o.farmer_id) buyingFarmers.add(o.farmer_id);
  }

  // --- offtake -----------------------------------------------------------
  const supplyingFarmers = new Set();
  let offtakeKg = 0;
  let offtakeValue = 0;
  for (const r of intake.data || []) {
    offtakeKg += num(r.net_weight_kg);
    offtakeValue += num(r.amount);
    if (r.farmer_id) supplyingFarmers.add(r.farmer_id);
  }

  // --- who the partners are ---------------------------------------------
  // org_type was added in migration 014, so organisations onboarded before it
  // can still be null. They are counted as unassigned rather than dropped —
  // four type counts that do not add up to the total is the kind of silent
  // gap this card exists to close.
  const byType = { financial_institution: 0, insurance: 0, supplier: 0, processor: 0, unassigned: 0 };
  let activePartners = 0;
  for (const p of partners.data || []) {
    if (byType[p.org_type] === undefined) byType.unassigned += 1;
    else byType[p.org_type] += 1;
    // user_status is pending/active/suspended/rejected — there is no
    // 'approved'. Asking for one would have counted zero live partners.
    if (p.status === 'active') activePartners += 1;
  }

  const hitCap = [policies, claims, orders, intake].some((r) => (r.data || []).length >= cap);

  return {
    organisations: { byType, active: activePartners, total: (partners.data || []).length },
    insurance: {
      farmersCovered: insuredFarmers.size,
      cooperativesCovered: insuredCooperatives.size,
      activePolicies,
      premiumCollected: Math.round(premium * 100) / 100,
      claimsPaid: Math.round(claimsPaid * 100) / 100,
      claimsPaidCount,
      // Null, not zero, with no premium: see the partner dashboard.
      lossRatio: premium > 0 ? Math.round((claimsPaid / premium) * 1000) / 10 : null,
    },
    supply: {
      farmersBuying: buyingFarmers.size,
      orders: orderCount,
      salesValue: Math.round(salesValue * 100) / 100,
    },
    offtake: {
      farmersSupplying: supplyingFarmers.size,
      tonnes: Math.round((offtakeKg / 1000) * 100) / 100,
      valuePaid: Math.round(offtakeValue * 100) / 100,
    },
    // True when a table hit the cap, so the page can say the figures are a
    // floor rather than presenting a short count as the whole truth.
    truncated: hitCap,
    cap,
  };
}

async function adminDashboard(req, res) {
  const sb = supabaseAdmin();

  const [
    farmers, cooperatives, agents, pendingApps, activeLoans, financingCounts, coopTiers, recentActivity,
    pendingSettlements, pendingPurchases, openDuplicates, pendingDataRequests, disbursedSum, repaidSum,
  ] = await Promise.all([
    sb.from('farmers').select('id', { count: 'exact', head: true }),
    sb.from('cooperatives').select('id', { count: 'exact', head: true }),
    sb.from('user_roles').select('user_id', { count: 'exact', head: true }).eq('role', 'field_agent'),
    sb.from('agent_applications').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    // Loan value in flight. Paged, because the un-ranged select below was
    // capped at 1000 rows and the figure quietly stopped being the total.
    sb.from('financing_requests')
      .select('loan_amount, approved_amount, disbursed_amount, status')
      .in('status', ['disbursed', 'approved'])
      .limit(5000),
    countByStatus(sb, 'financing_requests', FINANCING_STATUSES),
    sb.from('cooperative_credit_scores').select('cooperative_tier').limit(5000),
    sb.from('activity_logs').select('*').order('created_at', { ascending: false }).limit(20),
    // action-required queues
    sb.from('settlement_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    sb.from('wallet_transactions').select('id', { count: 'exact', head: true }).eq('source', 'cash_purchase').eq('status', 'pending'),
    // Two queues added with the identity and partner-access work. Left off
    // this list they would be invisible until someone thought to open the
    // page — and an unanswered duplicate flag means a farmer cannot be
    // registered at all.
    sb.from('identity_duplicate_flags').select('id', { count: 'exact', head: true }).eq('status', 'open'),
    sb.from('partner_data_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    // FIXED — real money figures. These two were plain un-ranged selects
    // whose rows were summed in JS, so BOTH headline money numbers on the
    // admin dashboard were "the sum of the first 1000 rows" and stayed frozen
    // once the platform passed that many transactions. `sumColumn` pages
    // through every row and rounds away binary-float drift.
    sumColumn(
      () => sb.from('wallet_transactions').select('amount').eq('source', 'admin_disbursement').eq('status', 'completed'),
      'amount'
    ),
    sumColumn(() => sb.from('repayment_records').select('amount_paid').eq('voided', false), 'amount_paid'),
  ]);

  for (const r of [farmers, cooperatives, agents, pendingApps, activeLoans, coopTiers, recentActivity, pendingSettlements, pendingPurchases, openDuplicates, pendingDataRequests]) {
    if (r.error) throw r.error;
  }
  if (disbursedSum.error) throw disbursedSum.error;
  const demographics = await farmerDemographics(sb);
  if (repaidSum.error) throw repaidSum.error;
  if (disbursedSum.truncated || repaidSum.truncated) {
    logger.warn('admin dashboard money totals hit the paging cap — figures are a lower bound');
  }

  const tierCounts = { A: 0, B: 0, C: 0, D: 0 };
  // FIXED — `tierCounts[r.cooperative_tier] += 1` on an unexpected tier value
  // evaluated `undefined + 1` and wrote NaN into the tier distribution chart.
  for (const r of coopTiers.data || []) {
    if (r.cooperative_tier && tierCounts[r.cooperative_tier] !== undefined) tierCounts[r.cooperative_tier] += 1;
  }

  // "totalDisbursed" historically meant loan value approved/disbursed — kept
  // for backward-compat. "actualDisbursedToAgents" is real cash moved.
  // FIXED — this summed `loan_amount` (what was REQUESTED) and called it
  // disbursed. A request approved at ₦200k against a ₦500k ask contributed
  // ₦500k to the headline "loan value in flight". `loanPrincipal` uses the
  // disbursed, then approved, then requested amount — the same definition the
  // credit engine and the repayment ledger now use.
  const totalDisbursed = Math.round(
    (activeLoans.data || []).reduce((s, r) => s + loanPrincipal(r), 0) * 100
  ) / 100;
  const actualDisbursedToAgents = disbursedSum.total;
  const totalRepaid = repaidSum.total;

  // Partner-wide totals. Awaited separately so a failure here cannot take
  // the rest of the dashboard down with it.
  const partnerTotals = await partnerRollup(sb).catch(() => null);

  return ok(res, {
    partnerTotals,
    totals: {
      farmers: farmers.count || 0,
      cooperatives: cooperatives.count || 0,
      fieldAgents: agents.count || 0,
      pendingApplications: pendingApps.count || 0,
    },
    financing: financingCounts,
    totalDisbursed,
    cooperativeTierDistribution: tierCounts,
    recentActivity: recentActivity.data || [],
    // NEW — admin work queue (things waiting on an admin decision)
    actionRequired: {
      financingRequests: financingCounts.pending || 0,
      agentApplications: pendingApps.count || 0,
      settlements: pendingSettlements.count || 0,
      purchaseProofs: pendingPurchases.count || 0,
      duplicateFlags: openDuplicates.count || 0,
      dataRequests: pendingDataRequests.count || 0,
    },
    // Youth / adult x male / female, from date_of_birth. Null when
    // migration 020 has not been run, so the card hides rather than the
    // whole dashboard failing.
    demographics,
    // NEW — real money-flow snapshot
    money: {
      loanValueInFlight: totalDisbursed,
      actualDisbursedToAgents,
      totalRepaid,
    },
  });
}

/**
 * THE INSURER'S BOOK.
 *
 * An insurance company does not lend. Until now every partner, whatever
 * they do, opened on the same screen: Outstanding, Repaid, Cooperatives
 * financed, "Your borrowers by grade". An underwriter has no borrowers and
 * nothing outstanding — the figures were not merely empty, they were
 * answers to questions nobody at that organisation had asked.
 *
 * These six are the ones Heabron specified, and the sixth is the one that
 * matters: loss ratio is what an underwriter is judged on.
 *
 * WHAT EACH FIGURE IS MADE OF, AND WHY
 *
 * The definitions are deliberate, because a loss ratio built on the wrong
 * denominator is worse than no loss ratio at all — it is a number that will
 * be quoted upwards.
 *
 *   Premium collected  Policies that were actually in force: `active` and
 *                      `expired`. A `quoted` policy was priced and never
 *                      sold, and `lapsed` means the premium was never paid
 *                      — counting either as income inflates the denominator
 *                      and flatters the loss ratio. `cancelled` is left out
 *                      for the same reason: cover ended early and what was
 *                      earned is a question this table cannot answer.
 *
 *   Claims paid        `assessed_amount` on claims marked `paid`, which is
 *                      the figure that was agreed, falling back to the
 *                      amount claimed where no assessment was recorded.
 *                      Those fallbacks are counted and reported, because a
 *                      paid claim with no assessed amount is a data gap and
 *                      the loss ratio rests on it.
 *
 *   Loss ratio         Paid over collected, as a percentage, and NULL when
 *                      no premium has been collected. Not zero: zero reads
 *                      as a flawless book. An insurer with no premium and
 *                      no claims has no loss ratio, and the card says so.
 */
async function insurancePartnerDashboard(sb, partnerId) {
  const [policies, claims] = await Promise.all([
    sb
      .from('insurance_policies')
      .select('id, farmer_id, cooperative_id, premium, status, end_date')
      .eq('partner_id', partnerId)
      .limit(10000),
    sb
      .from('insurance_claims')
      .select('id, status, claimed_amount, assessed_amount')
      .eq('partner_id', partnerId)
      .limit(10000),
  ]);
  if (policies.error) throw policies.error;
  if (claims.error) throw claims.error;

  const policyRows = policies.data || [];
  const claimRows = claims.data || [];

  const EARNED = new Set(['active', 'expired']);
  const today = new Date().toISOString().slice(0, 10);

  const farmersCovered = new Set();
  const cooperativesCovered = new Set();
  let premiumCollected = 0;
  let premiumQuoted = 0;
  let activePolicies = 0;
  let activePastEndDate = 0;
  const policyStatus = { quoted: 0, active: 0, expired: 0, cancelled: 0, lapsed: 0 };

  for (const p of policyRows) {
    if (policyStatus[p.status] !== undefined) policyStatus[p.status] += 1;

    // A quote is not cover, so it does not make somebody a covered farmer.
    if (p.status !== 'quoted') {
      if (p.farmer_id) farmersCovered.add(p.farmer_id);
      if (p.cooperative_id) cooperativesCovered.add(p.cooperative_id);
    }

    const premium = Number(p.premium);
    if (Number.isFinite(premium) && premium > 0) {
      if (EARNED.has(p.status)) premiumCollected += premium;
      if (p.status === 'quoted') premiumQuoted += premium;
    }

    if (p.status === 'active') {
      activePolicies += 1;
      // Still marked active with its cover period behind it. Not an error
      // here — a flag for whoever runs the book.
      if (p.end_date && p.end_date < today) activePastEndDate += 1;
    }
  }

  let claimsPaidAmount = 0;
  let claimsPaidCount = 0;
  let claimsOpen = 0;
  let paidWithoutAssessment = 0;
  const claimStatus = {
    submitted: 0, under_review: 0, approved: 0, rejected: 0, paid: 0, withdrawn: 0,
  };

  for (const c of claimRows) {
    if (claimStatus[c.status] !== undefined) claimStatus[c.status] += 1;
    if (c.status === 'submitted' || c.status === 'under_review') claimsOpen += 1;

    if (c.status === 'paid') {
      claimsPaidCount += 1;
      const assessed = Number(c.assessed_amount);
      if (Number.isFinite(assessed) && c.assessed_amount !== null) {
        claimsPaidAmount += assessed;
      } else {
        const claimed = Number(c.claimed_amount);
        if (Number.isFinite(claimed)) claimsPaidAmount += claimed;
        paidWithoutAssessment += 1;
      }
    }
  }

  premiumCollected = Math.round(premiumCollected * 100) / 100;
  claimsPaidAmount = Math.round(claimsPaidAmount * 100) / 100;

  return {
    kind: 'insurance',
    cover: {
      farmersCovered: farmersCovered.size,
      cooperativesCovered: cooperativesCovered.size,
      activePolicies,
      activePastEndDate,
      totalPolicies: policyRows.length,
      policyStatus,
    },
    book: {
      premiumCollected,
      // Priced and not yet sold. Not income, and never part of the ratio,
      // but it is the pipeline and the insurer will want to see it.
      premiumQuoted: Math.round(premiumQuoted * 100) / 100,
      claimsFiled: claimRows.length,
      claimsOpen,
      claimsPaidCount,
      claimsPaidAmount,
      paidWithoutAssessment,
      // Null, not 0 — see the note above.
      lossRatio: premiumCollected > 0
        ? Math.round((claimsPaidAmount / premiumCollected) * 1000) / 10
        : null,
      // The threshold Heabron named. Returned rather than hard-coded in the
      // page, so the line the card draws and the line described here cannot
      // drift apart.
      lossRatioWarnAbove: 70,
      claimStatus,
    },
  };
}

/**
 * Which planting season a date falls in.
 *
 * `supplier_orders` has no season column — it has `placed_at` — and two of
 * the figures an input supplier asked for are stated in seasons: orders
 * "this season", and repeat buyers who "bought last season and bought
 * again". So the season is derived from the date.
 *
 * Wet is April to October and dry is November to March, which is the split
 * the rest of this platform already uses (`season: wet | dry | all_year` on
 * supplier prices). A dry season spans the new year, so it is named for the
 * year it STARTED in: January 2027 belongs to Dry 2026, not Dry 2027.
 * Naming it for the calendar year would split one buying season in two and
 * make every January customer look like a new one.
 *
 * This is a derivation, not a record. If Heabron runs seasons on different
 * months, this is the one function to change.
 */
function seasonOf(value) {
  const d = value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  const month = d.getUTCMonth() + 1; // 1-12
  const year = d.getUTCFullYear();
  if (month >= 4 && month <= 10) return `Wet ${year}`;
  return `Dry ${month <= 3 ? year - 1 : year}`;
}

/**
 * THE INPUT SUPPLIER'S BOOK.
 *
 * Same fault as the insurer had: a company selling fertiliser opened the
 * portal and was shown Outstanding, Repaid and "Your borrowers by grade".
 *
 * WHAT COUNTS AS A SALE
 *
 * `placed`, `confirmed`, `dispatched` and `delivered`. A `draft` is not an
 * order yet — it is a basket somebody is still filling — and a `cancelled`
 * order is not revenue. Counting either would overstate the one figure a
 * supplier checks their own books against.
 *
 * WHAT THIS CANNOT ANSWER, AND DOES NOT PRETEND TO
 *
 * "Pending deliveries — orders PAID but not yet delivered". There is no
 * payment on `supplier_orders`: no paid flag, no paid_at, no amount
 * received. What is returned is every accepted order that has not been
 * delivered, which is the closest honest answer, and the field is named for
 * what it actually counts rather than for what was asked.
 */
async function supplierPartnerDashboard(sb, partnerId, visible) {
  const orders = await sb
    .from('supplier_orders')
    .select('id, farmer_id, cooperative_id, status, total_amount, placed_at, created_at, delivered_at, expected_date')
    .eq('partner_id', partnerId)
    .limit(10000);
  if (orders.error) throw orders.error;
  const orderRows = orders.data || [];

  // A sale is an order that was actually placed and not called off.
  const SOLD = new Set(['placed', 'confirmed', 'dispatched', 'delivered']);
  // Accepted and not yet in the farmer's hands. See the note above: this is
  // NOT "paid and undelivered", because payment is not recorded anywhere.
  const AWAITING = new Set(['placed', 'confirmed', 'dispatched']);

  const sold = orderRows.filter((o) => SOLD.has(o.status));
  const soldIds = sold.map((o) => o.id);

  /*
    The line items behind those orders. `supplier_order_items` has no
    partner_id — it hangs off the order — so the ids are collected first and
    read in chunks. One `.in()` carrying every order id overflows the
    PostgREST request URL on a real book, and that failure is silent: the
    chart comes back empty and looks like a supplier who has sold nothing.
  */
  const items = [];
  for (const group of chunk(soldIds)) {
    if (!group.length) continue;
    const res = await sb
      .from('supplier_order_items')
      .select('order_id, product_id, name_at_order, quantity, unit_price, line_total, supplier_products(name, category, unit)')
      .in('order_id', group)
      .limit(10000);
    if (res.error) throw res.error;
    items.push(...(res.data || []));
  }

  /*
    Where the buyers are and what they grow. An order names a farmer or a
    cooperative, and neither carries a state or a crop, so both are read
    here — in chunks, for the same reason as above.
  */
  const farmerIds = [...new Set(sold.map((o) => o.farmer_id).filter(Boolean))];
  const coopIds = [...new Set(sold.map((o) => o.cooperative_id).filter(Boolean))];
  const farmerById = new Map();
  const coopById = new Map();

  for (const group of chunk(farmerIds)) {
    if (!group.length) continue;
    const res = await sb
      .from('farmers')
      // `farm_size_acres` too: the forecast divides this supplier's past
      // sales by the acres they sold into, to get an observed per-acre rate.
      .select('id, state, farm_profiles(crop_type, farm_size_acres, is_primary)')
      .in('id', group)
      .limit(10000);
    if (res.error) throw res.error;
    for (const f of res.data || []) farmerById.set(f.id, f);
  }
  for (const group of chunk(coopIds)) {
    if (!group.length) continue;
    const res = await sb.from('cooperatives').select('id, state').in('id', group).limit(10000);
    if (res.error) throw res.error;
    for (const c of res.data || []) coopById.set(c.id, c);
  }

  /** The crop a farmer is primarily on, for "what do maize farmers buy". */
  const cropOf = (farmer) => {
    const profiles = Array.isArray(farmer?.farm_profiles) ? farmer.farm_profiles : [];
    const primary = profiles.find((p) => p.is_primary) || profiles[0];
    return primary?.crop_type || null;
  };

  const money = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };
  /*
    `orders` counts DISTINCT orders, not rows added.

    The card says "₦14,200,000 across 196 orders". One order carrying two
    lines of the same product — a farmer buying two pack sizes — would have
    counted twice, and the page would have claimed more customers for that
    product than there were.
  */
  const add = (map, key, value, qty = 0, orderId = null) => {
    const row = map.get(key) || { value: 0, quantity: 0, orderIds: new Set() };
    row.value += value;
    row.quantity += qty;
    if (orderId) row.orderIds.add(orderId);
    map.set(key, row);
  };

  const farmersReached = new Set();
  const cooperativesReached = new Set();
  const seasonsByFarmer = new Map();
  const byState = new Map();
  const byCrop = new Map();
  const byStatus = { draft: 0, placed: 0, confirmed: 0, dispatched: 0, delivered: 0, cancelled: 0 };

  let salesValue = 0;
  let awaitingDelivery = 0;
  let deliveredCount = 0;
  let overdueDelivery = 0;
  const today = new Date().toISOString().slice(0, 10);
  const thisSeason = seasonOf(new Date().toISOString());
  let ordersThisSeason = 0;

  for (const o of orderRows) {
    if (byStatus[o.status] !== undefined) byStatus[o.status] += 1;
    if (AWAITING.has(o.status)) {
      awaitingDelivery += 1;
      // Promised by a date that has gone. The supplier's actual headache.
      if (o.expected_date && o.expected_date < today) overdueDelivery += 1;
    }
    if (o.status === 'delivered') deliveredCount += 1;
    if (!SOLD.has(o.status)) continue;

    const amount = money(o.total_amount);
    salesValue += amount;

    const season = seasonOf(o.placed_at || o.created_at);
    if (season && season === thisSeason) ordersThisSeason += 1;

    if (o.farmer_id) {
      farmersReached.add(o.farmer_id);
      if (season) {
        const seen = seasonsByFarmer.get(o.farmer_id) || new Set();
        seen.add(season);
        seasonsByFarmer.set(o.farmer_id, seen);
      }
    }
    if (o.cooperative_id) cooperativesReached.add(o.cooperative_id);

    const state = o.farmer_id
      ? farmerById.get(o.farmer_id)?.state
      : coopById.get(o.cooperative_id)?.state;
    add(byState, state || 'Not recorded', amount, 0, o.id);

    const crop = o.farmer_id ? cropOf(farmerById.get(o.farmer_id)) : null;
    add(byCrop, crop || 'Not recorded', amount, 0, o.id);
  }

  /*
    A repeat buyer bought in one season and came back in another. Counting
    "more than one order" instead would call somebody who ordered twice in
    the same week a returning customer, which is not what the figure is for.
  */
  let repeatBuyers = 0;
  for (const seasons of seasonsByFarmer.values()) if (seasons.size > 1) repeatBuyers += 1;

  const byProduct = new Map();
  const byCategory = new Map();
  for (const it of items) {
    const value = money(it.line_total) || money(it.quantity) * money(it.unit_price);
    const qty = money(it.quantity);
    const product = Array.isArray(it.supplier_products) ? it.supplier_products[0] : it.supplier_products;
    // `name_at_order` is what the product was called when it was sold, and
    // it is the right label: a product renamed last month must not rewrite
    // the history of what was bought under the old name.
    add(byProduct, it.name_at_order || product?.name || 'Unnamed product', value, qty, it.order_id);
    add(byCategory, product?.category || 'other', value, qty, it.order_id);
  }

  const rank = (map, limit) =>
    [...map.entries()]
      .map(([label, v]) => ({
        label,
        value: Math.round(v.value * 100) / 100,
        quantity: Math.round(v.quantity * 100) / 100,
        orders: v.orderIds.size,
      }))
      .sort((a, b) => b.value - a.value)
      .slice(0, limit);

  const products = rank(byProduct, 8);

  /*
    ADOPTION, BY STATE AND NOTHING FINER.

    Heabron's decision: state level only, no pins, no farm locations shared
    with a partner. So this answers "of the farmers released to you in Kano,
    how many have ever bought from you" — which is the question a supplier
    is actually asking when they ask for an adoption map, and it needs no
    coordinates at all.

    The released population is every farmer granted directly plus every
    farmer in a granted cooperative. Reading it is the only reason this
    function touches the farmer table beyond its own buyers.
  */
  const releasedByState = new Map();
  const buyersByState = new Map();
  const releasedFarmerIds = new Set(visible?.farmerIds || []);
  const coopIdList = [...(visible?.cooperativeIds || [])];

  const noteReleased = (row) => {
    if (!row || releasedByState.has(`seen:${row.id}`)) return;
    releasedByState.set(`seen:${row.id}`, true);
    const key = row.state || 'Not recorded';
    releasedByState.set(key, (releasedByState.get(key) || 0) + 1);
    if (farmersReached.has(row.id)) buyersByState.set(key, (buyersByState.get(key) || 0) + 1);
  };

  for (const group of chunk([...releasedFarmerIds])) {
    if (!group.length) continue;
    const res = await sb.from('farmers').select('id, state').in('id', group).limit(20000);
    if (res.error) throw res.error;
    for (const row of res.data || []) noteReleased(row);
  }
  for (const group of chunk(coopIdList)) {
    if (!group.length) continue;
    const res = await sb.from('farmers').select('id, state').in('cooperative_id', group).limit(20000);
    if (res.error) throw res.error;
    for (const row of res.data || []) noteReleased(row);
  }

  const adoption = [...releasedByState.entries()]
    // The `seen:` keys are the de-duplication ledger, not states.
    .filter(([key]) => !key.startsWith('seen:'))
    .map(([state, released]) => {
      const buyers = buyersByState.get(state) || 0;
      return {
        label: state,
        released,
        buyers,
        // Null rather than 0 where nobody has been released: no denominator,
        // so no rate. 0% would read as a state that rejected the product.
        rate: released > 0 ? Math.round((buyers / released) * 1000) / 10 : null,
      };
    })
    .sort((a, b) => b.released - a.released)
    .slice(0, 12);

  /*
    SEASON DEMAND FORECAST.

    Built only from things Heabron holds, as instructed:

      acres     the released farmers' own farm sizes, by crop and state
      timing    `plantingWindow` — the one piece of outside knowledge here,
                kept in its own file so an agronomist can correct it
      rate      THIS supplier's observed sales per acre, from their own
                past orders for that crop

    The rate is the important choice. A published fertiliser recommendation
    would be a number nobody here can stand behind, and a supplier buys
    stock against this. Their own history is defensible: it is what farmers
    growing that crop actually bought from them, per acre, last time.

    So a crop they have never sold into gets NO forecast — the row says the
    demand is unknown rather than guessing it — and every row carries the
    acres and the rate it was built from, so the number can be argued with.
  */
  const acresByCropState = new Map();
  const acresSoldInto = new Map();

  for (const group of chunk([...releasedFarmerIds])) {
    if (!group.length) continue;
    const res = await sb
      .from('farmers')
      .select('id, state, farm_profiles(crop_type, farm_size_acres, is_primary)')
      .in('id', group)
      .limit(20000);
    if (res.error) throw res.error;
    for (const row of res.data || []) collectAcres(row, acresByCropState);
  }
  for (const group of chunk(coopIdList)) {
    if (!group.length) continue;
    const res = await sb
      .from('farmers')
      .select('id, state, farm_profiles(crop_type, farm_size_acres, is_primary)')
      .in('cooperative_id', group)
      .limit(20000);
    if (res.error) throw res.error;
    for (const row of res.data || []) collectAcres(row, acresByCropState);
  }

  // How many acres of each crop this supplier has already sold into, so the
  // observed rate has a denominator.
  for (const o of sold) {
    if (!o.farmer_id) continue;
    const farmer = farmerById.get(o.farmer_id);
    const crop = normaliseCrop(cropOf(farmer));
    const acres = acresOf(farmer);
    if (!crop || !(acres > 0)) continue;
    const key = `${crop}|${o.id}`;
    if (acresSoldInto.has(key)) continue;
    acresSoldInto.set(key, true);
    acresSoldInto.set(crop, (acresSoldInto.get(crop) || 0) + acres);
  }

  // Quantity sold per crop, by product category.
  const qtyByCropCategory = new Map();
  const itemsByOrder = new Map();
  for (const it of items) {
    const list = itemsByOrder.get(it.order_id) || [];
    list.push(it);
    itemsByOrder.set(it.order_id, list);
  }
  for (const o of sold) {
    if (!o.farmer_id) continue;
    const crop = normaliseCrop(cropOf(farmerById.get(o.farmer_id)));
    if (!crop) continue;
    for (const it of itemsByOrder.get(o.id) || []) {
      const product = Array.isArray(it.supplier_products) ? it.supplier_products[0] : it.supplier_products;
      const category = product?.category || 'other';
      const key = `${crop}::${category}`;
      qtyByCropCategory.set(key, (qtyByCropCategory.get(key) || 0) + money(it.quantity));
    }
  }

  const forecast = [];
  for (const [key, acres] of acresByCropState.entries()) {
    const [crop, state] = key.split('::');
    const window = plantingWindow(crop);
    if (!window.known || !window.plantsSoon) continue;

    const soldAcres = acresSoldInto.get(crop) || 0;
    const needs = [];
    if (soldAcres > 0) {
      for (const [k, qty] of qtyByCropCategory.entries()) {
        const [c, category] = k.split('::');
        if (c !== crop || !(qty > 0)) continue;
        needs.push({
          category,
          perAcre: Math.round((qty / soldAcres) * 100) / 100,
          expected: Math.round(acres.acres * (qty / soldAcres)),
        });
      }
      needs.sort((a, b) => b.expected - a.expected);
    }

    forecast.push({
      crop,
      state,
      farmers: acres.farmers,
      acres: Math.round(acres.acres * 100) / 100,
      plantingFrom: window.startsOn,
      // Empty where this supplier has never sold into this crop. The page
      // says so rather than printing a zero that looks like no demand.
      needs: needs.slice(0, 3),
      basedOnAcres: Math.round(soldAcres * 100) / 100,
    });
  }
  forecast.sort((a, b) => b.acres - a.acres);

  return {
    kind: 'supplier',
    reach: {
      farmersReached: farmersReached.size,
      cooperativesReached: cooperativesReached.size,
      // How many they COULD sell to: everything Heabron has released.
      farmersReachable: visible?.farmerIds?.size ?? 0,
      repeatBuyers,
    },
    sales: {
      totalOrders: sold.length,
      ordersThisSeason,
      season: thisSeason,
      salesValue: Math.round(salesValue * 100) / 100,
      deliveredCount,
      // Named for what it counts. Payment is not recorded on an order.
      awaitingDelivery,
      overdueDelivery,
      topProduct: products[0] || null,
      byStatus,
    },
    charts: {
      byProduct: products,
      byCategory: rank(byCategory, 8),
      byState: rank(byState, 8),
      byCrop: rank(byCrop, 8),
    },
    adoption,
    forecast: forecast.slice(0, 10),
    forecastHorizonDays: 90,
  };
}

/** One farmer's primary crop and acreage, into the crop x state tally. */
function collectAcres(row, into) {
  const profiles = Array.isArray(row?.farm_profiles) ? row.farm_profiles : [];
  const primary = profiles.find((p) => p.is_primary) || profiles[0];
  const crop = normaliseCrop(primary?.crop_type);
  const acres = Number(primary?.farm_size_acres);
  if (!crop || !Number.isFinite(acres) || acres <= 0) return;
  const key = `${crop}::${row.state || 'Not recorded'}`;
  const cur = into.get(key) || { acres: 0, farmers: 0 };
  cur.acres += acres;
  cur.farmers += 1;
  into.set(key, cur);
}

/** The acreage behind a farmer's primary farm, or 0. */
function acresOf(farmer) {
  const profiles = Array.isArray(farmer?.farm_profiles) ? farmer.farm_profiles : [];
  const primary = profiles.find((p) => p.is_primary) || profiles[0];
  const n = Number(primary?.farm_size_acres);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Grades A to D as a number, so they can be averaged.
 *
 * A processor's "average quality score" has to come from somewhere, and
 * what Heabron actually records is a letter: `quality_grade` on a delivery,
 * `grade` on an intake. Four points for an A down to one for a D, averaged,
 * and reported BOTH as the number and as the letter it rounds to — because
 * "3.4" means nothing on its own and "B" alone hides which way it is
 * drifting.
 *
 * Anything that is not one of the four letters is not scored. A free-text
 * grade of "good" is somebody's opinion, and quietly reading it as a B
 * would put an invented number into an average the processor prices on.
 */
const GRADE_POINTS = Object.freeze({ A: 4, B: 3, C: 2, D: 1 });

function gradePoints(grade) {
  if (!grade) return null;
  const key = String(grade).trim().toUpperCase();
  return GRADE_POINTS[key] ?? null;
}

function pointsToGrade(points) {
  if (!Number.isFinite(points) || points <= 0) return null;
  if (points >= 3.5) return 'A';
  if (points >= 2.5) return 'B';
  if (points >= 1.5) return 'C';
  return 'D';
}

/**
 * THE AGGREGATOR'S BOOK.
 *
 * The third and last partner type that was being shown a lending
 * dashboard. An offtaker does not lend, insure or sell inputs — they buy
 * produce at a weighbridge — so the figures are tonnes, quality and what
 * is still standing in a field.
 *
 * WHAT IS REAL HERE AND WHAT IS NOT
 *
 * Heabron asked for a harvest forecast "based on heabron satellite +
 * planting date". There is no satellite crop analytics in this platform:
 * `services/satellite` fetches static map IMAGERY for a farm's
 * coordinates, which is a picture, not an NDVI reading. So the forecast is
 * built from what farmers and agents actually recorded — the expected
 * harvest date and expected yield on `seasonal_productions` — and it says
 * so on the card. A tonnage attributed to satellite analysis we do not
 * perform would be a number nobody could defend, and a processor books
 * trucks and warehouse space against it.
 */
async function processorPartnerDashboard(sb, partnerId, visible) {
  const intake = await sb
    .from('processor_intake')
    .select('id, farmer_id, cooperative_id, crop, net_weight_kg, gross_weight_kg, moisture_pct, grade, price_per_kg, amount, received_at')
    .eq('partner_id', partnerId)
    .limit(20000);
  if (intake.error) throw intake.error;
  const rows = intake.data || [];

  // Where the produce came from. An intake names a farmer or a cooperative,
  // and neither carries a state, so both are read in chunks.
  const farmerIds = [...new Set(rows.map((r) => r.farmer_id).filter(Boolean))];
  const coopIds = [...new Set(rows.map((r) => r.cooperative_id).filter(Boolean))];
  const stateOfFarmer = new Map();
  const stateOfCoop = new Map();
  for (const group of chunk(farmerIds)) {
    if (!group.length) continue;
    const res = await sb.from('farmers').select('id, state').in('id', group).limit(20000);
    if (res.error) throw res.error;
    for (const f of res.data || []) stateOfFarmer.set(f.id, f.state);
  }
  for (const group of chunk(coopIds)) {
    if (!group.length) continue;
    const res = await sb.from('cooperatives').select('id, state').in('id', group).limit(20000);
    if (res.error) throw res.error;
    for (const c of res.data || []) stateOfCoop.set(c.id, c.state);
  }

  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };

  const suppliers = new Set();
  const byCrop = new Map();
  const byState = new Map();
  const qualityByMonth = new Map();
  const priceByMonth = new Map();

  let totalKg = 0;
  let totalValue = 0;
  let gradePointSum = 0;
  let gradedCount = 0;
  let moistureSum = 0;
  let moistureCount = 0;

  const addTo = (map, key, kg, value) => {
    const row = map.get(key) || { kg: 0, value: 0, loads: 0 };
    row.kg += kg;
    row.value += value;
    row.loads += 1;
    map.set(key, row);
  };

  for (const r of rows) {
    const kg = num(r.net_weight_kg);
    const value = num(r.amount);
    totalKg += kg;
    totalValue += value;
    if (r.farmer_id) suppliers.add(r.farmer_id);

    const crop = normaliseCrop(r.crop) || 'Not recorded';
    addTo(byCrop, crop, kg, value);

    const state = r.farmer_id ? stateOfFarmer.get(r.farmer_id) : stateOfCoop.get(r.cooperative_id);
    addTo(byState, state || 'Not recorded', kg, value);

    const points = gradePoints(r.grade);
    if (points !== null) {
      gradePointSum += points;
      gradedCount += 1;
    }
    if (r.moisture_pct !== null && r.moisture_pct !== undefined && Number.isFinite(Number(r.moisture_pct))) {
      moistureSum += Number(r.moisture_pct);
      moistureCount += 1;
    }

    // Month buckets for the two trends. Keyed YYYY-MM so they sort.
    const month = r.received_at ? String(r.received_at).slice(0, 7) : null;
    if (month) {
      if (points !== null) {
        const q = qualityByMonth.get(month) || { sum: 0, n: 0 };
        q.sum += points;
        q.n += 1;
        qualityByMonth.set(month, q);
      }
      // Weighted by weight, not a mean of prices: one 50kg load at a high
      // price must not move the line as much as a 20-tonne one.
      const price = num(r.price_per_kg);
      if (price > 0 && kg > 0) {
        const p = priceByMonth.get(month) || { value: 0, kg: 0 };
        p.value += price * kg;
        p.kg += kg;
        priceByMonth.set(month, p);
      }
    }
  }

  const averageGradePoints = gradedCount > 0
    ? Math.round((gradePointSum / gradedCount) * 100) / 100
    : null;

  /*
    WHAT IS STILL STANDING IN A FIELD.

    From `seasonal_productions` — the expected harvest date and expected
    yield that agents record — for the farmers released to this processor.
    Not from satellite: see the note on this function.
  */
  const releasedFarmerIds = new Set(visible?.farmerIds || []);
  const coopIdList = [...(visible?.cooperativeIds || [])];
  const releasedIds = new Set(releasedFarmerIds);
  for (const group of chunk(coopIdList)) {
    if (!group.length) continue;
    const res = await sb.from('farmers').select('id, state').in('cooperative_id', group).limit(20000);
    if (res.error) throw res.error;
    for (const f of res.data || []) {
      releasedIds.add(f.id);
      if (!stateOfFarmer.has(f.id)) stateOfFarmer.set(f.id, f.state);
    }
  }
  for (const group of chunk([...releasedFarmerIds])) {
    if (!group.length) continue;
    const res = await sb.from('farmers').select('id, state').in('id', group).limit(20000);
    if (res.error) throw res.error;
    for (const f of res.data || []) if (!stateOfFarmer.has(f.id)) stateOfFarmer.set(f.id, f.state);
  }

  const productions = [];
  for (const group of chunk([...releasedIds])) {
    if (!group.length) continue;
    const res = await sb
      .from('seasonal_productions')
      .select('id, farmer_id, crop, expected_harvest_date, expected_yield_tonnes, actual_yield_tonnes')
      .in('farmer_id', group)
      .limit(20000);
    if (res.error) throw res.error;
    productions.push(...(res.data || []));
  }

  const today = new Date();
  const dayKey = (d) => d.toISOString().slice(0, 10);
  const plus = (days) => {
    const d = new Date(today);
    d.setUTCDate(d.getUTCDate() + days);
    return dayKey(d);
  };
  const todayKey = dayKey(today);
  const in14 = plus(14);
  const in30 = plus(30);
  const in60 = plus(60);

  let tonnes14 = 0;
  let tonnes30 = 0;
  let farmers14 = 0;
  let overdueTonnes = 0;
  let overdueFarmers = 0;
  const forecastRows = new Map();

  for (const p of productions) {
    // Already harvested and recorded: not standing, not coming.
    if (p.actual_yield_tonnes !== null && p.actual_yield_tonnes !== undefined) continue;
    const date = p.expected_harvest_date;
    if (!date) continue;
    const tonnes = num(p.expected_yield_tonnes);
    if (!(tonnes > 0)) continue;

    if (date < todayKey) {
      // Ready — the date has gone — and nothing has come in against it.
      // This is the "harvest ready but not yet picked up" headache.
      overdueTonnes += tonnes;
      overdueFarmers += 1;
      continue;
    }
    if (date <= in14) {
      tonnes14 += tonnes;
      farmers14 += 1;
    }
    if (date <= in30) tonnes30 += tonnes;
    if (date <= in60) {
      const crop = normaliseCrop(p.crop) || 'Not recorded';
      const state = stateOfFarmer.get(p.farmer_id) || 'Not recorded';
      const key = `${crop}::${state}`;
      const row = forecastRows.get(key) || { crop, state, tonnes: 0, farmers: 0, from: date };
      row.tonnes += tonnes;
      row.farmers += 1;
      if (date < row.from) row.from = date;
      forecastRows.set(key, row);
    }
  }

  const rank = (map, limit) =>
    [...map.entries()]
      .map(([label, v]) => ({
        label,
        kg: Math.round(v.kg * 100) / 100,
        tonnes: Math.round((v.kg / 1000) * 100) / 100,
        value: Math.round(v.value * 100) / 100,
        loads: v.loads,
      }))
      .sort((a, b) => b.kg - a.kg)
      .slice(0, limit);

  const months = [...new Set([...qualityByMonth.keys(), ...priceByMonth.keys()])].sort().slice(-12);

  /*
   * THE ORDER BOOK, AND THE THREE TABLES THAT READ OFF IT.
   *
   * Collections and payments both hang off an LPO, so one read of the
   * order table answers three of the four tables this screen shows: what
   * is committed, what is owed, and what has been advanced. The fourth —
   * what has come in — is the intake already read above.
   *
   * Names are resolved once for every id on all three tables rather than
   * per table, because the same farmer appears on an order, a collection
   * and a payment, and three lookups of the same name is three round
   * trips for one answer.
   */
  const [lpoRes, payRes] = await Promise.all([
    sb
      .from('processor_lpos')
      .select('id, lpo_no, farmer_id, cooperative_id, crop, season, quantity_kg, price_per_kg, total_amount, status, expected_date, collected_kg, collected_value, amount_paid, advance_paid, created_at')
      .eq('partner_id', partnerId)
      .order('created_at', { ascending: false })
      .limit(5000),
    sb
      .from('processor_payments')
      .select('id, payment_no, lpo_id, kind, amount, paid_at, method')
      .eq('partner_id', partnerId)
      .order('paid_at', { ascending: false })
      .limit(5000),
  ]);
  if (lpoRes.error) throw lpoRes.error;
  if (payRes.error) throw payRes.error;

  const lpoRows = lpoRes.data || [];
  const payRows = payRes.data || [];
  const lpoById = new Map(lpoRows.map((l) => [l.id, l]));

  const SETTLED = new Set(['paid', 'cancelled']);
  let committedKg = 0;
  let committedValue = 0;
  let owed = 0;
  let atRisk = 0;
  let openOrders = 0;
  for (const l of lpoRows) {
    if (SETTLED.has(l.status)) continue;
    openOrders += 1;
    committedKg += num(l.quantity_kg);
    committedValue += num(l.total_amount);
    const collected = num(l.collected_value);
    // What is owed rests on what was actually collected once anything
    // has been: paying the ordered value after a short delivery pays for
    // crop that never arrived.
    const payable = collected > 0 ? collected : num(l.total_amount);
    owed += Math.max(0, payable - num(l.amount_paid));
    // Money already out against crop that has not come in. The figure the
    // whole advance-tracking exists to produce.
    if (collected <= 0) atRisk += num(l.advance_paid);
  }

  // Names for every subject on the three tables, in one pass each.
  //
  // The union of the order subjects and the intake subjects, not just the
  // orders'. Most deliveries arrive without an order — walk-ins, and
  // everything recorded before the order book existed — and naming only
  // the ones with an LPO would leave the collections table full of blanks
  // on exactly the rows an aggregator reads most.
  const nameFarmerIds = [
    ...new Set([...lpoRows.map((l) => l.farmer_id), ...farmerIds].filter(Boolean)),
  ];
  const nameCoopIds = [
    ...new Set([...lpoRows.map((l) => l.cooperative_id), ...coopIds].filter(Boolean)),
  ];
  const nameOf = new Map();
  for (const group of chunk(nameFarmerIds)) {
    if (!group.length) continue;
    const res = await sb.from('farmers').select('id, full_name').in('id', group).limit(20000);
    if (res.error) throw res.error;
    for (const f of res.data || []) nameOf.set(`farmer:${f.id}`, f.full_name);
  }
  for (const group of chunk(nameCoopIds)) {
    if (!group.length) continue;
    const res = await sb.from('cooperatives').select('id, name').in('id', group).limit(20000);
    if (res.error) throw res.error;
    for (const c of res.data || []) nameOf.set(`cooperative:${c.id}`, c.name);
  }
  const supplierName = (row) =>
    (row.farmer_id && nameOf.get(`farmer:${row.farmer_id}`)) ||
    (row.cooperative_id && nameOf.get(`cooperative:${row.cooperative_id}`)) ||
    null;

  const lpoTable = lpoRows
    .filter((l) => !SETTLED.has(l.status))
    .slice(0, 25)
    .map((l) => {
      const collected = num(l.collected_value);
      const payable = collected > 0 ? collected : num(l.total_amount);
      return {
        id: l.id,
        lpoNo: l.lpo_no,
        supplier: supplierName(l),
        crop: l.crop,
        season: l.season,
        status: l.status,
        expectedDate: l.expected_date,
        quantityKg: num(l.quantity_kg),
        collectedKg: num(l.collected_kg),
        value: num(l.total_amount),
        outstanding: Math.round(Math.max(0, payable - num(l.amount_paid)) * 100) / 100,
        atRisk: collected > 0 ? 0 : Math.round(num(l.advance_paid) * 100) / 100,
      };
    });

  const paymentsTable = payRows.slice(0, 25).map((p) => {
    const l = lpoById.get(p.lpo_id);
    return {
      id: p.id,
      paymentNo: p.payment_no,
      lpoNo: l?.lpo_no || null,
      supplier: l ? supplierName(l) : null,
      crop: l?.crop || null,
      kind: p.kind,
      amount: num(p.amount),
      method: p.method,
      paidAt: p.paid_at,
    };
  });

  // What has come in, most recent first. Read from the intake already
  // loaded rather than queried again.
  const collectionsTable = [...rows]
    .sort((a, b) => String(b.received_at).localeCompare(String(a.received_at)))
    .slice(0, 25)
    .map((r) => ({
      id: r.id,
      crop: r.crop,
      grade: r.grade,
      netKg: num(r.net_weight_kg),
      amount: num(r.amount),
      receivedAt: r.received_at,
      supplier:
        (r.farmer_id && nameOf.get(`farmer:${r.farmer_id}`)) ||
        (r.cooperative_id && nameOf.get(`cooperative:${r.cooperative_id}`)) ||
        null,
    }));

  return {
    kind: 'processor',
    offtake: {
      suppliers: suppliers.size,
      suppliersReachable: releasedIds.size,
      totalKg: Math.round(totalKg * 100) / 100,
      totalTonnes: Math.round((totalKg / 1000) * 100) / 100,
      totalValue: Math.round(totalValue * 100) / 100,
      loads: rows.length,
    },
    quality: {
      // Null, not zero: an unscored book has no average, and 0 would read
      // as the worst produce anybody has ever delivered.
      averagePoints: averageGradePoints,
      averageGrade: pointsToGrade(averageGradePoints),
      gradedLoads: gradedCount,
      ungradedLoads: rows.length - gradedCount,
      averageMoisture: moistureCount > 0 ? Math.round((moistureSum / moistureCount) * 100) / 100 : null,
    },
    harvest: {
      tonnes14: Math.round(tonnes14 * 100) / 100,
      tonnes30: Math.round(tonnes30 * 100) / 100,
      farmers14,
      // Expected date passed, nothing recorded against it.
      overdueTonnes: Math.round(overdueTonnes * 100) / 100,
      overdueFarmers,
      // Named so nobody reads this as a satellite product.
      source: 'recorded_expectations',
      forecast: [...forecastRows.values()]
        .map((r) => ({ ...r, tonnes: Math.round(r.tonnes * 100) / 100 }))
        .sort((a, b) => b.tonnes - a.tonnes)
        .slice(0, 10),
    },
    orders: {
      open: openOrders,
      committedKg: Math.round(committedKg * 100) / 100,
      committedTonnes: Math.round((committedKg / 1000) * 100) / 100,
      committedValue: Math.round(committedValue * 100) / 100,
      outstanding: Math.round(owed * 100) / 100,
      // Advances against crop that has not arrived.
      atRisk: Math.round(atRisk * 100) / 100,
    },
    tables: {
      lpos: lpoTable,
      collections: collectionsTable,
      payments: paymentsTable,
    },
    charts: {
      byCrop: rank(byCrop, 8),
      byState: rank(byState, 8),
      qualityTrend: months
        .filter((m) => qualityByMonth.has(m))
        .map((m) => {
          const q = qualityByMonth.get(m);
          return { month: m, points: Math.round((q.sum / q.n) * 100) / 100, loads: q.n };
        }),
      priceTrend: months
        .filter((m) => priceByMonth.has(m))
        .map((m) => {
          const p = priceByMonth.get(m);
          return { month: m, pricePerKg: Math.round((p.value / p.kg) * 100) / 100, kg: Math.round(p.kg) };
        }),
    },
  };
}

async function partnerDashboard(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;

  // FIXED — this used to count every cooperative and every farmer on the
  // platform and label them "on the CoopScore network". Partners no longer
  // browse the platform; they see what has been granted to them and what
  // they are financing. A headline figure of 1,248 farmers, to an
  // institution that has been given forty, is both wrong and a disclosure
  // of the platform's size that nobody decided to make.
  const visible = await partnerVisibleIds(sb, partnerId);

  /*
    An underwriter gets the underwriting book, and none of the lending
    queries below are run for them — a loan read on behalf of an insurer is
    work done to produce a figure that cannot mean anything to them.

    `kind` tells the portal which dashboard it is looking at. Only insurance
    branches today; supplier and processor still fall through to the lending
    view, which is wrong for it in exactly the same way and is noted in
    the handover rather than guessed at here.
  */
  const forOrgType = {
    insurance: () => insurancePartnerDashboard(sb, partnerId),
    supplier: () => supplierPartnerDashboard(sb, partnerId, visible),
    processor: () => processorPartnerDashboard(sb, partnerId, visible),
  }[req.user.orgType];

  if (forOrgType) {
    const book = await forOrgType();
    return ok(res, {
      ...book,
      totals: {
        cooperativesVisible: visible.cooperativeIds.size,
        farmersVisible: visible.farmerIds.size,
      },
    });
  }

  const [forwarded] = await Promise.all([
    // FIXED — a second query re-fetched the approved subset only to sum it,
    // duplicating rows already in `forwarded`. One read now, and every query
    // here had its error discarded (a failure rendered as an empty portfolio).
    sb
      .from('financing_requests')
      .select('id, loan_amount, approved_amount, disbursed_amount, status, partner_decision, cooperative_id')
      .eq('forwarded_to_partner_id', partnerId)
      .limit(5000),
  ]);
  if (forwarded.error) throw forwarded.error;

  const rows = forwarded.data || [];
  const totals = { requestsPending: 0, requestsApproved: 0, requestsRejected: 0, totalApprovedAmount: 0 };
  let approvedAmount = 0;
  for (const r of rows) {
    if (r.partner_decision === 'approved') {
      totals.requestsApproved += 1;
      // FIXED — summed `approved_amount || loan_amount`, falling back to the
      // amount REQUESTED when no approved amount was set, which overstated
      // the lender's committed capital. Shared `loanPrincipal` definition.
      approvedAmount += loanPrincipal(r);
    } else if (r.partner_decision === 'rejected') totals.requestsRejected += 1;
    else totals.requestsPending += 1;
  }
  totals.totalApprovedAmount = Math.round(approvedAmount * 100) / 100;

  // Total repaid + repayment rate across this partner's funded loans.
  const fundedLoanIds = rows
    .filter((r) => r.partner_decision === 'approved' || ['disbursed', 'completed'].includes(r.status))
    .map((r) => r.id);
  let totalRepaid = 0;
  if (fundedLoanIds.length) {
    // FIXED — one `.in()` carrying every funded loan id, with the error
    // discarded. A large portfolio overflowed the PostgREST request URL, the
    // error vanished, and the lender was shown ₦0 repaid against real
    // outstanding loans — a 0% repayment rate on a performing book.
    for (const group of chunk(fundedLoanIds)) {
      const { data: reps, error: repErr } = await sb
        .from('repayment_records')
        .select('amount_paid')
        .in('financing_request_id', group)
        .eq('voided', false)
        .limit(5000);
      if (repErr) throw repErr;
      for (const r of reps || []) {
        const n = Number(r.amount_paid);
        if (Number.isFinite(n) && n > 0) totalRepaid += n;
      }
    }
    totalRepaid = Math.round(totalRepaid * 100) / 100;
  }
  const totalOutstanding = Math.max(0, Math.round((totals.totalApprovedAmount - totalRepaid) * 100) / 100);
  const repaymentRate = totals.totalApprovedAmount > 0
    ? Math.round((totalRepaid / totals.totalApprovedAmount) * 1000) / 10
    : 0;

  const financedCoopIds = [...new Set(rows.map((r) => r.cooperative_id).filter(Boolean))];
  const riskDistribution = { A: 0, B: 0, C: 0, D: 0 };
  if (financedCoopIds.length) {
    for (const group of chunk(financedCoopIds)) {
      const { data: tiers, error: tierErr } = await sb
        .from('cooperative_credit_scores')
        .select('cooperative_tier')
        .in('cooperative_id', group);
      if (tierErr) throw tierErr;
      for (const r of tiers || []) {
        // FIXED — `riskDistribution[tier] += 1` on an unexpected tier value
        // evaluated `undefined + 1`, writing NaN into the lender's risk chart.
        if (r.cooperative_tier && riskDistribution[r.cooperative_tier] !== undefined) {
          riskDistribution[r.cooperative_tier] += 1;
        }
      }
    }
  }

  return ok(res, {
    // Named so the portal does not have to infer which dashboard it holds
    // by probing for keys.
    kind: 'lending',
    totals: {
      ...totals,
      // Records this organisation may actually open.
      cooperativesVisible: visible.cooperativeIds.size,
      farmersVisible: visible.farmerIds.size,
    },
    money: {
      totalLoaned: totals.totalApprovedAmount,
      totalRepaid,
      totalOutstanding,
      repaymentRate, // percentage, 1 decimal
    },
    riskDistribution,
  });
}

// ============================================================================
// PDF EXPORT DATA ENDPOINTS
// ----------------------------------------------------------------------------
// The frontend renders these to PDF (see the 3 screenshots: Agent / Farmer /
// Coop). The backend just returns the structured data. All exports include
// the same shape: { generatedAt, subject, counts, crops?, tables: {...} }.
//
// Authorization:
//   - Agent export: field_agent sees own data; admin can pass ?agentId=...
//   - Farmer export: field_agent only for farmers they created; admin any
//   - Cooperative export: field_agent only for coops they created; admin any
// ============================================================================

/**
 * How many distinct crops a farmer actually grows.
 *
 * FIXED — the exports reported `cropsCount: f.farm_profiles?.length || 0`,
 * which counts farm_profile ROWS, not crops. A farmer has exactly one farm
 * profile, so every farmer's "crops" column on the PDF read 1 (or 0),
 * regardless of whether they grew one crop or six. The profile holds
 * `crop_type` plus a `secondary_crops` array — that is the real count.
 */
function cropsForFarmer(farmer) {
  const crops = new Set();
  for (const p of toFarmList(farmer?.farm_profiles)) {
    if (p?.crop_type) crops.add(String(p.crop_type).toLowerCase());
    for (const c of p?.secondary_crops || []) {
      if (c) crops.add(String(c).toLowerCase());
    }
  }
  return [...crops];
}

/**
 * Land per cooperative, summed from member farms.
 *
 * The v2 flow stopped collecting `cooperatives.estimated_land_size` (an agent
 * typed it, nothing checked it). The land total is derived instead: every
 * farm of every farmer still linked to the cooperative.
 *
 * One query for all cooperatives rather than one each, and scoped to the
 * cooperative rather than to the exporting agent — a cooperative's land is
 * all of its members' land, including members another agent onboarded.
 */
async function landByCooperative(sb, cooperativeIds) {
  const ids = [...new Set((cooperativeIds || []).filter(Boolean))];
  const totals = new Map();
  if (ids.length === 0) return totals;

  const rows = await fetchAllRows(() =>
    sb
      .from('farmers')
      .select('id, cooperative_id, farm_profiles(id, farm_size_acres, computed_area_acres, is_primary, created_at)')
      .in('cooperative_id', ids)
  );

  const byCoop = new Map();
  for (const farmer of rows || []) {
    const list = byCoop.get(farmer.cooperative_id) || [];
    list.push(farmer);
    byCoop.set(farmer.cooperative_id, list);
  }
  for (const id of ids) {
    totals.set(id, cooperativeLandTotal(byCoop.get(id) || []));
  }
  return totals;
}

async function agentExport(req, res) {
  const sb = supabaseAdmin();
  // This handler is mounted only on the admin router, so `req.user.role` is
  // never 'field_agent' here — the old ternary plus the unreachable
  // `forbidden()` guard below it were both dead. Kept explicit and simple:
  // an admin may export any agent, defaulting to themselves.
  const agentId = req.query.agentId || req.user.userId;

  const [profileRes, coopsRes, farmersRes, repaymentsRes, financingRes] = await Promise.all([
    sb.from('profiles').select('full_name, email, phone').eq('user_id', agentId).maybeSingle(),
    sb.from('cooperatives').select('id, name, lga, state, total_members, crops_supported, cooperative_tier').eq('created_by_agent_id', agentId).order('created_at', { ascending: false }).limit(1000),
    sb.from('farmers').select('id, full_name, cooperative_id, credit_score, cooperatives(public_id, name), farm_profiles(id, farm_size_acres, computed_area_acres, crop_type, secondary_crops, is_primary, created_at)').eq('created_by_agent_id', agentId).limit(5000),
    sb.from('repayment_records').select('id, financing_request_id, amount_paid, payment_date, payment_method').eq('recorded_by_agent_id', agentId).order('payment_date', { ascending: false }).limit(50),
    sb.from('financing_requests').select('id, loan_amount, status, cooperative_id, created_at').eq('submitted_by_agent_id', agentId).limit(2000),
  ]);
  // FIXED — every query here discarded its error, so a failure produced a
  // plausible-looking but EMPTY export that an agent could hand to a lender.
  for (const r of [profileRes, coopsRes, farmersRes, repaymentsRes, financingRes]) {
    if (r.error) throw r.error;
  }

  const coopLand = await landByCooperative(sb, (coopsRes.data || []).map((c) => c.id));

  const farmers = (farmersRes.data || []).map((f) => {
    const summary = summarizeFarms(f.farm_profiles);
    return {
      id: f.id,
      name: f.full_name,
      cooperative: f.cooperatives?.name || null,
      cropsCount: cropsForFarmer(f).length,
      // FIXED — was `farm_profiles[0].farm_size_acres`: one arbitrary plot.
      // A farmer with several farms had the rest of their land missing from
      // the export an agent hands to a lender.
      farmSize: summary.totalAcres,
      farmCount: summary.farmCount,
      coopScore: Number(f.credit_score) || 0,
    };
  });

  const cooperatives = (coopsRes.data || []).map((c) => ({
    id: c.id,
    name: c.name,
    farmers: c.total_members || 0,
    location: [c.lga, c.state].filter(Boolean).join(', '),
    // Derived from member farms, not the retired `estimated_land_size`.
    landSizeAcres: coopLand.get(c.id)?.total_land_acres || 0,
    farmCount: coopLand.get(c.id)?.farm_count || 0,
    cropsCount: c.crops_supported?.length || 0,
    // FIXED — unscored cooperatives were exported as tier 'D' (high risk).
    tier: c.cooperative_tier || null,
  }));

  const repayments = (repaymentsRes.data || []).map((r) => ({
    loanRef: r.financing_request_id?.slice(0, 8) || '—',
    amountPaid: Number(r.amount_paid) || 0,
    date: r.payment_date,
    method: r.payment_method || '—',
  }));

  return ok(res, {
    generatedAt: new Date().toISOString(),
    // FIXED — fell back to a fabricated `{ full_name: 'Unknown agent' }`,
    // which printed "Unknown agent" onto an exported PDF as though it were
    // the agent's name. `null` lets the client render a real empty state.
    agent: profileRes.data || null,
    counts: {
      cooperatives: cooperatives.length,
      farmers: farmers.length,
      repayments: repayments.length,
      financingRequests: (financingRes.data || []).length,
    },
    tables: {
      cooperatives,
      farmers,
      repayments,
    },
  });
}

async function farmerExport(req, res) {
  const sb = supabaseAdmin();
  const farmerId = req.params.farmerId;

  const { data: farmer, error: farmerErr } = await sb
    .from('farmers')
    .select('*, cooperatives(id, public_id, name), farm_profiles(*), credit_scores(*)')
    .eq('id', farmerId)
    .maybeSingle();
  if (farmerErr) throw farmerErr;
  if (!farmer) return notFound(res, 'Farmer not found');
  if (req.user.role === 'field_agent' && farmer.created_by_agent_id !== req.user.userId) return forbidden(res);

  const [financingRes, repaymentsRes] = await Promise.all([
    sb.from('financing_requests').select('id, loan_amount, approved_amount, disbursed_amount, status, created_at').eq('farmer_id', farmerId).order('created_at', { ascending: false }).limit(500),
    sb.from('repayment_records').select('id, financing_request_id, amount_paid, payment_date, payment_method').eq('farmer_id', farmerId).eq('voided', false).order('payment_date', { ascending: false }).limit(1000),
  ]);
  for (const r of [financingRes, repaymentsRes]) {
    if (r.error) throw r.error;
  }

  // FIXED — took `farm_profiles[0]`: one arbitrary plot's acreage and only
  // that plot's crops. A farmer with several farms exported with part of
  // their land and part of their crop list missing.
  const farmSummary = summarizeFarms(farmer.farm_profiles);
  const crops = farmSummary.crops;

  const financingRequests = (financingRes.data || []).map((f) => ({
    loanRef: f.id.slice(0, 8),
    amount: loanPrincipal(f),
    date: (f.created_at || '').slice(0, 10),
    status: f.status,
  }));

  const repayments = (repaymentsRes.data || []).map((r) => ({
    loanRef: r.financing_request_id?.slice(0, 8) || '—',
    amountPaid: Number(r.amount_paid) || 0,
    date: r.payment_date,
    method: r.payment_method || '—',
  }));

  return ok(res, {
    generatedAt: new Date().toISOString(),
    farmer: {
      id: farmer.id,
      fullName: farmer.full_name,
      cooperative: farmer.cooperatives?.name || null,
      coopScore: Number(farmer.credit_score) || 0,
      // FIXED — defaulted an UNSCORED farmer to tier 'D'. 'D' is a real
      // assessment ("high risk"); a farmer with no score yet is not high
      // risk, they are unassessed, and printing 'D' on an export put a
      // judgement on the page that the model never made.
      coopTier: farmer.credit_tier || null,
    },
    counts: {
      // FIXED — hardcoded `cooperative: 1`, so a farmer with no cooperative
      // still exported as belonging to one.
      cooperative: farmer.cooperatives ? 1 : 0,
      crops: crops.length,
      farms: farmSummary.farmCount,
      landSizeAcres: farmSummary.totalAcres,
    },
    crops,
    tables: {
      financingRequests,
      repayments,
    },
  });
}

async function cooperativeExport(req, res) {
  const sb = supabaseAdmin();
  const cooperativeId = req.params.cooperativeId;

  const { data: coop, error: coopErr } = await sb
    .from('cooperatives')
    .select('*, cooperative_credit_scores(*)')
    .eq('id', cooperativeId)
    .maybeSingle();
  if (coopErr) throw coopErr;
  if (!coop) return notFound(res, 'Cooperative not found');
  if (req.user.role === 'field_agent' && coop.created_by_agent_id !== req.user.userId) return forbidden(res);

  const [farmersRes, financingRes, repaymentsRes] = await Promise.all([
    sb.from('farmers').select('id, full_name, credit_score, farm_profiles(id, farm_size_acres, computed_area_acres, crop_type, secondary_crops, is_primary, created_at)').eq('cooperative_id', cooperativeId).limit(5000),
    sb.from('financing_requests').select('id, loan_amount, approved_amount, disbursed_amount, status, created_at').eq('cooperative_id', cooperativeId).order('created_at', { ascending: false }).limit(1000),
    sb.from('repayment_records').select('id, financing_request_id, amount_paid, payment_date, payment_method, financing_requests!inner(cooperative_id)').eq('financing_requests.cooperative_id', cooperativeId).eq('voided', false).order('payment_date', { ascending: false }).limit(100),
  ]);
  for (const r of [farmersRes, financingRes, repaymentsRes]) {
    if (r.error) throw r.error;
  }

  // Land summed across each farmer's farms, and across the cooperative. The
  // cooperative's own `estimated_land_size` is retired (v2 flow); this is the
  // derived total.
  const coopLand = cooperativeLandTotal(farmersRes.data || []);
  const farmers = (farmersRes.data || []).map((f) => {
    const summary = summarizeFarms(f.farm_profiles);
    return {
      id: f.id,
      name: f.full_name,
      cropsCount: cropsForFarmer(f).length,
      farmSizeAcres: summary.totalAcres,
      farmCount: summary.farmCount,
      coopScore: Number(f.credit_score) || 0,
    };
  });

  // FIXED — this counted only `crop_type` and ignored `secondary_crops`, so a
  // cooperative's crop list on the export was systematically short.
  const crops = [...new Set((farmersRes.data || []).flatMap((f) => cropsForFarmer(f)))];

  const financingRequests = (financingRes.data || []).map((f) => ({
    loanRef: f.id.slice(0, 8),
    amount: loanPrincipal(f),
    date: (f.created_at || '').slice(0, 10),
    status: f.status,
  }));

  const repayments = (repaymentsRes.data || []).map((r) => ({
    loanRef: r.financing_request_id?.slice(0, 8) || '—',
    amountPaid: Number(r.amount_paid) || 0,
    date: r.payment_date,
    method: r.payment_method || '—',
  }));

  return ok(res, {
    generatedAt: new Date().toISOString(),
    cooperative: {
      id: coop.id,
      name: coop.name,
      // FIXED — an unscored cooperative was exported as tier 'D' (high risk).
      // Unassessed is not the same as bad; `null` lets the client say so.
      coopTier: coop.cooperative_tier || null,
      averageScore: Number(coop.average_credit_score) || 0,
    },
    counts: {
      farmers: farmers.length,
      crops: crops.length,
      repayments: repayments.length,
      financingRequests: financingRequests.length,
      // Derived from member farms (v2 flow); the cooperative no longer
      // carries an agent-entered estimate.
      landSizeAcres: coopLand.total_land_acres,
      farms: coopLand.farm_count,
      membersWithFarms: coopLand.members_with_farms,
      membersWithoutFarms: coopLand.members_without_farms,
    },
    crops,
    tables: {
      farmers,
      financingRequests,
      repayments,
    },
  });
}

module.exports = {
  agentDashboard,
  // Exported for scripts/verify-demographics.js. The shaping — which rows
  // land in which bucket, and what `missingData` counts — is the part that
  // can be wrong in a way nobody notices, so it is tested directly rather
  // than through the whole dashboard handler.
  farmerDemographics,
  // Exported for scripts/verify-insurance-dashboard.js: the loss ratio and
  // what feeds it are the figures an underwriter is judged on, so the
  // shaping is tested directly.
  insurancePartnerDashboard,
  supplierPartnerDashboard,
  processorPartnerDashboard,
  partnerRollup,
  seasonOf,
  YOUTH_MIN_AGE,
  YOUTH_MAX_AGE,
  adminDashboard,
  partnerDashboard,
  agentExport,
  farmerExport,
  cooperativeExport,
};
