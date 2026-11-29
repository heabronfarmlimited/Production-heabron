'use strict';

/**
 * The duplicate queue.
 *
 * When an agent is refused for entering a BVN that already belongs to
 * someone else, the refusal is also a finding: two farmers sharing an
 * identity number is either a typo or one person registering twice, and
 * somebody has to decide which. This is where that decision is made.
 *
 * Three resolutions, and they are genuinely different:
 *
 *   release    the older record's number was wrong. Clearing it frees the
 *              value, and the agent can enter it on the right farmer.
 *
 *   reject     the new entry was wrong. Nothing changes; the flag closes.
 *
 *   override   both records stand, deliberately. The override column takes
 *              the newer farmer out of the unique index, which is the only
 *              way two rows can hold one number — so it is an explicit,
 *              recorded act rather than a quiet exception.
 *
 * The raw numbers never appear here. The queue works on hashes and names,
 * because an administrator deciding whether two records are the same person
 * does not need to read either BVN to do it.
 */

const { supabaseAdmin } = require('../config/supabase');
const { ok, paginated, notFound, badRequest, conflict } = require('../utils/response');
const { parsePagination } = require('../utils/pagination');
const { logActivity } = require('../utils/activity');
const { FIELDS } = require('../services/identity/duplicates');

/** GET /admin/duplicates */
async function list(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);

  let q = sb.from('identity_duplicate_flags').select('*', { count: 'exact' });
  // Defaults to the open ones: a queue that opens on "all" shows mostly
  // settled work and buries the items waiting for a decision.
  q = q.eq('status', req.query.status || 'open');
  if (req.query.kind) q = q.eq('kind', req.query.kind);

  const { data, count, error } = await q
    .order('raised_at', { ascending: false })
    .range(from, to);
  if (error) throw error;

  const flags = data || [];
  const farmerIds = [
    ...new Set(flags.flatMap((f) => [f.existing_farmer_id, f.attempted_farmer_id]).filter(Boolean)),
  ];

  const farmers = new Map();
  if (farmerIds.length > 0) {
    const { data: rows, error: fErr } = await sb
      .from('farmers')
      .select('id, public_id, full_name, phone, state, lga, created_at, cooperative_id, cooperatives(id, public_id, name)')
      .in('id', farmerIds);
    if (fErr) throw fErr;
    for (const r of rows || []) farmers.set(r.id, r);
  }

  return paginated(res, flags.map((f) => shapeFlag(f, farmers)), {
    page,
    pageSize,
    total: count || 0,
  });
}

/** GET /admin/duplicates/:flagId */
async function detail(req, res) {
  const sb = supabaseAdmin();
  const { data: flag, error } = await sb
    .from('identity_duplicate_flags')
    .select('*')
    .eq('id', req.params.flagId)
    .maybeSingle();
  if (error) throw error;
  if (!flag) return notFound(res, 'Flag not found');

  const ids = [flag.existing_farmer_id, flag.attempted_farmer_id].filter(Boolean);
  const farmers = new Map();
  if (ids.length > 0) {
    const { data: rows, error: fErr } = await sb
      .from('farmers')
      .select(
        'id, full_name, phone, date_of_birth, gender, state, lga, address, created_at, ' +
          'created_by_agent_id, cooperative_id, cooperatives(public_id, name), ' +
          'credit_scores(final_credit_score, credit_tier)'
      )
      .in('id', ids);
    if (fErr) throw fErr;
    for (const r of rows || []) farmers.set(r.id, r);
  }

  return ok(res, shapeFlag(flag, farmers, { detailed: true }));
}

/**
 * POST /admin/duplicates/:flagId/resolve
 * `{ resolution: 'release' | 'reject' | 'override', note }`
 */
async function resolve(req, res) {
  const sb = supabaseAdmin();
  const { resolution, note = null } = req.body;

  const { data: flag, error } = await sb
    .from('identity_duplicate_flags')
    .select('*')
    .eq('id', req.params.flagId)
    .maybeSingle();
  if (error) throw error;
  if (!flag) return notFound(res, 'Flag not found');
  if (flag.status !== 'open') {
    return conflict(res, `That flag was already ${flag.status}.`);
  }

  const field = FIELDS[flag.kind];
  if (!field) return badRequest(res, 'Unknown flag type');

  if (resolution === 'release') {
    // Clear the number from the record that currently holds it. Both the raw
    // value and the hash go: leaving the hash would keep the unique index
    // occupied and the agent's retry would be refused again, which looks
    // from the field like the admin did nothing.
    const { data: cleared, error: upErr } = await sb
      .from('farmers')
      .update({ [field.raw]: null, [field.hash]: null, updated_at: new Date().toISOString() })
      .eq('id', flag.existing_farmer_id)
      .select('id');
    if (upErr) throw upErr;
    // supabase-js reports no error when an UPDATE matches zero rows, so the
    // returned rows are the only evidence the release actually happened.
    if ((cleared || []).length === 0) {
      return conflict(res, 'That farmer no longer exists, so there was nothing to release.');
    }
  }

  if (resolution === 'override') {
    if (!flag.attempted_farmer_id) {
      return badRequest(
        res,
        'There is no second record to admit — the entry was refused before it was created. ' +
          'Release the number from the existing farmer instead, then ask the agent to retry.'
      );
    }
    const { data: overridden, error: ovErr } = await sb
      .from('farmers')
      .update({ [field.override]: true, updated_at: new Date().toISOString() })
      .eq('id', flag.attempted_farmer_id)
      .select('id');
    if (ovErr) throw ovErr;
    if ((overridden || []).length === 0) {
      return conflict(res, 'That farmer no longer exists.');
    }
  }

  const statusByResolution = {
    release: 'released',
    reject: 'rejected',
    override: 'overridden',
  };

  const { error: closeErr } = await sb
    .from('identity_duplicate_flags')
    .update({
      status: statusByResolution[resolution],
      resolution_note: note,
      resolved_by: req.user.userId,
      resolved_at: new Date().toISOString(),
    })
    .eq('id', flag.id);
  if (closeErr) throw closeErr;

  await logActivity({
    actor: req.user,
    action: `duplicate_${statusByResolution[resolution]}`,
    entityType: 'identity_duplicate_flag',
    entityId: flag.id,
    metadata: { kind: flag.kind, existingFarmerId: flag.existing_farmer_id },
    reason: note,
    req,
  });

  return ok(res, { status: statusByResolution[resolution] });
}

function shapeFlag(flag, farmers, { detailed = false } = {}) {
  const existing = farmers.get(flag.existing_farmer_id) || null;
  const attempted = flag.attempted_farmer_id ? farmers.get(flag.attempted_farmer_id) : null;

  const person = (f) =>
    f
      ? {
          id: f.id,
          name: f.full_name,
          phone: f.phone,
          cooperative: f.cooperatives?.name || null,
          state: f.state,
          lga: f.lga,
          registeredAt: f.created_at,
          ...(detailed
            ? {
                dateOfBirth: f.date_of_birth,
                gender: f.gender,
                address: f.address,
                score: Array.isArray(f.credit_scores) ? f.credit_scores[0] : f.credit_scores,
              }
            : {}),
        }
      : null;

  return {
    id: flag.id,
    kind: flag.kind,
    label: FIELDS[flag.kind]?.label || flag.kind,
    status: flag.status,
    raisedAt: flag.raised_at,
    resolvedAt: flag.resolved_at,
    resolutionNote: flag.resolution_note,
    // The record that holds the number.
    existing: person(existing),
    // The entry that was refused. When the create was blocked there is no
    // farmer row, so what the agent typed is all there is — which is still
    // enough to tell a typo from a second registration.
    attempted: person(attempted) || {
      id: null,
      name: flag.attempted_name,
      phone: flag.attempted_phone,
      cooperative: null,
    },
    attemptWasSaved: Boolean(flag.attempted_farmer_id),
  };
}

module.exports = { list, detail, resolve };
