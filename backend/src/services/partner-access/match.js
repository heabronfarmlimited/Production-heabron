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
const { sharingConsentFor } = require('./index');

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

/**
 * Farmer ids whose primary OR secondary crop is the commodity.
 *
 * Two queries rather than one: the commodity can sit in `crop_type` or
 * inside the `secondary_crops` array, and PostgREST cannot express that
 * disjunction across a scalar and an array column in a single filter
 * without a view. Two reads and a union is clearer than a clever one.
 */
async function farmerIdsGrowing(sb, commodity) {
  const ids = new Set();

  const primary = await fetchAllRows(() =>
    sb.from('farm_profiles').select('farmer_id').ilike('crop_type', commodity));
  if (primary.error) throw primary.error;
  for (const r of primary.rows) if (r.farmer_id) ids.add(r.farmer_id);

  const secondary = await fetchAllRows(() =>
    sb.from('farm_profiles').select('farmer_id').contains('secondary_crops', [commodity]));
  if (secondary.error) throw secondary.error;
  for (const r of secondary.rows) if (r.farmer_id) ids.add(r.farmer_id);

  return ids;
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

  // 1. Narrow by commodity first, when one was asked for. This is usually
  //    the most selective filter, and it bounds everything after it.
  let growingIds = null;
  if (criteria.commodity) {
    growingIds = await farmerIdsGrowing(sb, criteria.commodity);
    if (growingIds.size === 0) {
      return {
        criteria,
        cooperatives: [],
        totalMatching: 0,
        requested: criteria.farmersNeeded,
        coverage: 'none',
        truncated: false,
      };
    }
  }

  // 2. Farmers by location and grade.
  //
  //    ONLY `id`, `cooperative_id` and `credit_tier` are selected. Not the
  //    name, not the phone, not the NIN — this function must not be able
  //    to leak a farmer even by accident, and the cheapest way to
  //    guarantee that is never to read the columns.
  const built = await fetchAllRows(() => {
    let q = sb.from('farmers').select('id, cooperative_id, credit_tier');
    if (criteria.states.length) q = q.in('state', criteria.states);
    if (criteria.lgas.length) q = q.in('lga', criteria.lgas);
    return q;
  });
  if (built.error) throw built.error;

  const floor = criteria.grade ? TIER_ORDER[criteria.grade] || 0 : 0;

  const counts = new Map();
  let totalMatching = 0;
  for (const farmer of built.rows) {
    if (!farmer.cooperative_id) continue;
    if (growingIds && !growingIds.has(farmer.id)) continue;
    // An unscored farmer has no tier. They are NOT counted towards a
    // graded request: "we have 200 Grade A farmers" has to mean 200
    // farmers who have actually been graded A.
    if (floor && (TIER_ORDER[farmer.credit_tier] || 0) < floor) continue;

    counts.set(farmer.cooperative_id, (counts.get(farmer.cooperative_id) || 0) + 1);
    totalMatching += 1;
  }

  if (counts.size === 0) {
    return {
      criteria,
      cooperatives: [],
      totalMatching: 0,
      requested: criteria.farmersNeeded,
      coverage: 'none',
      truncated: built.truncated,
    };
  }

  // 3. The cooperatives themselves.
  const ids = [...counts.keys()];
  const { data: coops, error } = await sb
    .from('cooperatives')
    .select('id, public_id, name, state, lga, primary_crop, total_members, cooperative_tier, average_credit_score')
    .in('id', ids);
  if (error) throw error;

  const out = [];
  for (const coop of coops || []) {
    // Consent is checked per cooperative, exactly as it was before. A
    // cooperative that has not agreed to sharing is still SHOWN, with the
    // reason, so an administrator can see that the farmers exist and why
    // they cannot be offered — rather than the request simply looking
    // unmeetable.
     
    const consent = await sharingConsentFor(sb, { id: null, cooperative_id: coop.id });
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
    truncated: built.truncated,
  };
}

/** Fully / partially / not matched, as the admin screen labels it. */
function coverageOf(offerable, requested) {
  if (!offerable) return 'none';
  if (!requested) return 'full';
  return offerable >= requested ? 'full' : 'partial';
}

module.exports = { matchCooperatives, readCriteria, coverageOf, TIER_ORDER };
