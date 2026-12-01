#!/usr/bin/env node
'use strict';

/**
 * "Contact farmer", and the phone number that must not come back.
 *
 * Run: node --test scripts/verify-partner-messages.js
 *
 * THE RULE THIS FILE EXISTS TO HOLD
 *
 * A farmer's phone number, NIN, BVN and address are masked from partners.
 * That was a fix, after an endpoint returned all of them together. This
 * feature is the obvious place for one of them to come back: a supplier
 * asks to contact a farmer, and the shortest way to answer is a phone
 * number. So the column list is asserted, not reviewed — a later `select
 * ('*')` here would quietly undo the fix and nothing else would notice.
 *
 * THE ROUTING
 *
 * The message goes to the field agent who holds the farmer's record,
 * because the farmer has no account to receive it. A farmer with no agent
 * — bulk-imported, or onboarded by someone who has left — must be saved
 * as unrouted rather than refused or silently dropped: refusing leaves
 * the supplier with no way through, and dropping leaves them waiting for
 * an answer that was never coming.
 *
 * And an agent's inbox is scoped by their own id and nothing the caller
 * sends. Asking for another agent's queue is asking which farmers that
 * agent holds.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const SRC = path.join(__dirname, '..', 'src');
const CONTROLLER = path.join(SRC, 'controllers', 'partner.messages.controller.js');

const current = { sb: null, subject: null };

function loadController() {
  const resolved = require.resolve(CONTROLLER);
  delete require.cache[resolved];
  const originalLoad = Module._load;
  Module._load = function patched(request, parent, isMain) {
    if (request.endsWith('config/supabase')) return { supabaseAdmin: () => current.sb };
    if (request.endsWith('utils/logger')) return { info() {}, warn() {}, error() {}, debug() {} };
    if (request.endsWith('utils/activity')) {
      return { logActivity: async () => {}, changedFields: () => ({ before: null, after: null }) };
    }
    if (request.endsWith('services/partner-modules')) {
      const real = originalLoad(request, parent, isMain);
      return {
        ...real,
        resolveSubject: async (...args) => current.subject ?? real.resolveSubject(...args),
      };
    }
    return originalLoad(request, parent, isMain);
  };
  try {
    return require(resolved);
  } finally {
    Module._load = originalLoad;
    delete require.cache[resolved];
  }
}
const ctl = loadController();

function harness({ tables = {}, owned, inserted, updated }) {
  const writes = [];
  // Every filter applied, so a test can assert what a read was scoped to
  // rather than only what it returned. A read that forgets its scope
  // still returns the stubbed row, so the return value cannot catch it.
  const filters = [];
  const sb = {
    from(table) {
      const builder = {
        select: () => builder,
        eq: (col, val) => {
          filters.push({ table, col, val });
          return builder;
        },
        in: () => builder,
        not: () => builder,
        is: () => builder,
        or: () => builder,
        gte: () => builder,
        lte: () => builder,
        ilike: () => builder,
        gt: () => builder,
        order: () => builder,
        range: () => builder,
        limit: () => builder,
        insert(payload) {
          writes.push({ table, op: 'insert', payload });
          return builder;
        },
        update(payload) {
          writes.push({ table, op: 'update', payload });
          return builder;
        },
        maybeSingle: async () => ({
          data: table === 'partner_messages' ? (owned ?? null) : (tables[table] || [])[0] ?? null,
          error: null,
        }),
        single: async () => {
          const last = writes[writes.length - 1];
          if (last?.op === 'update') return { data: { ...owned, ...updated }, error: null };
          if (last?.op === 'insert') return { data: inserted ?? last.payload, error: null };
          return { data: owned ?? null, error: null };
        },
        then: (resolve, reject) =>
          Promise.resolve({
            data: tables[table] || [],
            count: (tables[table] || []).length,
            error: null,
          }).then(resolve, reject),
      };
      return builder;
    },
  };
  const sent = {};
  const res = {
    status(code) {
      sent.code = code;
      return res;
    },
    json(body) {
      sent.body = body;
      return res;
    },
  };
  return { sb, res, sent, writes, filters };
}

const call = async (
  fn,
  { tables, owned, inserted, updated, body = {}, params = {}, query = {}, subject = null, user = {} },
) => {
  const h = harness({ tables, owned, inserted, updated });
  current.sb = h.sb;
  current.subject = subject;
  try {
    await fn(
      {
        user: { partnerId: 'p-1', userId: 'u-1', orgType: 'supplier', role: 'partner', ...user },
        body,
        params,
        query,
      },
      h.res,
    );
  } finally {
    current.sb = null;
    current.subject = null;
  }
  return h;
};

/* ── no contact details, ever ──────────────────────────────────────── */

test('the message query never selects a phone number or an identity document', () => {
  const src = fs.readFileSync(CONTROLLER, 'utf8');
  for (const leak of ['phone', 'nin', 'bvn', 'address', 'id_document', 'date_of_birth']) {
    assert.ok(
      !new RegExp(`\\b${leak}\\b`, 'i').test(ctl.SELECT),
      `the message column list must not carry ${leak}`,
    );
  }
  // A later `select('*')` would hand back every column on the row, and on
  // the agent join every column on the profile. Asserted rather than
  // trusted to review.
  assert.ok(
    !/\.select\('\*'/.test(src) && !/select\(\s*'\*'/.test(src),
    'this controller must list its columns, never select *',
  );
});

test('the agent is described by name and public id only', () => {
  const src = fs.readFileSync(CONTROLLER, 'utf8');
  const profileSelect = /from\('profiles'\)\s*\.select\('([^']+)'\)/.exec(src);
  assert.ok(profileSelect, 'the agent lookup should be findable');
  assert.deepEqual(
    profileSelect[1].split(',').map((c) => c.trim()).sort(),
    ['full_name', 'public_id', 'user_id'],
  );
});

/* ── routing ───────────────────────────────────────────────────────── */

test('a message goes to the agent who holds the farmer record', async () => {
  const h = await call(ctl.createMessage, {
    subject: { farmer_id: 'f-1', cooperative_id: null },
    body: { farmerId: 'f-1', body: 'Can you bring the maize Thursday?' },
    tables: { farmers: [{ id: 'f-1', created_by_agent_id: 'agent-7' }] },
  });
  const write = h.writes.find((w) => w.table === 'partner_messages');
  assert.equal(write.payload.agent_id, 'agent-7');
  assert.equal(write.payload.status, 'routed');
});

test('a farmer with no agent is saved as unrouted, not refused', async () => {
  const h = await call(ctl.createMessage, {
    subject: { farmer_id: 'f-1', cooperative_id: null },
    body: { farmerId: 'f-1', body: 'Please call me' },
    tables: { farmers: [{ id: 'f-1', created_by_agent_id: null }] },
  });
  const write = h.writes.find((w) => w.table === 'partner_messages');
  assert.equal(write.payload.agent_id, null);
  assert.equal(write.payload.status, 'unrouted');
});

test('a farmer who is not in the table at all is unrouted, not a crash', async () => {
  const h = await call(ctl.createMessage, {
    subject: { farmer_id: 'f-ghost', cooperative_id: null },
    body: { farmerId: 'f-ghost', body: 'hello' },
    tables: {},
  });
  assert.equal(h.writes.find((w) => w.table === 'partner_messages').payload.status, 'unrouted');
});

test('a cooperative message routes through the cooperative record', async () => {
  const h = await call(ctl.createMessage, {
    subject: { farmer_id: null, cooperative_id: 'c-1' },
    body: { cooperativeId: 'c-1', body: 'Collection on Tuesday' },
    tables: { cooperatives: [{ id: 'c-1', created_by_agent_id: 'agent-9' }] },
  });
  const write = h.writes.find((w) => w.table === 'partner_messages');
  assert.equal(write.payload.agent_id, 'agent-9');
});

test('the body is trimmed, and the sender recorded', async () => {
  const h = await call(ctl.createMessage, {
    subject: { farmer_id: 'f-1', cooperative_id: null },
    body: { farmerId: 'f-1', body: '  bring the maize  ' },
    tables: { farmers: [{ id: 'f-1', created_by_agent_id: 'agent-7' }] },
  });
  const write = h.writes.find((w) => w.table === 'partner_messages');
  assert.equal(write.payload.body, 'bring the maize');
  assert.equal(write.payload.created_by, 'u-1');
  assert.equal(write.payload.partner_id, 'p-1');
});

test('a routed message notifies the agent', async () => {
  const h = await call(ctl.createMessage, {
    subject: { farmer_id: 'f-1', cooperative_id: null },
    body: { farmerId: 'f-1', body: 'Bring the maize Thursday' },
    tables: { farmers: [{ id: 'f-1', created_by_agent_id: 'agent-7' }] },
    inserted: { id: 'm-1', agent_id: 'agent-7', farmer_id: 'f-1' },
  });
  const notice = h.writes.find((w) => w.table === 'notifications');
  assert.ok(notice, 'the agent should be notified');
  assert.equal(notice.payload.user_id, 'agent-7');
  assert.equal(notice.payload.type, 'partner_message');
});

test('an unrouted message notifies nobody', async () => {
  const h = await call(ctl.createMessage, {
    subject: { farmer_id: 'f-1', cooperative_id: null },
    body: { farmerId: 'f-1', body: 'hello' },
    tables: { farmers: [{ id: 'f-1', created_by_agent_id: null }] },
    inserted: { id: 'm-2', agent_id: null, farmer_id: 'f-1' },
  });
  assert.equal(h.writes.find((w) => w.table === 'notifications'), undefined);
});

test('a message to an undisclosed farmer is refused', async () => {
  // No `subject` override, so the real disclosure check runs.
  await assert.rejects(
    call(ctl.createMessage, {
      body: { farmerId: 'f-1', body: 'hello' },
      tables: {},
    }),
    /has not been disclosed/i,
  );
});

/* ── the agent's side ──────────────────────────────────────────────── */

test('an agent can only deliver a message addressed to them', async () => {
  await assert.rejects(
    call(ctl.agentDeliver, {
      // maybeSingle returns null: the row exists but not for this agent,
      // which must read the same as not existing at all.
      owned: null,
      params: { messageId: 'm-1' },
      body: {},
      user: { userId: 'agent-other', role: 'field_agent' },
    }),
    /not found/i,
  );
});

test('the delivery read is scoped to the signed-in agent, not just the id', async () => {
  // The scope has to be asserted on the query, not on what came back: a
  // read that drops `.eq('agent_id', ...)` still returns the stubbed row,
  // so the happy path alone cannot catch it — and dropping it would let
  // any agent mark any partner's message delivered.
  const h = await call(ctl.agentDeliver, {
    owned: { id: 'm-1', status: 'routed', agent_id: 'agent-7' },
    updated: { status: 'delivered' },
    params: { messageId: 'm-1' },
    body: {},
    user: { userId: 'agent-7', role: 'field_agent' },
  });
  const scoped = h.filters.filter(
    (f) => f.table === 'partner_messages' && f.col === 'agent_id' && f.val === 'agent-7',
  );
  assert.ok(scoped.length >= 2, 'both the read and the write must be scoped to the agent');
});

test('the partner read is scoped to the signed-in organisation', async () => {
  const h = await call(ctl.closeMessage, {
    owned: { id: 'm-1', status: 'routed', partner_id: 'p-1' },
    updated: { status: 'closed' },
    params: { messageId: 'm-1' },
  });
  assert.ok(
    h.filters.some((f) => f.col === 'partner_id' && f.val === 'p-1'),
    'closing must be scoped to the partner',
  );
});

test('delivering stamps the time and keeps the note', async () => {
  const h = await call(ctl.agentDeliver, {
    owned: { id: 'm-1', status: 'routed', agent_id: 'agent-7' },
    updated: { status: 'delivered' },
    params: { messageId: 'm-1' },
    body: { note: '  Spoke to him at the market  ' },
    user: { userId: 'agent-7', role: 'field_agent' },
  });
  const write = h.writes.find((w) => w.op === 'update');
  assert.equal(write.payload.status, 'delivered');
  assert.ok(write.payload.delivered_at);
  assert.equal(write.payload.delivery_note, 'Spoke to him at the market');
});

test('a message already delivered is not delivered twice', async () => {
  await assert.rejects(
    call(ctl.agentDeliver, {
      owned: { id: 'm-1', status: 'delivered', agent_id: 'agent-7' },
      params: { messageId: 'm-1' },
      body: {},
      user: { userId: 'agent-7', role: 'field_agent' },
    }),
    /already marked delivered/i,
  );
});

test('a withdrawn message cannot then be delivered', async () => {
  await assert.rejects(
    call(ctl.agentDeliver, {
      owned: { id: 'm-1', status: 'closed', agent_id: 'agent-7' },
      params: { messageId: 'm-1' },
      body: {},
      user: { userId: 'agent-7', role: 'field_agent' },
    }),
    /no longer waiting/i,
  );
});

test('the agent inbox is scoped by the signed-in agent, not by a query', () => {
  const src = fs.readFileSync(CONTROLLER, 'utf8');
  const inbox = /async function agentInbox[\s\S]*?\n}/.exec(src)[0];
  assert.ok(
    /\.eq\('agent_id', req\.user\.userId\)/.test(inbox),
    'the inbox must filter on the signed-in agent',
  );
  assert.ok(
    !/req\.query\.agentId/.test(inbox),
    'the inbox must not take an agent id from the caller',
  );
});

/* ── the partner withdrawing one ───────────────────────────────────── */

test('a partner can withdraw a message that has not been delivered', async () => {
  const h = await call(ctl.closeMessage, {
    owned: { id: 'm-1', status: 'routed', partner_id: 'p-1' },
    updated: { status: 'closed' },
    params: { messageId: 'm-1' },
  });
  const write = h.writes.find((w) => w.op === 'update');
  assert.equal(write.payload.status, 'closed');
  assert.ok(write.payload.closed_at);
});

test('a delivered message cannot be withdrawn after the fact', async () => {
  await assert.rejects(
    call(ctl.closeMessage, {
      owned: { id: 'm-1', status: 'delivered', partner_id: 'p-1' },
      params: { messageId: 'm-1' },
    }),
    /already been delivered/i,
  );
});
