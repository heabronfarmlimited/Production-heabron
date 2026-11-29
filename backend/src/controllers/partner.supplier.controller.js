'use strict';

/**
 * Catalogue and orders, for an input supplier.
 *
 * WHAT A SUPPLIER IS DOING HERE
 *
 * Publishing what they sell and at what price, and recording orders placed
 * by the cooperatives and farmers Heabron has disclosed to them. The point
 * of having it on the platform rather than in the supplier's own system is
 * that a financing request can be costed against what somebody actually
 * sells, in the state they sell it in, at this season's price.
 *
 * TWO THINGS THE DATABASE DOES, NOT THIS FILE
 *
 * A line's total is quantity x unit price, and an order's total is the sum
 * of its lines — both maintained by trigger in migration 021. The client
 * never sends a total. A client that could send its own total could send
 * one that disagrees with the lines, and reconciling that afterwards is
 * somebody's afternoon and an argument with a customer.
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

/* ─────────────────────────────────────────────────────────── catalogue */

async function listProducts(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  const { category, search, includeInactive } = req.query;

  let q = sb
    .from('supplier_products')
    .select('*, supplier_prices(*)', { count: 'exact' })
    .eq('partner_id', req.user.partnerId);

  // Retired products stay in the catalogue so past orders still read
  // correctly; they are hidden unless asked for.
  if (String(includeInactive) !== 'true') q = q.eq('active', true);
  if (category) q = q.eq('category', category);
  if (search) {
    const term = `%${String(search).trim()}%`;
    q = q.or(`name.ilike.${term},sku.ilike.${term}`);
  }

  const { data, count, error } = await q.order('name').range(from, to);
  if (error) throw error;
  return paginated(res, data || [], { page, pageSize, total: count || 0 });
}

async function createProduct(req, res) {
  const sb = supabaseAdmin();
  const b = req.body;

  const { data, error } = await sb
    .from('supplier_products')
    .insert({
      partner_id: req.user.partnerId,
      sku: b.sku || null,
      name: b.name,
      category: b.category || 'other',
      unit: b.unit || 'unit',
      description: b.description || null,
      active: b.active !== false,
    })
    .select()
    .single();
  if (error) throw error;

  await logActivity({
    actor: req.user,
    action: 'product_created',
    entityType: 'supplier_product',
    entityId: data.id,
    metadata: { name: data.name, sku: data.sku },
    req,
  });

  return created(res, data);
}

async function updateProduct(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const existing = await loadOwned(sb, 'supplier_products', req.params.productId, partnerId);
  const b = req.body;

  const patch = {};
  for (const [key, col] of [
    ['sku', 'sku'],
    ['name', 'name'],
    ['category', 'category'],
    ['unit', 'unit'],
    ['description', 'description'],
    ['active', 'active'],
  ]) {
    if (b[key] !== undefined) patch[col] = b[key];
  }
  if (Object.keys(patch).length === 0) return ok(res, existing);

  const { data, error } = await sb
    .from('supplier_products')
    .update(patch)
    .eq('id', existing.id)
    .eq('partner_id', partnerId)
    .select()
    .single();
  if (error) throw error;
  return ok(res, data);
}

/**
 * Add a price for a product, in a state, for a season.
 *
 * Prices are added, never edited in place. An order costed last season
 * against ₦18,500 must still read as ₦18,500 after this season's price is
 * set, and the line items copy the figure anyway — but the price list
 * itself is also the evidence of what was quoted, so overwriting it
 * destroys the answer to "what were we charging in March".
 */
async function addPrice(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const product = await loadOwned(sb, 'supplier_products', req.params.productId, partnerId);
  const b = req.body;

  const { data, error } = await sb
    .from('supplier_prices')
    .insert({
      product_id: product.id,
      state: b.state || null,
      season: b.season || null,
      unit_price: b.unitPrice,
      valid_from: b.validFrom || null,
      valid_to: b.validTo || null,
    })
    .select()
    .single();
  if (error) throw error;
  return created(res, data);
}

/* ────────────────────────────────────────────────────────────── orders */

async function listOrders(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  const { status, search } = req.query;

  let q = sb
    .from('supplier_orders')
    .select('*, supplier_order_items(*)', { count: 'exact' })
    .eq('partner_id', req.user.partnerId);

  if (status) q = q.eq('status', status);
  if (search) q = q.ilike('order_no', `%${String(search).trim()}%`);

  const { data, count, error } = await q
    .order('created_at', { ascending: false })
    .range(from, to);
  if (error) throw error;

  const labels = await subjectLabels(sb, data || []);
  return paginated(res, withSubjects(data, labels), { page, pageSize, total: count || 0 });
}

async function getOrder(req, res) {
  const sb = supabaseAdmin();
  const order = await loadOwned(
    sb,
    'supplier_orders',
    req.params.orderId,
    req.user.partnerId,
    '*, supplier_order_items(*)',
  );
  const labels = await subjectLabels(sb, [order]);
  const [row] = withSubjects([order], labels);
  return ok(res, row);
}

/**
 * Create an order and its lines together.
 *
 * One call rather than create-then-add-items, because an order with no
 * lines is not a thing a supplier means to create: if the line insert
 * failed on the second call, the first would have left an empty order
 * sitting in the list with a number already spent on it.
 */
async function createOrder(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const b = req.body;

  const subject = await resolveSubject(sb, {
    partnerId,
    farmerId: b.farmerId,
    cooperativeId: b.cooperativeId,
  });

  // Every product must be this supplier's own. Checked in one query rather
  // than per line: a loop here is a round trip per item on a 40-line order.
  const productIds = [...new Set((b.items || []).map((i) => i.productId))];
  const { data: products, error: prodErr } = await sb
    .from('supplier_products')
    .select('id, name, unit')
    .eq('partner_id', partnerId)
    .in('id', productIds);
  if (prodErr) throw prodErr;

  const byId = new Map((products || []).map((p) => [p.id, p]));
  const missing = productIds.filter((id) => !byId.has(id));
  if (missing.length) {
    throw new ModuleAccessError(
      `${missing.length === 1 ? 'A product' : `${missing.length} products`} on this order are not in your catalogue.`,
      400,
    );
  }

  const { data: order, error } = await sb
    .from('supplier_orders')
    .insert({
      partner_id: partnerId,
      ...subject,
      status: b.status || 'draft',
      currency: b.currency || 'NGN',
      expected_date: b.expectedDate || null,
      placed_at: b.status && b.status !== 'draft' ? new Date().toISOString() : null,
      notes: b.notes || null,
      created_by: req.user.userId,
    })
    .select()
    .single();
  if (error) throw error;

  const items = (b.items || []).map((i) => {
    const p = byId.get(i.productId);
    return {
      order_id: order.id,
      product_id: i.productId,
      // Copied so the order still reads correctly after the catalogue moves on.
      name_at_order: p.name,
      unit: p.unit,
      quantity: i.quantity,
      unit_price: i.unitPrice,
    };
  });

  const { error: itemErr } = await sb.from('supplier_order_items').insert(items);
  if (itemErr) {
    /*
     * Roll the order back by hand.
     *
     * There is no transaction across two PostgREST calls, so the choice is
     * between deleting the header and leaving an order with no lines and a
     * spent number in the supplier's list. The delete is best-effort and
     * the original error is what the caller sees either way.
     */
    await sb.from('supplier_orders').delete().eq('id', order.id).eq('partner_id', partnerId);
    throw itemErr;
  }

  // Re-read: the trigger has set `total_amount` since the insert above.
  const { data: full, error: readErr } = await sb
    .from('supplier_orders')
    .select('*, supplier_order_items(*)')
    .eq('id', order.id)
    .single();
  if (readErr) throw readErr;

  await logActivity({
    actor: req.user,
    action: 'order_created',
    entityType: 'supplier_order',
    entityId: order.id,
    metadata: { orderNo: full.order_no, total: full.total_amount, lines: items.length },
    req,
  });

  return created(res, full);
}

/** Move an order along its status track, and stamp the dates that go with it. */
async function updateOrderStatus(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const existing = await loadOwned(sb, 'supplier_orders', req.params.orderId, partnerId);
  const next = req.body.status;

  /*
   * The order a supplier's paperwork actually moves in.
   *
   * Enforced because the dates below are derived from it: stamping
   * `delivered_at` on an order that was never dispatched produces a
   * delivery record nobody can explain. Cancelling is allowed from
   * anywhere short of delivered, which is the one real exception.
   */
  const FLOW = {
    draft: ['placed', 'cancelled'],
    placed: ['confirmed', 'cancelled'],
    confirmed: ['dispatched', 'cancelled'],
    dispatched: ['delivered', 'failed_delivery', 'cancelled'],
    /*
      A FAILED DELIVERY IS NOT AN END STATE.

      The van reached the village and came back full. It goes again, so this
      must return to `dispatched`; it can also be marked delivered directly,
      because somebody often hands the goods over on the second trip and
      records the outcome rather than the journey. Only if the farmer finally
      refuses does it become `cancelled`.

      Before this existed, such an order either sat in `dispatched` for ever
      or was marked `cancelled` — which says the order was called off, and
      loses both the fact that the goods travelled and the money that may
      already have changed hands.
    */
    failed_delivery: ['dispatched', 'delivered', 'cancelled'],
    delivered: [],
    cancelled: [],
  };
  if (!FLOW[existing.status]?.includes(next)) {
    throw new ModuleAccessError(
      existing.status === next
        ? `This order is already ${next}.`
        : `An order that is ${existing.status} cannot become ${next}.`,
      409,
    );
  }

  const patch = { status: next };
  const now = new Date().toISOString();
  if (next === 'placed') patch.placed_at = now;
  if (next === 'delivered') patch.delivered_at = now;
  if (req.body.notes !== undefined) patch.notes = req.body.notes;

  /*
    WHY A FAILED DELIVERY HAS TO CARRY A REASON.

    The point of the status is to be counted by cause: "bad road" eleven
    times in one LGA is an operational decision, and it cannot be read out
    of a notes field. The database refuses the row without one
    (`supplier_order_failure_has_reason`); rejecting it here gives the
    person a sentence instead of a constraint violation.
  */
  if (next === 'failed_delivery') {
    if (!req.body.failureReason) {
      throw new ModuleAccessError('Say why the delivery failed.', 400);
    }
    patch.failure_reason = req.body.failureReason;
    patch.failure_note = req.body.failureNote || null;
    patch.failed_at = now;
    // How many times the van has been out. A second failure on one order is
    // a different conversation from a first.
    patch.delivery_attempts = Number(existing.delivery_attempts || 0) + 1;
  }

  const { data, error } = await sb
    .from('supplier_orders')
    .update(patch)
    .eq('id', existing.id)
    .eq('partner_id', partnerId)
    .select('*, supplier_order_items(*)')
    .single();
  if (error) throw error;

  await logActivity({
    actor: req.user,
    action: `order_${next}`,
    entityType: 'supplier_order',
    entityId: data.id,
    metadata: { orderNo: data.order_no, from: existing.status },
    req,
  });

  return ok(res, data);
}

/**
 * PATCH /partner/orders/:orderId/payment — unpaid or paid.
 *
 * Its own endpoint rather than a field on the status update, because
 * payment and delivery are independent: an order can be paid before it is
 * dispatched, settled on the doorstep, or delivered on credit and paid
 * three weeks later. Folding payment into the status flow would force an
 * order through one to record the other.
 *
 * `paid_at` is written here and nowhere else. The database requires the two
 * to agree (`supplier_order_paid_at_matches_status`), so a row that says
 * paid with no date cannot exist — but only if one place sets both.
 */
async function updateOrderPayment(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const existing = await loadOwned(sb, 'supplier_orders', req.params.orderId, partnerId);
  const next = req.body.paymentStatus;

  if (existing.payment_status === next) {
    throw new ModuleAccessError(`This order is already marked ${next}.`, 409);
  }
  // A draft is not an order yet, so there is nothing to have been paid for.
  if (existing.status === 'draft') {
    throw new ModuleAccessError('Place the order before recording payment.', 409);
  }

  const patch = {
    payment_status: next,
    // Cleared on the way back to unpaid: a date left behind would outlive
    // the fact it recorded and break the constraint above.
    paid_at: next === 'paid' ? new Date().toISOString() : null,
  };

  const { data, error } = await sb
    .from('supplier_orders')
    .update(patch)
    .eq('id', existing.id)
    .eq('partner_id', partnerId)
    .select('*, supplier_order_items(*)')
    .single();
  if (error) throw error;

  await logActivity({
    actor: req.user,
    action: `order_marked_${next}`,
    entityType: 'supplier_order',
    entityId: data.id,
    metadata: { orderNo: data.order_no, from: existing.payment_status },
  });

  return ok(res, data);
}

module.exports = {
  listProducts,
  createProduct,
  updateProduct,
  addPrice,
  listOrders,
  getOrder,
  createOrder,
  updateOrderStatus,
  updateOrderPayment,
};
