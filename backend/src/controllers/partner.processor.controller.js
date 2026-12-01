'use strict';

/**
 * Intake and batches, for a processor or aggregator.
 *
 * WHAT A PROCESSOR IS DOING HERE
 *
 * Recording produce arriving at the weighbridge from the cooperatives and
 * farmers Heabron has disclosed to them, and grouping it into batches that
 * stay traceable back to the farms they came from.
 *
 * WHY THE DEDUCTION IS STORED AND NOT JUST THE NET
 *
 * A farmer is paid on the net weight, and the gap between what they brought
 * and what they are paid for is the single most argued-about number in
 * this trade. So the gross, the moisture reading and the deduction are all
 * kept, and the net and the amount are computed from them by the database
 * rather than sent by the client. An intake note whose arithmetic cannot be
 * re-derived is not evidence of anything.
 *
 * LINKING TO A DELIVERY
 *
 * `delivery_id` points at a `produce_deliveries` row a field agent already
 * logged. When it is set, the two sides of the same consignment can be
 * reconciled — what the agent recorded leaving, and what the processor
 * recorded arriving. It is optional because produce reaches a processor
 * that Heabron never logged, and refusing those would just mean they are
 * not recorded at all.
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

/* ────────────────────────────────────────────────────────────── intake */

async function listIntake(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  const { batchId, crop, search } = req.query;

  let q = sb
    .from('processor_intake')
    .select('*, processor_batches(batch_no), processor_lpos(lpo_no, crop, status)', {
      count: 'exact',
    })
    .eq('partner_id', req.user.partnerId);

  if (batchId) q = q.eq('batch_id', batchId);
  if (req.query.lpoId) q = q.eq('lpo_id', req.query.lpoId);
  if (crop) q = q.eq('crop', crop);
  if (search) q = q.ilike('intake_no', `%${String(search).trim()}%`);

  const { data, count, error } = await q
    .order('received_at', { ascending: false })
    .range(from, to);
  if (error) throw error;

  const labels = await subjectLabels(sb, data || []);
  return paginated(res, withSubjects(data, labels), { page, pageSize, total: count || 0 });
}

async function createIntake(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const b = req.body;

  const subject = await resolveSubject(sb, {
    partnerId,
    farmerId: b.farmerId,
    cooperativeId: b.cooperativeId,
  });

  // A batch named on an intake note has to be this processor's own —
  // otherwise one processor could add weight to another's batch.
  let batchId = null;
  if (b.batchId) {
    const batch = await loadOwned(sb, 'processor_batches', b.batchId, partnerId);
    if (batch.status !== 'open') {
      throw new ModuleAccessError(
        `Batch ${batch.batch_no} is ${batch.status}. Reopen it or use another batch.`,
        409,
      );
    }
    batchId = batch.id;
  }

  // Step 2 of the LPO flow. The order has to be this processor's own and
  // must be for the same supplier the produce came from — the database
  // refuses otherwise, but refusing here gives the weighbridge a sentence
  // rather than a constraint name.
  let lpoId = null;
  if (b.lpoId) {
    const lpo = await loadOwned(sb, 'processor_lpos', b.lpoId, partnerId);
    if (lpo.status === 'cancelled' || lpo.status === 'paid') {
      throw new ModuleAccessError(
        `LPO ${lpo.lpo_no} is ${lpo.status} and cannot take another collection.`,
        409,
      );
    }
    const sameSubject =
      (lpo.farmer_id || null) === (subject.farmer_id || null) &&
      (lpo.cooperative_id || null) === (subject.cooperative_id || null);
    if (!sameSubject) {
      throw new ModuleAccessError(
        `LPO ${lpo.lpo_no} was written to a different supplier.`,
        409,
      );
    }
    lpoId = lpo.id;
  }

  const { data, error } = await sb
    .from('processor_intake')
    .insert({
      partner_id: partnerId,
      ...subject,
      batch_id: batchId,
      lpo_id: lpoId,
      delivery_id: b.deliveryId || null,
      crop: b.crop || null,
      gross_weight_kg: b.grossWeightKg,
      moisture_pct: b.moisturePct ?? null,
      deduction_kg: b.deductionKg ?? 0,
      grade: b.grade || null,
      price_per_kg: b.pricePerKg ?? null,
      received_at: b.receivedAt || new Date().toISOString(),
      notes: b.notes || null,
      created_by: req.user.userId,
      // net_weight_kg and amount are set by trigger.
    })
    .select('*, processor_batches(batch_no), processor_lpos(lpo_no, crop, status)')
    .single();
  if (error) throw error;

  await logActivity({
    actor: req.user,
    action: 'intake_recorded',
    entityType: 'processor_intake',
    entityId: data.id,
    metadata: {
      intakeNo: data.intake_no,
      netKg: data.net_weight_kg,
      amount: data.amount,
      lpoId: lpoId || undefined,
    },
    req,
  });

  return created(res, data);
}

/* ───────────────────────────────────────────────────────────── batches */

async function listBatches(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  const { status, crop } = req.query;

  let q = sb
    .from('processor_batches')
    .select('*', { count: 'exact' })
    .eq('partner_id', req.user.partnerId);

  if (status) q = q.eq('status', status);
  if (crop) q = q.eq('crop', crop);

  const { data, count, error } = await q
    .order('created_at', { ascending: false })
    .range(from, to);
  if (error) throw error;
  return paginated(res, data || [], { page, pageSize, total: count || 0 });
}

/**
 * One batch, with the intake that makes it up and where that came from.
 *
 * This is the traceability answer: a buyer asking "whose maize is in
 * BAT-0007" gets the cooperatives and farmers, by name and public ID.
 */
async function getBatch(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const batch = await loadOwned(sb, 'processor_batches', req.params.batchId, partnerId);

  const { data: intake, error } = await sb
    .from('processor_intake')
    .select('*')
    .eq('batch_id', batch.id)
    .eq('partner_id', partnerId)
    .order('received_at', { ascending: true });
  if (error) throw error;

  const labels = await subjectLabels(sb, intake || []);
  const rows = withSubjects(intake, labels);

  // Who contributed, and how much — the figure a buyer or an auditor asks
  // for, rather than a list they have to add up themselves.
  const sources = new Map();
  for (const row of rows) {
    const key = row.subject ? `${row.subject.kind}:${row.subject.publicId}` : 'unattributed';
    const entry = sources.get(key) || {
      kind: row.subject?.kind || 'unknown',
      name: row.subject?.name || 'Not attributed',
      publicId: row.subject?.publicId || null,
      netKg: 0,
      notes: 0,
    };
    entry.netKg = Math.round((entry.netKg + Number(row.net_weight_kg || 0)) * 100) / 100;
    entry.notes += 1;
    sources.set(key, entry);
  }

  return ok(res, {
    ...batch,
    intake: rows,
    sources: [...sources.values()].sort((a, b) => b.netKg - a.netKg),
  });
}

async function createBatch(req, res) {
  const sb = supabaseAdmin();
  const b = req.body;

  const { data, error } = await sb
    .from('processor_batches')
    .insert({
      partner_id: req.user.partnerId,
      crop: b.crop || null,
      season: b.season || null,
      status: 'open',
      notes: b.notes || null,
      created_by: req.user.userId,
    })
    .select()
    .single();
  if (error) throw error;

  await logActivity({
    actor: req.user,
    action: 'batch_opened',
    entityType: 'processor_batch',
    entityId: data.id,
    metadata: { batchNo: data.batch_no, crop: data.crop },
    req,
  });

  return created(res, data);
}

async function updateBatch(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const existing = await loadOwned(sb, 'processor_batches', req.params.batchId, partnerId);
  const b = req.body;

  const patch = {};
  if (b.crop !== undefined) patch.crop = b.crop;
  if (b.season !== undefined) patch.season = b.season;
  if (b.notes !== undefined) patch.notes = b.notes;

  if (b.status !== undefined && b.status !== existing.status) {
    const FLOW = { open: ['closed'], closed: ['open', 'shipped'], shipped: [] };
    if (!FLOW[existing.status]?.includes(b.status)) {
      throw new ModuleAccessError(
        `A batch that is ${existing.status} cannot become ${b.status}.`,
        409,
      );
    }
    // Shipping an empty batch is always a mistake, and it is the kind that
    // is only noticed when the buyer opens the truck.
    if (b.status === 'closed' && Number(existing.total_net_kg) === 0) {
      throw new ModuleAccessError('This batch has no intake in it yet.', 400);
    }
    patch.status = b.status;
    patch.closed_at = b.status === 'closed' ? new Date().toISOString() : null;
  }

  if (Object.keys(patch).length === 0) return ok(res, existing);

  const { data, error } = await sb
    .from('processor_batches')
    .update(patch)
    .eq('id', existing.id)
    .eq('partner_id', partnerId)
    .select()
    .single();
  if (error) throw error;

  if (patch.status) {
    await logActivity({
      actor: req.user,
      action: `batch_${patch.status}`,
      entityType: 'processor_batch',
      entityId: data.id,
      metadata: { batchNo: data.batch_no, netKg: data.total_net_kg },
      req,
    });
  }

  return ok(res, data);
}

module.exports = {
  listIntake,
  createIntake,
  listBatches,
  getBatch,
  createBatch,
  updateBatch,
};
