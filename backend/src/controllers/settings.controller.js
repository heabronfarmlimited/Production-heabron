'use strict';

/**
 * The numbers behind the loan limit.
 *
 * Migration 016 created `platform_settings` and `input_cost_benchmarks`,
 * seeded them, and the loan-limit service reads them on every calculation.
 * Nothing could change them except an SQL console — so three figures that
 * decide how much every farmer on the platform may borrow were, in practice,
 * constants that happened to live in a table.
 *
 * Two of them are judgements Heabron has to be able to revisit:
 *
 *   loan.starter_limit_ngn    what a farmer with no repayment history is
 *                             offered. Starts at zero, which the loan
 *                             document calls the conservative end, and is an
 *                             admin decision rather than a formula.
 *   loan.land_ceiling_pct     the share of a farmer's verified input cost the
 *                             ceiling allows. 70 per the document.
 *
 * The third, the default input cost per acre, is a fallback for crops with no
 * benchmark of their own; the per-crop figures are the ones that matter and
 * they are maintained alongside it.
 *
 * Every change is written with who made it, because a limit that moved and
 * nobody can say when is a limit nobody can defend.
 */

const { supabaseAdmin } = require('../config/supabase');
const { ok, badRequest } = require('../utils/response');
const { logActivity } = require('../utils/activity');

/**
 * The settings this endpoint will read and write, with the bounds each one
 * has to stay inside.
 *
 * Bounds, not just types. A land ceiling of 700% or a starter limit of ₦50m
 * typed into a box would pass a number check and reprice the entire book on
 * the next scoring run, and nothing downstream would question it.
 */
const EDITABLE = Object.freeze({
  'loan.starter_limit_ngn': {
    label: 'Starter limit',
    min: 0,
    max: 2_000_000,
    integer: true,
    help: 'Offered to a farmer who has not yet repaid a loan in full. Zero means none.',
  },
  'loan.land_ceiling_pct': {
    label: 'Land ceiling',
    min: 10,
    max: 100,
    integer: true,
    help: 'Share of the input cost of a farmer’s verified land that the limit may reach.',
  },
  'loan.default_input_cost_per_acre_ngn': {
    label: 'Default input cost per acre',
    min: 1,
    max: 5_000_000,
    integer: true,
    help: 'Used when a crop has no benchmark of its own.',
  },
});

/** GET /admin/settings/loan-limits */
async function getLoanSettings(req, res) {
  const sb = supabaseAdmin();

  const [settings, benchmarks] = await Promise.all([
    sb.from('platform_settings').select('key, value, description, updated_at, updated_by').in('key', Object.keys(EDITABLE)),
    sb
      .from('input_cost_benchmarks')
      .select('id, crop, state, cost_per_acre_ngn, season, source, updated_at')
      .order('crop', { ascending: true })
      .order('state', { ascending: true })
      .limit(2000),
  ]);
  if (settings.error) throw settings.error;
  if (benchmarks.error) throw benchmarks.error;

  const byKey = new Map((settings.data || []).map((r) => [r.key, r]));

  return ok(res, {
    settings: Object.entries(EDITABLE).map(([key, spec]) => {
      const row = byKey.get(key);
      return {
        key,
        label: spec.label,
        help: spec.help,
        min: spec.min,
        max: spec.max,
        // A key the migration seeded but that has since been deleted reads as
        // null rather than as a plausible-looking zero.
        value: row ? Number(row.value) : null,
        description: row?.description || null,
        updatedAt: row?.updated_at || null,
      };
    }),
    inputCosts: (benchmarks.data || []).map((b) => ({
      id: b.id,
      crop: b.crop,
      state: b.state,
      costPerAcreNgn: Number(b.cost_per_acre_ngn),
      season: b.season,
      source: b.source,
      updatedAt: b.updated_at,
    })),
  });
}

/** PATCH /admin/settings/loan-limits */
async function updateLoanSettings(req, res) {
  const changes = req.body?.settings || {};

  const entries = Object.entries(changes);
  if (entries.length === 0) return badRequest(res, 'Nothing to change');

  // Validate everything before writing anything: a half-applied change would
  // leave the limit computed from one new figure and one old one.
  const writes = [];
  for (const [key, raw] of entries) {
    const spec = EDITABLE[key];
    if (!spec) return badRequest(res, `"${key}" is not a setting that can be changed here`);
    // Not `Number(raw)` straight away: `Number(null)` and `Number('')` are
    // both 0, so a cleared field would have set the starter limit to zero —
    // a real value, silently, from an empty box. A missing value is missing.
    if (raw === null || raw === undefined || raw === '') {
      return badRequest(res, `${spec.label} is required`);
    }
    const value = Number(raw);
    if (!Number.isFinite(value)) return badRequest(res, `${spec.label} must be a number`);
    if (spec.integer && !Number.isInteger(value)) {
      return badRequest(res, `${spec.label} must be a whole number`);
    }
    if (value < spec.min || value > spec.max) {
      return badRequest(res, `${spec.label} must be between ${spec.min} and ${spec.max}`);
    }
    writes.push([key, value]);
  }

  // Only now. Every refusal above is decided from the request alone, so a
  // bad value never reaches the database — and the bounds stay testable
  // without one.
  const sb = supabaseAdmin();

  const { data: before, error: readErr } = await sb
    .from('platform_settings')
    .select('key, value')
    .in('key', writes.map(([k]) => k));
  if (readErr) throw readErr;
  const previous = Object.fromEntries((before || []).map((r) => [r.key, Number(r.value)]));

  const changed = {};
  for (const [key, value] of writes) {
    if (previous[key] === value) continue;
    const { data, error } = await sb
      .from('platform_settings')
      .update({ value, updated_by: req.user.userId, updated_at: new Date().toISOString() })
      .eq('key', key)
      .select('key');
    if (error) throw error;
    // PostgREST reports no error when an UPDATE matches nothing, so a key
    // that has been deleted would otherwise be reported as saved.
    if (!data || data.length === 0) {
      return badRequest(res, `"${key}" is not present in platform_settings — run migration 016`);
    }
    changed[key] = value;
  }

  if (Object.keys(changed).length > 0) {
    await logActivity({
      actor: req.user,
      action: 'loan_settings_updated',
      entityType: 'platform_settings',
      entityId: null,
      before: Object.fromEntries(Object.keys(changed).map((k) => [k, previous[k] ?? null])),
      after: changed,
      reason: req.body?.reason || null,
      req,
    });
  }

  return ok(res, { changed });
}

/**
 * PUT /admin/settings/input-costs
 *
 * One crop in one state. Upserted rather than inserted, because the natural
 * key is (crop, state, season) and an admin correcting last week's figure is
 * the common case — an insert would silently create a second row and the
 * lookup would then return whichever came first.
 */
async function upsertInputCost(req, res) {
  const sb = supabaseAdmin();
  const { crop, state, costPerAcreNgn, season, source } = req.body;

  const cost = Number(costPerAcreNgn);
  if (!Number.isFinite(cost) || cost <= 0) {
    return badRequest(res, 'The cost per acre must be greater than zero');
  }

  const row = {
    crop: String(crop).trim().toLowerCase(),
    state: (state ? String(state).trim() : 'default'),
    cost_per_acre_ngn: cost,
    season: season || null,
    source: source || null,
    updated_by: req.user.userId,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await sb
    .from('input_cost_benchmarks')
    .upsert(row, { onConflict: 'crop,state,season' })
    .select()
    .single();
  if (error) throw error;

  await logActivity({
    actor: req.user,
    action: 'input_cost_updated',
    entityType: 'input_cost_benchmark',
    entityId: data.id,
    after: { crop: row.crop, state: row.state, costPerAcreNgn: cost },
    req,
  });

  return ok(res, data);
}

module.exports = { EDITABLE, getLoanSettings, updateLoanSettings, upsertInputCost };
