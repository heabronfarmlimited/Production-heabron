'use strict';

/**
 * Local Purchase Orders, and the two records that hang off them.
 *
 * THE ORDER OF THINGS
 *
 *   1. The LPO       — we will take this much of this crop at this price
 *   2. The collection — what actually arrived against it
 *   3. The payment    — what actually left against it
 *
 * Collections and payments both carry `lpo_id` and both roll up onto the
 * order by database trigger, so nothing here adds figures by hand. A
 * controller that recomputes a header total is a controller that will one
 * day disagree with its own lines.
 *
 * WHY THE ADVANCE IS THE POINT
 *
 * An aggregator pays a farmer before harvest so the farmer can buy inputs.
 * The risk is the oldest one in the trade: take the advance, then sell the
 * crop to whoever arrives first with cash. Nothing stops that except
 * knowing, before writing the next order, that this farmer is already
 * holding money against a crop that has not come in. `outstanding` on the
 * list response is that number, and it is why `advance_paid` is tracked
 * separately from the total paid.
 *
 * WHAT A PROCESSOR MAY ACT ON
 *
 * Only their own orders, and only for farmers and cooperatives Heabron has
 * disclosed to them. `resolveSubject` enforces the second and
 * `loadOwned` the first; the database enforces both again, because a
 * money record is not the place to trust one layer.
 */

const { supabaseAdmin } = require('../config/supabase');
const { ok, created, paginated } = require('../utils/response');
const { parsePagination } = require('../utils/pagination');
const { logActivity, changedFields } = require('../utils/activity');
const {
  ModuleAccessError,
  resolveSubject,
  loadOwned,
  subjectLabels,
  withSubjects,
} = require('../services/partner-modules');

/**
 * The moves an order may make, and what each one is called.
 *
 * Written out rather than inferred, because "which button does this
 * status show" and "may this status become that one" are the same
 * question and should have one answer. The database refuses a move out of
 * a settled order as well; this table is what gives the refusal a sentence
 * a person can read.
 */
const NEXT = Object.freeze({
  draft: ['sent', 'cancelled'],
  sent: ['accepted', 'cancelled'],
  accepted: ['ready_for_pickup', 'collected', 'cancelled'],
  ready_for_pickup: ['collected', 'cancelled'],
  collected: ['paid', 'cancelled'],
  paid: [],
  cancelled: [],
});

/** The timestamp each status stamps on the row. */
const STAMP = Object.freeze({
  sent: 'sent_at',
  accepted: 'accepted_at',
  ready_for_pickup: 'ready_at',
  collected: 'collected_at',
  paid: 'paid_at',
  cancelled: 'cancelled_at',
});

const SELECT = '*';

/**
 * What is still owed, and what is still at risk.
 *
 * `outstanding` is what the aggregator still owes against the value that
 * has actually been established — the collected value once anything has
 * been collected, the ordered value before that. Using the ordered value
 * after a short delivery would show money owed for crop that never came.
 *
 * `atRisk` is the other direction: money already handed over against an
 * order that has not been collected. That is the figure that should stop
 * a second advance being written to the same farmer.
 */
function withMoney(row) {
  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };
  const collected = num(row.collected_value);
  const payable = collected > 0 ? collected : num(row.total_amount);
  const paid = num(row.amount_paid);
  const settled = row.status === 'paid' || row.status === 'cancelled';
  return {
    ...row,
    payable: Math.round(payable * 100) / 100,
    outstanding: Math.round(Math.max(0, payable - paid) * 100) / 100,
    atRisk:
      settled || collected > 0 ? 0 : Math.round(num(row.advance_paid) * 100) / 100,
  };
}

/* ─────────────────────────────────────────────────────────────── list */

async function listLpos(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  const { status, crop, season, farmerId, search, openOnly } = req.query;

  let q = sb
    .from('processor_lpos')
    .select(SELECT, { count: 'exact' })
    .eq('partner_id', req.user.partnerId);

  if (status) q = q.eq('status', status);
  if (crop) q = q.eq('crop', crop);
  if (season) q = q.eq('season', season);
  if (farmerId) q = q.eq('farmer_id', farmerId);
  // "Still live" — everything that has not settled one way or the other.
  if (String(openOnly) === 'true') q = q.not('status', 'in', '("paid","cancelled")');
  if (search) q = q.ilike('lpo_no', `%${String(search).trim()}%`);

  const { data, count, error } = await q.order('created_at', { ascending: false }).range(from, to);
  if (error) throw error;

  const labels = await subjectLabels(sb, data || []);
  return paginated(res, withSubjects(data, labels).map(withMoney), {
    page,
    pageSize,
    total: count || 0,
  });
}

/* ───────────────────────────────────────────────────── one, in detail */

async function getLpo(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const lpo = await loadOwned(sb, 'processor_lpos', req.params.lpoId, partnerId);

  const [collections, payments] = await Promise.all([
    sb
      .from('processor_intake')
      .select('id, intake_no, crop, gross_weight_kg, deduction_kg, net_weight_kg, grade, price_per_kg, amount, received_at, notes')
      .eq('lpo_id', lpo.id)
      .order('received_at', { ascending: false }),
    sb
      .from('processor_payments')
      .select('id, payment_no, kind, amount, paid_at, method, reference, note')
      .eq('lpo_id', lpo.id)
      .order('paid_at', { ascending: false }),
  ]);
  if (collections.error) throw collections.error;
  if (payments.error) throw payments.error;

  const labels = await subjectLabels(sb, [lpo]);
  const [shaped] = withSubjects([lpo], labels);

  return ok(res, {
    ...withMoney(shaped),
    collections: collections.data || [],
    payments: payments.data || [],
    // The moves this order can still make. Sent so the page does not keep
    // its own copy of the state machine and drift from this one.
    allowedNext: NEXT[lpo.status] || [],
  });
}

/* ───────────────────────────────────────────────────────────── create */

async function createLpo(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const b = req.body;

  const subject = await resolveSubject(sb, {
    partnerId,
    farmerId: b.farmerId,
    cooperativeId: b.cooperativeId,
  });

  const { data, error } = await sb
    .from('processor_lpos')
    .insert({
      partner_id: partnerId,
      ...subject,
      crop: b.crop,
      season: b.season || null,
      quantity_kg: b.quantityKg,
      price_per_kg: b.pricePerKg,
      expected_date: b.expectedDate || null,
      notes: b.notes || null,
      created_by: req.user.userId,
      // total_amount and lpo_no are set by trigger.
    })
    .select(SELECT)
    .single();
  if (error) throw error;

  await logActivity({
    actor: req.user,
    action: 'lpo_created',
    entityType: 'processor_lpo',
    entityId: data.id,
    metadata: {
      lpoNo: data.lpo_no,
      crop: data.crop,
      quantityKg: data.quantity_kg,
      total: data.total_amount,
    },
    req,
  });

  return created(res, withMoney(data));
}

/* ──────────────────────────────────────────── edit, while it is a draft */

async function updateLpo(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const before = await loadOwned(sb, 'processor_lpos', req.params.lpoId, partnerId);

  // Price and quantity are the terms the farmer agreed to. Once the order
  // has been sent, changing them silently rewrites that agreement, so a
  // change after `draft` means cancelling and writing a new order.
  if (before.status !== 'draft') {
    throw new ModuleAccessError(
      `LPO ${before.lpo_no} has already been sent. Cancel it and write a new one to change the terms.`,
      409,
    );
  }

  const b = req.body;
  const patch = {};
  if (b.crop !== undefined) patch.crop = b.crop;
  if (b.season !== undefined) patch.season = b.season || null;
  if (b.quantityKg !== undefined) patch.quantity_kg = b.quantityKg;
  if (b.pricePerKg !== undefined) patch.price_per_kg = b.pricePerKg;
  if (b.expectedDate !== undefined) patch.expected_date = b.expectedDate || null;
  if (b.notes !== undefined) patch.notes = b.notes || null;
  if (Object.keys(patch).length === 0) return ok(res, withMoney(before));

  const { data, error } = await sb
    .from('processor_lpos')
    .update(patch)
    .eq('id', before.id)
    .eq('partner_id', partnerId)
    .select(SELECT)
    .single();
  if (error) throw error;

  const diff = changedFields(before, data);
  await logActivity({
    actor: req.user,
    action: 'lpo_updated',
    entityType: 'processor_lpo',
    entityId: data.id,
    metadata: { lpoNo: data.lpo_no },
    before: diff.before,
    after: diff.after,
    req,
  });

  return ok(res, withMoney(data));
}

/* ───────────────────────────────────────────────────── move its status */

async function setLpoStatus(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const before = await loadOwned(sb, 'processor_lpos', req.params.lpoId, partnerId);
  const next = req.body.status;

  if (next === before.status) return ok(res, withMoney(before));

  const allowed = NEXT[before.status] || [];
  if (!allowed.includes(next)) {
    throw new ModuleAccessError(
      allowed.length === 0
        ? `LPO ${before.lpo_no} is ${before.status} and cannot change.`
        : `An LPO that is ${before.status} can only become ${allowed.join(' or ')}.`,
      409,
    );
  }

  // Marking an order collected when nothing was weighed in against it
  // would put tonnage on the dashboard that never came through the gate.
  if (next === 'collected' && Number(before.collected_kg) <= 0) {
    throw new ModuleAccessError(
      `Record the collection against LPO ${before.lpo_no} first — nothing has been weighed in against it.`,
      409,
    );
  }

  // "Paid" has to mean paid. Without this an order settles on the screen
  // while the farmer is still owed, and the outstanding figure that the
  // next advance decision rests on quietly goes to zero.
  if (next === 'paid') {
    const money = withMoney(before);
    if (money.outstanding > 0) {
      throw new ModuleAccessError(
        `LPO ${before.lpo_no} still has ${money.outstanding} outstanding. Record the payment first.`,
        409,
      );
    }
  }

  if (next === 'cancelled' && Number(before.amount_paid) > 0) {
    throw new ModuleAccessError(
      `LPO ${before.lpo_no} has ${before.amount_paid} already paid against it and cannot simply be cancelled.`,
      409,
    );
  }

  const patch = { status: next };
  const stamp = STAMP[next];
  // Re-stamped only if empty, so a correction does not move the date the
  // crop was actually collected.
  if (stamp && !before[stamp]) patch[stamp] = new Date().toISOString();
  if (next === 'cancelled') patch.cancel_reason = req.body.reason || null;

  const { data, error } = await sb
    .from('processor_lpos')
    .update(patch)
    .eq('id', before.id)
    .eq('partner_id', partnerId)
    .select(SELECT)
    .single();
  if (error) throw error;

  await logActivity({
    actor: req.user,
    action: `lpo_${next}`,
    entityType: 'processor_lpo',
    entityId: data.id,
    metadata: { lpoNo: data.lpo_no },
    before: { status: before.status },
    after: { status: data.status },
    reason: req.body.reason || null,
    req,
  });

  return ok(res, withMoney(data));
}

/* ──────────────────────────────────────────── 3. payment / advance */

async function listPayments(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  const { lpoId, kind } = req.query;

  let q = sb
    .from('processor_payments')
    .select('*, processor_lpos(lpo_no, crop, status, farmer_id, cooperative_id)', {
      count: 'exact',
    })
    .eq('partner_id', req.user.partnerId);

  if (lpoId) q = q.eq('lpo_id', lpoId);
  if (kind) q = q.eq('kind', kind);

  const { data, count, error } = await q.order('paid_at', { ascending: false }).range(from, to);
  if (error) throw error;

  // The subject lives on the order, not on the payment, so it is lifted
  // onto the row for labelling rather than being looked up again.
  const rows = (data || []).map((r) => ({
    ...r,
    farmer_id: r.processor_lpos?.farmer_id || null,
    cooperative_id: r.processor_lpos?.cooperative_id || null,
  }));
  const labels = await subjectLabels(sb, rows);
  return paginated(res, withSubjects(rows, labels), { page, pageSize, total: count || 0 });
}

async function createPayment(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const b = req.body;

  const lpo = await loadOwned(sb, 'processor_lpos', b.lpoId, partnerId);

  // The caller does not choose this. An advance is money paid before the
  // crop is in hand — that is what the word means, and whether it is true
  // is a fact about the order, not a field on a form. Letting a client
  // label a post-collection payment an advance would corrupt the one
  // figure this whole subsystem exists to produce.
  const kind = Number(lpo.collected_kg) > 0 ? 'balance' : 'advance';

  const { data, error } = await sb
    .from('processor_payments')
    .insert({
      partner_id: partnerId,
      lpo_id: lpo.id,
      kind,
      amount: b.amount,
      paid_at: b.paidAt || new Date().toISOString(),
      method: b.method || null,
      reference: b.reference || null,
      note: b.note || null,
      created_by: req.user.userId,
    })
    .select('*')
    .single();
  if (error) throw error;

  await logActivity({
    actor: req.user,
    action: kind === 'advance' ? 'lpo_advance_paid' : 'lpo_payment_recorded',
    entityType: 'processor_payment',
    entityId: data.id,
    metadata: { lpoNo: lpo.lpo_no, paymentNo: data.payment_no, amount: data.amount, kind },
    req,
  });

  // Re-read: the triggers have moved the order's totals and the page needs
  // the new outstanding figure, not the one from before this payment.
  const { data: fresh } = await sb
    .from('processor_lpos')
    .select(SELECT)
    .eq('id', lpo.id)
    .single();

  return created(res, { payment: data, lpo: fresh ? withMoney(fresh) : null });
}

/* ───────────────────────────────── what a farmer is already holding */

/**
 * Advances outstanding against crop that has not arrived.
 *
 * Read before writing a new order to a farmer who has one open. It is a
 * list rather than a single number so the aggregator can see which crop
 * and which season the exposure is against — "₦400,000 outstanding" is
 * not actionable, "₦400,000 on last season's maize" is.
 */
async function exposure(req, res) {
  const sb = supabaseAdmin();
  const { farmerId, cooperativeId } = req.query;

  let q = sb
    .from('processor_lpos')
    .select(SELECT)
    .eq('partner_id', req.user.partnerId)
    .gt('advance_paid', 0)
    .not('status', 'in', '("paid","cancelled")');

  if (farmerId) q = q.eq('farmer_id', farmerId);
  if (cooperativeId) q = q.eq('cooperative_id', cooperativeId);

  const { data, error } = await q.order('created_at', { ascending: false }).limit(200);
  if (error) throw error;

  const labels = await subjectLabels(sb, data || []);
  const rows = withSubjects(data, labels).map(withMoney);
  const total = rows.reduce((sum, r) => sum + r.atRisk, 0);

  return ok(res, { rows, totalAtRisk: Math.round(total * 100) / 100 });
}

module.exports = {
  listLpos,
  getLpo,
  createLpo,
  updateLpo,
  setLpoStatus,
  listPayments,
  createPayment,
  exposure,
  // Exported for the tests, which assert the state machine directly rather
  // than inferring it from a sequence of requests.
  NEXT,
  withMoney,
};
