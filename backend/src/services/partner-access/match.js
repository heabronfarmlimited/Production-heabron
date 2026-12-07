'use strict';

/**
 * Matching a partner's data request to COOPERATIVES.
 *
 * WHAT CHANGED AND WHY
 * --------------------
 * The request flow used to answer "who matches?" with a list of farmers,
 * by name, for an administrator to tick one by one. Two things were wrong
 * with that:
 *
 *   1. It disclosed farmers to the administrator — and, through the
 *      approval, to the partner — at the REQUEST stage, before any
 *      decision had been made. A partner asking "do you have 200 Soya
 *      Bean farmers in Nasarawa?" does not need to be told who they are
 *      in order to be told yes.
 *
 *   2. It did not answer the question that was asked. A partner asks for
 *      a NUMBER of farmers; a list of 200 names does not say which
 *      cooperatives can supply them or whether the number can be met at
 *      all.
 *
 * So this module answers at cooperative level: which cooperatives hold
 * farmers matching the commodity, grade and location, and HOW MANY each
 * holds. Nothing here ever returns a farmer's name, phone, NIN or any
 * other identifier — only counts. The farmer-level disclosure, if it ever
 * happens, is a later step between the partner and the cooperative.
 *
 * GRADE SEMANTICS
 * ---------------
 * A grade is a floor, not an exact match: a request for Grade B is met by
 * a Grade A farmer, who is a better risk, not a worse one. The admin
 * screen says "B or better" so this is not mistaken for an exact filter.
 */

const { fetchAllRows } = require('../../utils/pagination');
const consentRules = require('../consent/rules');

/** A -> 4 down to D -> 1, so "this grade or better" is one comparison. */
const TIER_ORDER = { A: 4, B: 3, C: 2, D: 1 };

/**
 * Read a request's criteria, old shape or new.
 *
 * Requests made before this flow changed carry `{ minTier, crops: [],
 * maxRecords }`. Reading only the new names would show every one of them
 * as an unfiltered request for zero farmers, which is both wrong and the
 * sort of wrong that looks like working software.
 */
function readCriteria(criteria = {}) {
  const commodity = criteria.commodity
    || (Array.isArray(criteria.crops) && criteria.crops.length === 1 ? criteria.crops[0] : null);

  return {
    commodity: commodity ? String(commodity).trim() : null,
    grade: criteria.grade || criteria.minTier || null,
    states: criteria.states || [],
    lgas: criteria.lgas || [],
    farmersNeeded: Number(criteria.farmersNeeded || criteria.maxRecords) || null,
    // Several crops can only come from an old request; kept so the admin
    // screen can show what was actually asked for.
    crops: criteria.crops || [],
  };
}

/** Grades at or above the requested floor, for a database-side filter. */
function gradesAtOrAbove(grade) {
  const floor = TIER_ORDER[grade] || 0;
  if (!floor) return null;
  return Object.keys(TIER_ORDER).filter((t) => TIER_ORDER[t] >= floor);
}

/*
 * How many farmer rows one request may pull before it stops and says so.
 *
 * `fetchAllRows` defaults to 200,000, which at a page a time is hundreds
 * of sequential round trips — comfortably past the 30-second client
 * timeout, and the request fails with no partial answer at all. A
 * matching request is a counting job: 25,000 farmers is far more than any
 * real request needs, and stopping there with `truncated: true` tells the
 * administrator the counts are a floor rather than silently hanging.
 */
const MAX_FARMER_ROWS = 25000;

/**
 * Farmers matching commodity, location and grade — counted per cooperative.
 *
 * The filtering is done BY THE DATABASE, not in JavaScript. The first
 * version of this read every farmer in the requested states and every
 * farm profile growing the commodity anywhere in the country, then
 * intersected the two sets here. On real data that is minutes of
 * sequential paging and a request that times out before it answers.
 *
 * `farm_profiles.farmer_id` references `farmers.id`, so PostgREST can
 * join them with `!inner` and apply the state, LGA and grade filters
 * across the join in one query.
 *
 * Still only three farmer columns: id, cooperative_id, credit_tier.
 */
async function matchingFarmerRows(sb, criteria) {
  const grades = gradesAtOrAbove(criteria.grade);

  const applyFarmerFilters = (q, prefix) => {
    const col = (name) => (prefix ? `${prefix}.${name}` : name);
    let out = q;
    if (criteria.states.length) out = out.in(col('state'), criteria.states);
    if (criteria.lgas.length) out = out.in(col('lga'), criteria.lgas);
    if (grades) out = out.in(col('credit_tier'), grades);
    return out;
  };

  // No commodity asked for (only possible on an older request): the
  // farmers table alone, still bounded by location and grade.
  if (!criteria.commodity) {
    const res = await fetchAllRows(
      () => applyFarmerFilters(sb.from('farmers').select('id, cooperative_id, credit_tier'), null),
      { maxRows: MAX_FARMER_ROWS },
    );
    if (res.error) throw res.error;
    return { rows: res.rows, truncated: res.truncated };
  }

  /*
   * A farmer with three farms growing rice is ONE farmer, not three.
   * The join returns a row per farm profile, so the results are
   * de-duplicated by farmer id before anything is counted — otherwise a
   * cooperative's number is inflated by however many plots its members
   * happen to have registered.
   */
  const byFarmer = new Map();
  let truncated = false;

  const collect = (rows) => {
    for (const row of rows) {
      const farmer = Array.isArray(row.farmers) ? row.farmers[0] : row.farmers;
      if (farmer && farmer.id && !byFarmer.has(farmer.id)) {
        byFarmer.set(farmer.id, {
          id: farmer.id,
          cooperative_id: farmer.cooperative_id,
          credit_tier: farmer.credit_tier,
        });
      }
    }
  };

  // The commodity can be the primary crop or sit in the secondary array.
  // One column is scalar and one is an array, which PostgREST cannot put
  // on either side of a single `or`, so it is two reads and a union.
  const primary = await fetchAllRows(
    () => applyFarmerFilters(
      sb
        .from('farm_profiles')
        .select('farmer_id, farmers!inner(id, cooperative_id, credit_tier, state, lga)')
        .ilike('crop_type', criteria.commodity),
      'farmers',
    ),
    { maxRows: MAX_FARMER_ROWS },
  );
  if (primary.error) throw primary.error;
  collect(primary.rows);
  truncated = truncated || primary.truncated;

  const secondary = await fetchAllRows(
    () => applyFarmerFilters(
      sb
        .from('farm_profiles')
        .select('farmer_id, farmers!inner(id, cooperative_id, credit_tier, state, lga)')
        .contains('secondary_crops', [criteria.commodity]),
      'farmers',
    ),
    { maxRows: MAX_FARMER_ROWS },
  );
  if (secondary.error) throw secondary.error;
  collect(secondary.rows);
  truncated = truncated || secondary.truncated;

  return { rows: [...byFarmer.values()], truncated };
}

/**
 * Which cooperatives can supply this request, and how many farmers each
 * contributes.
 *
 * @returns {{cooperatives: object[], totalMatching: number, requested: number|null,
 *            coverage: 'full'|'partial'|'none', criteria: object, truncated: boolean}}
 */
async function matchCooperatives(sb, rawCriteria) {
  const criteria = readCriteria(rawCriteria);

  const { rows, truncated } = await matchingFarmerRows(sb, criteria);

  const counts = new Map();
  let totalMatching = 0;
  for (const farmer of rows) {
    // A farmer with no cooperative cannot be supplied through one.
    if (!farmer.cooperative_id) continue;
    counts.set(farmer.cooperative_id, (counts.get(farmer.cooperative_id) || 0) + 1);
    totalMatching += 1;
  }

  if (counts.size === 0) {
    return {
      criteria,
      cooperatives: [],
      totalMatching: 0,
      offerable: 0,
      requested: criteria.farmersNeeded,
      coverage: 'none',
      truncated,
    };
  }

  const ids = [...counts.keys()];
  const { data: coops, error } = await sb
    .from('cooperatives')
    .select('id, public_id, name, state, lga, primary_crop, total_members, cooperative_tier, average_credit_score')
    .in('id', ids);
  if (error) throw error;

  /*
   * Consent, read in ONE query rather than one per cooperative.
   *
   * This used to await `sharingConsentFor` inside the loop, so a request
   * matching forty cooperatives made forty sequential round trips before
   * it could answer — on top of everything above, and the commonest way
   * for this endpoint to reach the client's thirty-second timeout.
   */
  const consentById = await cooperativeConsent(sb, ids);

  const out = [];
  for (const coop of coops || []) {
    const consent = consentById.get(coop.id) || { allowed: true, reason: null };
    out.push({
      id: coop.id,
      publicId: coop.public_id,
      name: coop.name,
      state: coop.state,
      lga: coop.lga,
      commodity: criteria.commodity || coop.primary_crop,
      grade: criteria.grade || coop.cooperative_tier,
      cooperativeTier: coop.cooperative_tier,
      averageScore: coop.average_credit_score,
      totalMembers: coop.total_members ?? 0,
      matchingFarmers: counts.get(coop.id) || 0,
      eligible: consent.allowed,
      ineligibleReason: consent.allowed ? null : consent.reason,
    });
  }

  // Biggest contributor first: an administrator meeting a number of 200
  // wants the fewest cooperatives that get them there.
  out.sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
    return b.matchingFarmers - a.matchingFarmers;
  });

  // Coverage counts only what could actually be disclosed. A request met
  // entirely by cooperatives that have refused sharing is not met.
  const offerable = out
    .filter((c) => c.eligible)
    .reduce((sum, c) => sum + c.matchingFarmers, 0);

  return {
    criteria,
    cooperatives: out,
    totalMatching,
    offerable,
    requested: criteria.farmersNeeded,
    coverage: coverageOf(offerable, criteria.farmersNeeded),
    truncated,
  };
}

/**
 * Sharing consent for many cooperatives in one query.
 *
 * `sharingConsentFor` answers for a single farmer and makes up to two
 * round trips doing it. Called once per cooperative in a loop, a request
 * matching forty cooperatives made forty sequential queries before it
 * could answer anything — which is how this endpoint reached the
 * client's thirty-second timeout on perfectly ordinary data.
 *
 * This reads every relevant consent record at once and keeps the most
 * recent per cooperative, applying the same rule
 * (`allowsThirdPartySharing`) rather than a second copy of it.
 */
async function cooperativeConsent(sb, cooperativeIds) {
  const out = new Map();
  if (!cooperativeIds.length) return out;

  const { data, error } = await sb
    .from('consent_records')
    .select('id, entity_id, status, third_party_sharing, item_responses, created_at')
    .eq('entity_type', 'cooperative')
    .in('entity_id', cooperativeIds)
    .in('status', ['active', 'pending_verification'])
    // Newest first, so the first row seen for an entity is the one that
    // counts — the same "latest wins" the single-record path uses.
    .order('created_at', { ascending: false });
  if (error) throw error;

  const latest = new Map();
  for (const row of data || []) {
    if (!latest.has(row.entity_id)) latest.set(row.entity_id, row);
  }

  for (const id of cooperativeIds) {
    const consent = latest.get(id) || null;
    out.set(id, consentRules.allowsThirdPartySharing(consent)
      ? { allowed: true, reason: null }
      : {
        allowed: false,
        reason: 'The cooperative has not consented to third-party sharing.',
      });
  }

  return out;
}

/** Fully / partially / not matched, as the admin screen labels it. */
function coverageOf(offerable, requested) {
  if (!offerable) return 'none';
  if (!requested) return 'full';
  return offerable >= requested ? 'full' : 'partial';
}

module.exports = {
  matchCooperatives, readCriteria, coverageOf, TIER_ORDER, gradesAtOrAbove, cooperativeConsent,
};
