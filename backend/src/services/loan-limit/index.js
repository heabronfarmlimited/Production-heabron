'use strict';

/**
 * How much a farmer may be recommended for — earned, not estimated.
 *
 * THE RULE THIS REPLACES
 *
 *   Acres x N35,000 x Tier Multiplier x Cycle Multiplier
 *
 * Acreage was self-reported, unverified, and the only real driver of the
 * number. A farmer with six acres and no record of anything was recommended
 * about N73,500 to a lender. Tier D — "high risk, review required" by the
 * platform's own rule — carried a 35% multiplier. And the cycle multiplier
 * counted loans that had been DISBURSED, so a loan that was never repaid
 * still raised the next limit.
 *
 * THE PRINCIPLE
 *
 *   A loan limit is earned through track record.
 *   Land size is only a ceiling, never the source of the number.
 *
 * So the limit is the smaller of what the land could justify and what
 * repayment has actually proven, and a farmer who has repaid nothing is
 * recommended nothing — with a status saying so, rather than a zero that
 * looks like a broken page.
 *
 * This module is deliberately split in two: `computeLoanLimit` is pure
 * arithmetic over values handed to it, and `resolveLoanLimitInputs` does the
 * database work. The arithmetic is the part that must be right in every
 * branch, and it is only testable in every branch if it touches nothing.
 */

const logger = require('../../utils/logger');

/**
 * Grade factor and step-up, from the loan document.
 *
 * Grade factor caps the limit as a share of what the land could support.
 * Step-up caps it as a multiple of what the farmer has actually repaid.
 * The limit is the smaller of the two, so neither land nor history alone
 * can carry a number.
 *
 * D is zero on both: the platform's rule says D means review, and a rule
 * that still pays out 35% is not a rule.
 */
const GRADE_RULES = Object.freeze({
  A: { factor: 1.0, stepUp: 2.0 },
  B: { factor: 0.75, stepUp: 1.5 },
  C: { factor: 0.5, stepUp: 1.0 },
  D: { factor: 0, stepUp: 0 },
});

/** Naira are recommended in thousands; nobody lends N187,431. */
const ROUNDING_NGN = 1000;

/** The lower end of the recommended band, per the document. */
const MIN_AS_SHARE_OF_MAX = 0.8;

/** Rounds DOWN, so a recommendation never exceeds what was computed. */
function roundDownTo(value, step) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value / step) * step;
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * The limit, and why.
 *
 * The gates run in the document's order and the first one that applies wins.
 * That order matters in one non-obvious place: a brand-new farmer whose
 * production score puts them in Tier D is reported as `starter`, not
 * `review`, because "no track record yet" is the true description of them
 * and "high risk" is not — they have no risk history to be high.
 *
 * @returns {{status: string, min: number, max: number, landCeiling: number,
 *            reason: string, gradeFactor: number, stepUp: number}}
 */
function computeLoanLimit({
  tier = 'D',
  verifiedAcres = 0,
  inputCostPerAcre = 0,
  landCeilingPct = 70,
  lastFullyRepaidNgn = 0,
  hasActiveDefault = false,
  starterLimitNgn = 0,
} = {}) {
  const acres = num(verifiedAcres);
  const costPerAcre = num(inputCostPerAcre);
  const ceilingPct = num(landCeilingPct, 70);
  const repaid = num(lastFullyRepaidNgn);
  const starter = num(starterLimitNgn);
  const rules = GRADE_RULES[tier] || GRADE_RULES.D;

  const landCeiling = roundDownTo(costPerAcre * acres * (ceilingPct / 100), ROUNDING_NGN);

  const none = (status, reason) => ({
    status,
    min: 0,
    max: 0,
    landCeiling,
    reason,
    gradeFactor: rules.factor,
    stepUp: rules.stepUp,
  });

  // 1. An active default freezes everything. Nothing below this line can
  //    produce a number while money is outstanding and overdue.
  if (hasActiveDefault) {
    return none('frozen', 'Active default — the limit is frozen until it is reviewed.');
  }

  // 2. Land that no agent has measured cannot support a ceiling. This is the
  //    gate that stops the old formula's central failure: a number conjured
  //    out of acreage a farmer stated and nobody checked.
  if (acres <= 0) {
    return none(
      'unscored',
      'No agent-verified farm area. The farm must be mapped before a limit can be calculated.'
    );
  }

  // 3. Nothing repaid yet, so nothing earned yet. An admin may extend a
  //    starter amount; the document makes that a decision, not a formula.
  if (repaid <= 0) {
    if (starter > 0) {
      const max = roundDownTo(Math.min(starter, landCeiling || starter), ROUNDING_NGN);
      return {
        status: 'starter',
        min: roundDownTo(max * MIN_AS_SHARE_OF_MAX, ROUNDING_NGN),
        max,
        landCeiling,
        reason:
          'No fully repaid loan yet. This is the starter limit set by an administrator, ' +
          'not an earned one.',
        gradeFactor: rules.factor,
        stepUp: rules.stepUp,
      };
    }
    return none(
      'starter',
      'No fully repaid loan yet, and no starter limit is set. A limit is earned from the first ' +
        'repayment onward.'
    );
  }

  // 4. Tier D is a review, not a smaller loan.
  if (tier === 'D') {
    return none('review', 'Tier D — manual review required before any financing.');
  }

  // 5. Earned. The smaller of what the land supports and what repayment has
  //    proven. Only fully repaid loans reach `lastFullyRepaidNgn`, so a loan
  //    that was merely disbursed adds nothing — the old formula's other
  //    central failure.
  const byLand = landCeiling * rules.factor;
  const byHistory = repaid * rules.stepUp;
  const max = roundDownTo(Math.min(byLand, byHistory), ROUNDING_NGN);
  const min = roundDownTo(max * MIN_AS_SHARE_OF_MAX, ROUNDING_NGN);

  const limitedBy = byHistory <= byLand ? 'repayment history' : 'verified land area';

  return {
    status: 'earned',
    min,
    max,
    landCeiling,
    reason:
      `Earned on a fully repaid loan of ${formatNgn(repaid)} at Grade ${tier} ` +
      `(${rules.stepUp}x step-up), capped by ${limitedBy}.`,
    gradeFactor: rules.factor,
    stepUp: rules.stepUp,
  };
}

function formatNgn(value) {
  return `N${Math.round(num(value)).toLocaleString('en-NG')}`;
}

/**
 * Acres an agent has actually measured.
 *
 * Only GPS-mapped farms count, and only their computed area. A farm size an
 * agent typed in from what the farmer said is exactly the unverified figure
 * the old formula ran on, so it must not reach the ceiling — including as a
 * fallback, which would quietly restore the old behaviour for every farm
 * that was never walked.
 */
function verifiedAcresOf(farmProfiles) {
  if (!Array.isArray(farmProfiles)) return 0;
  return farmProfiles.reduce((sum, farm) => {
    if (!farm || farm.gps_mapped !== true) return sum;
    const area = Number(farm.computed_area_acres);
    return Number.isFinite(area) && area > 0 ? sum + area : sum;
  }, 0);
}

/**
 * The most recent loan this farmer repaid in full.
 *
 * "Fully repaid" is measured, not assumed from a status: a request can be
 * marked completed by an admin while the repayment rows add up to less than
 * the principal, and treating that as proof is how the old cycle multiplier
 * rewarded loans nobody paid back.
 *
 * NOTE — the document says "last fully repaid loan", so this is the most
 * recent one, not the largest. A farmer who repaid N500,000 last season and
 * N100,000 this season therefore steps up from N100,000. That follows the
 * document deliberately; if the intent was the farmer's best proven cycle,
 * change `pickMostRecent` to pick the maximum and nothing else moves.
 */
function lastFullyRepaid(loans, repaymentsByLoanId, principalOf) {
  const repaidLoans = [];
  for (const loan of loans || []) {
    const principal = principalOf(loan);
    if (!(principal > 0)) continue;
    const paid = (repaymentsByLoanId.get(loan.id) || []).reduce((sum, r) => {
      const n = Number(r.amount_paid);
      return Number.isFinite(n) && n > 0 ? sum + n : sum;
    }, 0);
    // Half a naira of slack. Three instalments of a third of the principal
    // land a kobo short, and refusing a farmer credit for a loan they
    // visibly repaid — over one kobo, with no way for them to find out why
    // their limit never moved — is not a defensible reading of "fully
    // repaid". The slack is far too small to matter at loan scale.
    if (paid >= principal - 0.5) repaidLoans.push({ loan, principal });
  }
  if (repaidLoans.length === 0) return 0;

  const pickMostRecent = (a, b) => {
    const at = new Date(a.loan.disbursed_at || a.loan.created_at || 0).getTime();
    const bt = new Date(b.loan.disbursed_at || b.loan.created_at || 0).getTime();
    return bt - at;
  };
  repaidLoans.sort(pickMostRecent);
  return repaidLoans[0].principal;
}

/**
 * Reads the two numbers the arithmetic cannot invent.
 *
 * Both have a fallback chain, and every step of it is logged rather than
 * silently taken, because a limit computed from a guessed input cost is a
 * number a lender will act on.
 */
async function resolveLoanLimitInputs(sb, { crop, state }) {
  const settings = await readSettings(sb, [
    'loan.starter_limit_ngn',
    'loan.land_ceiling_pct',
    'loan.default_input_cost_per_acre_ngn',
  ]);

  const fallbackCost = num(settings['loan.default_input_cost_per_acre_ngn'], 0);
  const inputCostPerAcre = await lookupInputCost(sb, { crop, state, fallbackCost });

  return {
    inputCostPerAcre,
    landCeilingPct: num(settings['loan.land_ceiling_pct'], 70),
    starterLimitNgn: num(settings['loan.starter_limit_ngn'], 0),
  };
}

/** Narrowest match first: crop+state, then crop+'default', then the setting. */
async function lookupInputCost(sb, { crop, state, fallbackCost }) {
  if (!crop) return fallbackCost;

  const attempts = [
    { crop, state },
    { crop, state: 'default' },
  ];

  for (const attempt of attempts) {
    if (!attempt.state) continue;
    const { data, error } = await sb
      .from('input_cost_benchmarks')
      .select('cost_per_acre_ngn')
      .eq('crop', attempt.crop)
      .eq('state', attempt.state)
      .order('season', { ascending: true, nullsFirst: true })
      .limit(1);

    if (error) {
      // Same failure the benchmark lookup had: a discarded error reads as
      // "no row", and every farmer in the country silently falls back to one
      // national figure.
      logger.error(
        { err: error.message, code: error.code, crop: attempt.crop, state: attempt.state },
        'input_cost_benchmarks lookup failed — falling back to the platform default'
      );
      return fallbackCost;
    }
    const value = Number(data?.[0]?.cost_per_acre_ngn);
    if (Number.isFinite(value) && value > 0) return value;
  }

  return fallbackCost;
}

/** Reads keyed settings, returning plain values. */
async function readSettings(sb, keys) {
  const out = {};
  const { data, error } = await sb.from('platform_settings').select('key, value').in('key', keys);
  if (error) {
    logger.error(
      { err: error.message, code: error.code },
      'platform_settings read failed — loan limit falls back to built-in defaults'
    );
    return out;
  }
  for (const row of data || []) out[row.key] = row.value;
  return out;
}

module.exports = {
  GRADE_RULES,
  MIN_AS_SHARE_OF_MAX,
  ROUNDING_NGN,
  computeLoanLimit,
  verifiedAcresOf,
  lastFullyRepaid,
  resolveLoanLimitInputs,
};
