'use strict';

/**
 * Re-scoring every farmer the current model has not seen.
 *
 * WHY THIS IS NEEDED
 * ------------------
 * `recalculateFarmerScore` runs for ONE farmer, triggered by a delivery, a
 * loan event or an administrator pressing a button. Nothing has ever run it
 * for everybody. So when the model moved from v2.1 (Production 60 /
 * Repayment 40) to v3.0 ((Production + Repayment) / 2), the code changed
 * and the stored numbers did not: a farmer with no activity since kept the
 * score the old formula gave them, indefinitely.
 *
 * From the outside that is indistinguishable from the formula never having
 * been changed, which is exactly how it was reported.
 *
 * WHY IT IS BATCHED
 * -----------------
 * This runs on a serverless function with a wall-clock limit, and scoring
 * one farmer is several queries plus a cooperative roll-up. A single
 * "recalculate everything" request would be killed part-way through on any
 * real number of farmers, leaving the job half done with no record of
 * where it stopped.
 *
 * Instead each call does a bounded slice and reports what is left. The
 * caller repeats until `remaining` is zero. Progress is durable because it
 * is not progress state at all: a farmer is "done" when their row carries
 * the current `credit_model_version`, so an interrupted run simply resumes.
 * Nothing is lost if the browser is closed half-way.
 */

const { supabaseAdmin } = require('../../config/supabase');
const { MODEL_VERSION, recalculateFarmerScore, recalculateCooperativeScore } = require('./index');
const logger = require('../../utils/logger');

/**
 * How many farmers one call will attempt.
 *
 * Each farmer costs several round trips, and the cooperative roll-up that
 * follows costs more. Twenty-five fits comfortably inside a 60-second
 * function with room for the slowest farmer in the set; raising it buys
 * little and risks the timeout this design exists to avoid.
 */
const BATCH_SIZE = 25;

/** How far behind the platform is. */
async function staleCount() {
  const sb = supabaseAdmin();

  const stale = await sb
    .from('farmers')
    .select('id', { count: 'exact', head: true })
    .or(`credit_model_version.is.null,credit_model_version.neq.${MODEL_VERSION}`);
  if (stale.error) throw stale.error;

  const total = await sb.from('farmers').select('id', { count: 'exact', head: true });
  if (total.error) throw total.error;

  const coops = await sb
    .from('cooperatives')
    .select('id', { count: 'exact', head: true })
    .or(`credit_model_version.is.null,credit_model_version.neq.${MODEL_VERSION}`);
  if (coops.error) throw coops.error;

  return {
    modelVersion: MODEL_VERSION,
    farmersTotal: total.count || 0,
    farmersStale: stale.count || 0,
    cooperativesStale: coops.count || 0,
    upToDate: (stale.count || 0) === 0 && (coops.count || 0) === 0,
  };
}

/**
 * Re-score one bounded slice of the farmers still on an older model.
 *
 * @returns {{processed:number, failed:number, remaining:number, done:boolean, errors:object[]}}
 */
async function rescoreBatch({ limit = BATCH_SIZE } = {}) {
  const sb = supabaseAdmin();

  const { data: farmers, error } = await sb
    .from('farmers')
    .select('id')
    // Oldest first, so a part-finished run always advances through the
    // same ordering rather than revisiting whichever rows happen to sort
    // first today.
    .or(`credit_model_version.is.null,credit_model_version.neq.${MODEL_VERSION}`)
    .order('created_at', { ascending: true })
    .limit(limit);
  if (error) throw error;

  let processed = 0;
  let failed = 0;
  const errors = [];

  for (const farmer of farmers || []) {
    try {
      // Sequential, not parallel. Each of these writes the farmer's
      // cooperative roll-up too, and running a batch concurrently would
      // have several farmers in one cooperative recomputing the same
      // average at the same time and writing over each other.
       
      await recalculateFarmerScore(farmer.id, { triggerReason: 'model_upgrade' });
      processed += 1;
    } catch (err) {
      // One farmer with unusable data must not stop the run. It is
      // counted, named in the response and logged; the next call will try
      // it again, because its version is still not current.
      failed += 1;
      errors.push({ farmerId: farmer.id, message: err.message });
      logger.error({ err: err.message, farmerId: farmer.id }, 'rescore failed for farmer');
    }
  }

  const after = await staleCount();

  return {
    processed,
    failed,
    errors: errors.slice(0, 5),
    remaining: after.farmersStale,
    // A batch where EVERY farmer failed would otherwise loop for ever:
    // nothing advances, `remaining` never falls, and the caller keeps
    // asking. Stopping here surfaces the failures instead of hiding them
    // in an endless progress bar.
    stalled: processed === 0 && failed > 0,
    done: after.farmersStale === 0,
  };
}

/**
 * Roll up the cooperatives.
 *
 * Farmer re-scoring already refreshes each farmer's own cooperative, so
 * this catches the ones with no farmers left to trigger them — an empty
 * cooperative keeps whatever average it last had, and under the old tier
 * bands that average means something different.
 */
async function rescoreCooperatives({ limit = BATCH_SIZE } = {}) {
  const sb = supabaseAdmin();

  const { data, error } = await sb
    .from('cooperatives')
    .select('id')
    .or(`credit_model_version.is.null,credit_model_version.neq.${MODEL_VERSION}`)
    .limit(limit);
  if (error) throw error;

  let processed = 0;
  let failed = 0;
  for (const coop of data || []) {
    try {
       
      await recalculateCooperativeScore(coop.id);
      processed += 1;
    } catch (err) {
      failed += 1;
      logger.error({ err: err.message, cooperativeId: coop.id }, 'rescore failed for cooperative');
    }
  }

  const after = await staleCount();
  return {
    processed,
    failed,
    remaining: after.cooperativesStale,
    stalled: processed === 0 && failed > 0,
    done: after.cooperativesStale === 0,
  };
}

module.exports = { BATCH_SIZE, staleCount, rescoreBatch, rescoreCooperatives };
