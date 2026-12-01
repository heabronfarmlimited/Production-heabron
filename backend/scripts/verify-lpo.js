#!/usr/bin/env node
'use strict';

/**
 * The LPO, the collection and the payment.
 *
 * Run: node --test scripts/verify-lpo.js
 *
 * WHAT IS BEING PROTECTED
 *
 * Money leaving a business against a promise of crop. Three rules carry
 * the weight and each is asserted from both sides.
 *
 * An advance is money paid before the crop is in hand. That is a fact
 * about the order, not a checkbox, so the server decides it. If a client
 * could label a post-collection payment an advance — or the reverse — the
 * outstanding-advance figure would stop meaning anything, and that figure
 * is the only thing standing between an aggregator and a farmer who takes
 * the money and sells the harvest elsewhere.
 *
 * "Paid" has to mean paid. An order that settles on the screen while the
 * farmer is still owed takes the outstanding balance to zero, and the next
 * advance decision is made against a clean sheet that is not clean.
 *
 * "Collected" has to mean collected. Marking an order collected with
 * nothing weighed in puts tonnage on the dashboard that never came
 * through the gate, and that number goes to funders.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');

const SRC = path.join(__dirname, '..', 'src');

/**
 * The database the controller sees.
 *
 * Set per case by `callWith`. A box rather than a module swap, because the
 * controller captures `supabaseAdmin` at require time and reassigning the
 * real module afterwards changes nothing it can see.
 */
const current = { sb: null, subject: null };

function loadController() {
  const resolved = require.resolve(path.join(SRC, 'controllers', 'partner.lpo.controller.js'));
  delete require.cache[resolved];
  const originalLoad = Module._load;
  Module._load = function patched(request, parent, isMain) {
    if (request.endsWith('config/supabase')) return { supabaseAdmin: () => current.sb };
    if (request.endsWith('utils/logger')) return { info() {}, warn() {}, error() {}, debug() {} };
    if (request.endsWith('services/partner-modules')) {
      // The real module, with one seam. `resolveSubject` checks disclosure
      // against consent tables this harness does not model; leaving it
      // real by default keeps that gate under test, and `current.subject`
      // steps past it for the cases that are about something else.
      const real = originalLoad(request, parent, isMain);
      return {
        ...real,
        resolveSubject: async (...args) =>
          current.subject ?? real.resolveSubject(...args),
      };
    }
    if (request.endsWith('utils/activity')) {
      return { logActivity: async () => {}, changedFields: () => ({ before: null, after: null }) };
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
const lpo = loadController();
const { NEXT, withMoney } = lpo;

/** A stand-in for the one row `loadOwned` would have returned. */
const anLpo = (over = {}) => ({
  id: 'lpo-1',
  partner_id: 'p-1',
  lpo_no: 'LPO-0001',
  farmer_id: 'f-1',
  cooperative_id: null,
  crop: 'maize',
  quantity_kg: 1000,
  price_per_kg: 450,
  total_amount: 450000,
  status: 'draft',
  collected_kg: 0,
  collected_value: 0,
  amount_paid: 0,
  advance_paid: 0,
  collected_at: null,
  paid_at: null,
  ...over,
});

/**
 * Runs one controller action against a scripted database.
 *
 * `loadOwned` reads through `.maybeSingle()`, so that is what the builder
 * resolves; everything else resolves through `.single()` or awaits the
 * builder directly.
 */
function harness({ owned, updated, inserted, rows = {} }) {
  const writes = [];
  const sb = {
    from(table) {
      const builder = {
        _table: table,
        select: () => builder,
        eq: () => builder,
        gt: () => builder,
        not: () => builder,
        is: () => builder,
        or: () => builder,
        gte: () => builder,
        lte: () => builder,
        in: () => builder,
        ilike: () => builder,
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
        maybeSingle: async () => ({ data: owned ?? null, error: null }),
        single: async () => {
          const last = writes[writes.length - 1];
          if (last?.op === 'update') return { data: { ...owned, ...updated }, error: null };
          if (last?.op === 'insert') return { data: inserted ?? last.payload, error: null };
          return { data: owned ?? null, error: null };
        },
        then: (resolve, reject) =>
          Promise.resolve({ data: rows[table] || [], count: (rows[table] || []).length, error: null })
            .then(resolve, reject),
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
  return { sb, res, sent, writes };
}

const callWith = async (
  fn,
  { owned, body = {}, params = {}, query = {}, updated, inserted, rows, subject = null },
) => {
  const h = harness({ owned, updated, inserted, rows });
  current.sb = h.sb;
  current.subject = subject;
  try {
    await fn(
      { user: { partnerId: 'p-1', userId: 'u-1', orgType: 'processor' }, body, params, query },
      h.res,
    );
  } finally {
    current.sb = null;
    current.subject = null;
  }
  return h;
};

/* ── the state machine ─────────────────────────────────────────────── */

test('an order can only move the way the trade works', () => {
  assert.deepEqual(NEXT.draft, ['sent', 'cancelled']);
  assert.deepEqual(NEXT.sent, ['accepted', 'cancelled']);
  assert.ok(NEXT.accepted.includes('collected'));
  assert.deepEqual(NEXT.collected, ['paid', 'cancelled']);
});

test('a settled order is a dead end in both directions', () => {
  assert.deepEqual(NEXT.paid, []);
  assert.deepEqual(NEXT.cancelled, []);
});

test('payment never comes before collection in the allowed moves', () => {
  for (const [from, tos] of Object.entries(NEXT)) {
    if (from === 'collected') continue;
    assert.ok(!tos.includes('paid'), `${from} should not jump straight to paid`);
  }
});

/* ── what is owed, and what is at risk ─────────────────────────────── */

test('before anything is collected, the order value is what is payable', () => {
  const m = withMoney(anLpo());
  assert.equal(m.payable, 450000);
  assert.equal(m.outstanding, 450000);
});

test('once collected, the collected value is what is payable, not the order', () => {
  // The farmer brought 950kg against a 1000kg order. Paying the order
  // value would pay for 50kg that never arrived.
  const m = withMoney(anLpo({ collected_kg: 950, collected_value: 427500 }));
  assert.equal(m.payable, 427500);
  assert.equal(m.outstanding, 427500);
});

test('an advance reduces what is outstanding', () => {
  const m = withMoney(anLpo({ collected_value: 427500, amount_paid: 100000, advance_paid: 100000 }));
  assert.equal(m.outstanding, 327500);
});

test('outstanding never goes negative', () => {
  const m = withMoney(anLpo({ collected_value: 100000, amount_paid: 150000 }));
  assert.equal(m.outstanding, 0);
});

test('an advance against crop that has not arrived is money at risk', () => {
  const m = withMoney(anLpo({ status: 'accepted', advance_paid: 100000, amount_paid: 100000 }));
  assert.equal(m.atRisk, 100000);
});

test('once the crop arrives the advance stops being at risk', () => {
  const m = withMoney(
    anLpo({ status: 'collected', collected_kg: 950, collected_value: 427500, advance_paid: 100000, amount_paid: 100000 })
  );
  assert.equal(m.atRisk, 0);
});

test('a settled order carries no risk even if nothing was collected', () => {
  const m = withMoney(anLpo({ status: 'cancelled', advance_paid: 50000, amount_paid: 50000 }));
  assert.equal(m.atRisk, 0);
});

test('junk in a money column reads as zero, not NaN on the screen', () => {
  const m = withMoney(anLpo({ total_amount: null, collected_value: 'x', amount_paid: undefined }));
  assert.equal(m.payable, 0);
  assert.equal(m.outstanding, 0);
});

/* ── the status endpoint ───────────────────────────────────────────── */

test('an order cannot be marked collected with nothing weighed in', async () => {
  await assert.rejects(
    callWith(lpo.setLpoStatus, {
      owned: anLpo({ status: 'accepted' }),
      params: { lpoId: 'lpo-1' },
      body: { status: 'collected' },
    }),
    /nothing has been weighed in/i,
  );
});

test('an order with a collection can be marked collected, and is stamped', async () => {
  const h = await callWith(lpo.setLpoStatus, {
    owned: anLpo({ status: 'accepted', collected_kg: 950, collected_value: 427500 }),
    params: { lpoId: 'lpo-1' },
    body: { status: 'collected' },
    updated: { status: 'collected' },
  });
  const write = h.writes.find((w) => w.op === 'update');
  assert.equal(write.payload.status, 'collected');
  assert.ok(write.payload.collected_at, 'collected_at must be stamped');
});

test('an existing collection date is not overwritten by a later correction', async () => {
  const when = '2026-09-01T10:00:00.000Z';
  const h = await callWith(lpo.setLpoStatus, {
    owned: anLpo({ status: 'accepted', collected_kg: 10, collected_value: 10, collected_at: when }),
    params: { lpoId: 'lpo-1' },
    body: { status: 'collected' },
    updated: { status: 'collected' },
  });
  const write = h.writes.find((w) => w.op === 'update');
  assert.equal(write.payload.collected_at, undefined);
});

test('an order cannot be marked paid while the farmer is still owed', async () => {
  await assert.rejects(
    callWith(lpo.setLpoStatus, {
      owned: anLpo({ status: 'collected', collected_value: 427500, amount_paid: 100000, collected_at: 'x' }),
      params: { lpoId: 'lpo-1' },
      body: { status: 'paid' },
    }),
    /still has 327500 outstanding/i,
  );
});

test('an order paid in full can be marked paid', async () => {
  const h = await callWith(lpo.setLpoStatus, {
    owned: anLpo({ status: 'collected', collected_value: 427500, amount_paid: 427500, collected_at: 'x' }),
    params: { lpoId: 'lpo-1' },
    body: { status: 'paid' },
    updated: { status: 'paid' },
  });
  const write = h.writes.find((w) => w.op === 'update');
  assert.equal(write.payload.status, 'paid');
  assert.ok(write.payload.paid_at);
});

test('an order with money already paid out cannot simply be cancelled', async () => {
  await assert.rejects(
    callWith(lpo.setLpoStatus, {
      owned: anLpo({ status: 'accepted', amount_paid: 100000, advance_paid: 100000 }),
      params: { lpoId: 'lpo-1' },
      body: { status: 'cancelled', reason: 'farmer withdrew' },
    }),
    /already paid against it/i,
  );
});

test('a move the trade does not allow is refused with a readable reason', async () => {
  await assert.rejects(
    callWith(lpo.setLpoStatus, {
      owned: anLpo({ status: 'draft' }),
      params: { lpoId: 'lpo-1' },
      body: { status: 'collected' },
    }),
    /can only become sent or cancelled/i,
  );
});

test('a settled order refuses every move', async () => {
  await assert.rejects(
    callWith(lpo.setLpoStatus, {
      owned: anLpo({ status: 'paid', paid_at: 'x', collected_at: 'x' }),
      params: { lpoId: 'lpo-1' },
      body: { status: 'cancelled', reason: 'mistake' },
    }),
    /is paid and cannot change/i,
  );
});

/* ── terms stop being editable once the farmer has been asked ──────── */

test('a draft order can be edited', async () => {
  const h = await callWith(lpo.updateLpo, {
    owned: anLpo({ status: 'draft' }),
    params: { lpoId: 'lpo-1' },
    body: { pricePerKg: 470 },
    updated: { price_per_kg: 470 },
  });
  assert.equal(h.writes.find((w) => w.op === 'update').payload.price_per_kg, 470);
});

test('a sent order refuses a change of terms', async () => {
  await assert.rejects(
    callWith(lpo.updateLpo, {
      owned: anLpo({ status: 'sent' }),
      params: { lpoId: 'lpo-1' },
      body: { pricePerKg: 470 },
    }),
    /already been sent/i,
  );
});

/* ── the server decides what an advance is ─────────────────────────── */

test('a payment before any collection is recorded as an advance', async () => {
  const h = await callWith(lpo.createPayment, {
    owned: anLpo({ status: 'accepted' }),
    body: { lpoId: 'lpo-1', amount: 100000, kind: 'balance' },
  });
  const write = h.writes.find((w) => w.table === 'processor_payments');
  assert.equal(write.payload.kind, 'advance', 'the client said balance; the crop says advance');
});

test('a payment after a collection is recorded as a balance', async () => {
  const h = await callWith(lpo.createPayment, {
    owned: anLpo({ status: 'collected', collected_kg: 950, collected_value: 427500, collected_at: 'x' }),
    body: { lpoId: 'lpo-1', amount: 327500, kind: 'advance' },
  });
  const write = h.writes.find((w) => w.table === 'processor_payments');
  assert.equal(write.payload.kind, 'balance', 'the client said advance; the crop says balance');
});

test('the payment is tied to the order and to the paying partner', async () => {
  const h = await callWith(lpo.createPayment, {
    owned: anLpo({ status: 'accepted' }),
    body: { lpoId: 'lpo-1', amount: 1000 },
  });
  const write = h.writes.find((w) => w.table === 'processor_payments');
  assert.equal(write.payload.lpo_id, 'lpo-1');
  assert.equal(write.payload.partner_id, 'p-1');
  assert.equal(write.payload.created_by, 'u-1');
});

/* ── creation ──────────────────────────────────────────────────────── */

test('an order cannot be written to a farmer who has not been disclosed', async () => {
  // The default path: no `subject` override, so the real disclosure check
  // runs against a database that has disclosed nothing.
  await assert.rejects(
    callWith(lpo.createLpo, {
      body: { farmerId: 'f-1', crop: 'maize', quantityKg: 1000, pricePerKg: 450 },
      inserted: anLpo(),
    }),
    /has not been disclosed/i,
  );
});

test('a new order starts as a draft with no totals written by hand', async () => {
  const h = await callWith(lpo.createLpo, {
    body: { farmerId: 'f-1', crop: 'maize', quantityKg: 1000, pricePerKg: 450 },
    subject: { farmer_id: 'f-1', cooperative_id: null },
    inserted: anLpo(),
    rows: { farmers: [{ id: 'f-1', full_name: 'Ada', public_id: 'HB-FR-0001' }] },
  });
  const write = h.writes.find((w) => w.table === 'processor_lpos');
  assert.equal(write.payload.quantity_kg, 1000);
  assert.equal(write.payload.price_per_kg, 450);
  assert.equal(write.payload.total_amount, undefined, 'the total is the database’s job');
  assert.equal(write.payload.lpo_no, undefined, 'the number is the database’s job');
  assert.equal(write.payload.status, undefined, 'the default status is the database’s job');
});
