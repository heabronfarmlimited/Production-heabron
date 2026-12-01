'use strict';

/**
 * "Contact farmer", answered without handing over a phone number.
 *
 * WHY IT WORKS THIS WAY
 *
 * A supplier looking at a failed delivery wants to reach the farmer. Two
 * facts decide what that can mean here.
 *
 * A farmer has no account. `farmers` carries `created_by_agent_id` and no
 * `user_id`; the mobile app belongs to the field agent. So an "in-app
 * message to the farmer" has nowhere to land — there is no inbox.
 *
 * And the phone number is deliberately masked from partners. An earlier
 * version of the farmer endpoint returned NIN, BVN, phone, address and
 * ID-document URLs to any partner who could see the record; that was
 * fixed, and "just show the number on this one screen" would undo it.
 *
 * So the message is routed to the field agent who holds that farmer's
 * record, and the agent delivers it. The partner sees that it was sent,
 * and later what the agent reported back. Nobody sees a phone number, and
 * unlike a phone call there is a record of what was asked and when it was
 * passed on.
 *
 * WHEN NOBODY HOLDS THE RECORD
 *
 * A farmer onboarded by a bulk import, or by an agent who has since left,
 * has no agent on the record. Those messages are saved as `unrouted`
 * rather than refused, and Heabron can assign them. Refusing would leave
 * the supplier with no way through at all; dropping them silently would
 * leave them waiting for an answer that was never coming.
 */

const { supabaseAdmin } = require('../config/supabase');
const { ok, created, paginated } = require('../utils/response');
const { parsePagination } = require('../utils/pagination');
const { logActivity } = require('../utils/activity');
const logger = require('../utils/logger');
const {
  ModuleAccessError,
  resolveSubject,
  loadOwned,
  subjectLabels,
  withSubjects,
} = require('../services/partner-modules');

/**
 * Nothing on a message row may carry contact details.
 *
 * The agent and the partner both read these rows, and the obvious next
 * feature — "show who it went to" — is the one that would put a phone
 * number back in a partner's response. The agent is described by name
 * and public id only, assembled here rather than selected with `*`.
 */
const SELECT =
  'id, partner_id, farmer_id, cooperative_id, agent_id, lpo_id, order_id, body, status, delivered_at, delivery_note, closed_at, created_at';

/** Who carries a message to this subject, or null. */
async function routeTo(sb, { farmerId, cooperativeId }) {
  const table = farmerId ? 'farmers' : 'cooperatives';
  const id = farmerId || cooperativeId;
  const { data, error } = await sb
    .from(table)
    .select('id, created_by_agent_id')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data?.created_by_agent_id || null;
}

/** Names for the agents on a page of messages. Name and public id only. */
async function agentLabels(sb, rows) {
  const ids = [...new Set(rows.map((r) => r.agent_id).filter(Boolean))];
  if (!ids.length) return new Map();
  const { data, error } = await sb
    .from('profiles')
    .select('user_id, full_name, public_id')
    .in('user_id', ids);
  if (error) throw error;
  return new Map(
    (data || []).map((p) => [p.user_id, { name: p.full_name, publicId: p.public_id }]),
  );
}

/* ───────────────────────────────────────────── the partner's side */

async function listMessages(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  const { status, farmerId, lpoId, orderId } = req.query;

  let q = sb
    .from('partner_messages')
    .select(SELECT, { count: 'exact' })
    .eq('partner_id', req.user.partnerId);

  if (status) q = q.eq('status', status);
  if (farmerId) q = q.eq('farmer_id', farmerId);
  if (lpoId) q = q.eq('lpo_id', lpoId);
  if (orderId) q = q.eq('order_id', orderId);

  const { data, count, error } = await q.order('created_at', { ascending: false }).range(from, to);
  if (error) throw error;

  const rows = data || [];
  const [subjects, agents] = await Promise.all([subjectLabels(sb, rows), agentLabels(sb, rows)]);
  const shaped = withSubjects(rows, subjects).map((r) => ({
    ...r,
    agent: r.agent_id ? agents.get(r.agent_id) || null : null,
  }));

  return paginated(res, shaped, { page, pageSize, total: count || 0 });
}

async function createMessage(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const b = req.body;

  const subject = await resolveSubject(sb, {
    partnerId,
    farmerId: b.farmerId,
    cooperativeId: b.cooperativeId,
  });

  // Context, when there is any, has to be this partner's own record —
  // otherwise the id becomes a way to ask whether somebody else's order
  // exists.
  let lpoId = null;
  let orderId = null;
  if (b.lpoId) lpoId = (await loadOwned(sb, 'processor_lpos', b.lpoId, partnerId)).id;
  if (b.orderId) orderId = (await loadOwned(sb, 'supplier_orders', b.orderId, partnerId)).id;

  const agentId = await routeTo(sb, {
    farmerId: subject.farmer_id,
    cooperativeId: subject.cooperative_id,
  });

  const { data, error } = await sb
    .from('partner_messages')
    .insert({
      partner_id: partnerId,
      ...subject,
      agent_id: agentId,
      // The constraint keeps these two in step; setting both here rather
      // than defaulting the status means one place decides.
      status: agentId ? 'routed' : 'unrouted',
      lpo_id: lpoId,
      order_id: orderId,
      body: String(b.body).trim(),
      created_by: req.user.userId,
    })
    .select(SELECT)
    .single();
  if (error) throw error;

  if (agentId) {
    // The agent's app reads this. Not awaited for its result but awaited
    // all the same: on Vercel the lambda freezes when the response is
    // sent, and an un-awaited insert is simply discarded.
    const notice = await sb.from('notifications').insert({
      user_id: agentId,
      type: 'partner_message',
      title: 'A partner needs to reach a farmer',
      message: String(b.body).trim().slice(0, 300),
      metadata: { messageId: data.id, farmerId: subject.farmer_id || null },
    });
    if (notice.error) {
      // The message is saved and the agent will still see it in their
      // queue, so this is logged rather than failed. A refused send would
      // be worse than a missing badge.
      logger.error(
        { err: notice.error.message, messageId: data.id },
        'partner message notification failed',
      );
    }
  }

  await logActivity({
    actor: req.user,
    action: 'partner_message_sent',
    entityType: 'partner_message',
    entityId: data.id,
    metadata: { routed: Boolean(agentId) },
    req,
  });

  const [subjects, agents] = await Promise.all([
    subjectLabels(sb, [data]),
    agentLabels(sb, [data]),
  ]);
  const [shaped] = withSubjects([data], subjects);
  return created(res, { ...shaped, agent: data.agent_id ? agents.get(data.agent_id) : null });
}

async function closeMessage(req, res) {
  const sb = supabaseAdmin();
  const partnerId = req.user.partnerId;
  const before = await loadOwned(sb, 'partner_messages', req.params.messageId, partnerId, SELECT);

  if (before.status === 'closed') return ok(res, before);
  if (before.status === 'delivered') {
    throw new ModuleAccessError(
      'That message has already been delivered.',
      409,
    );
  }

  const { data, error } = await sb
    .from('partner_messages')
    .update({ status: 'closed', closed_at: new Date().toISOString() })
    .eq('id', before.id)
    .eq('partner_id', partnerId)
    .select(SELECT)
    .single();
  if (error) throw error;

  await logActivity({
    actor: req.user,
    action: 'partner_message_withdrawn',
    entityType: 'partner_message',
    entityId: data.id,
    req,
  });

  return ok(res, data);
}

/* ─────────────────────────────────────────────── the agent's side */

/**
 * What is waiting for this agent to carry.
 *
 * Scoped by `agent_id`, not by anything the caller sends: an agent asking
 * for another agent's queue is asking which farmers that agent holds.
 */
async function agentInbox(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);

  let q = sb
    .from('partner_messages')
    .select(`${SELECT}, partners(organization_name)`, { count: 'exact' })
    .eq('agent_id', req.user.userId);

  // Default to what still needs doing; `all` is for looking back.
  if (String(req.query.all) !== 'true') q = q.eq('status', 'routed');

  const { data, count, error } = await q.order('created_at', { ascending: false }).range(from, to);
  if (error) throw error;

  const rows = data || [];
  const subjects = await subjectLabels(sb, rows);
  return paginated(res, withSubjects(rows, subjects), { page, pageSize, total: count || 0 });
}

async function agentDeliver(req, res) {
  const sb = supabaseAdmin();

  // Loaded by id AND agent, so a guessed id tells the caller nothing.
  const { data: before, error: readError } = await sb
    .from('partner_messages')
    .select(SELECT)
    .eq('id', req.params.messageId)
    .eq('agent_id', req.user.userId)
    .maybeSingle();
  if (readError) throw readError;
  if (!before) throw new ModuleAccessError('Not found.', 404);

  if (before.status !== 'routed') {
    throw new ModuleAccessError(
      before.status === 'delivered'
        ? 'This message is already marked delivered.'
        : 'This message is no longer waiting to be delivered.',
      409,
    );
  }

  const { data, error } = await sb
    .from('partner_messages')
    .update({
      status: 'delivered',
      delivered_at: new Date().toISOString(),
      delivery_note: req.body.note ? String(req.body.note).trim() : null,
    })
    .eq('id', before.id)
    .eq('agent_id', req.user.userId)
    .select(SELECT)
    .single();
  if (error) throw error;

  await logActivity({
    actor: req.user,
    action: 'partner_message_delivered',
    entityType: 'partner_message',
    entityId: data.id,
    req,
  });

  return ok(res, data);
}

module.exports = {
  listMessages,
  createMessage,
  closeMessage,
  agentInbox,
  agentDeliver,
  routeTo,
  SELECT,
};
