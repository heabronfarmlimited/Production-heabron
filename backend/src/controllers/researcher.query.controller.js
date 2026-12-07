'use strict';

/**
 * Building a query, paying for it, running it, taking the results away.
 *
 * THE ORDER IS LOAD-BEARING
 *
 *   preview   authorise → count → price. Charges nothing, writes nothing
 *             but the price onto the query, so the figure the researcher
 *             agreed to cannot move underneath them.
 *   pay       create the invoice, hand Paystack the amount, send them off.
 *   verify    ask Paystack what happened. Only this marks an invoice paid.
 *   run       re-authorise, re-count, bill the ledger, execute.
 *   export    re-authorise again, then write the audit row.
 *
 * Permissions are re-read from the database at every one of those steps.
 * A grant can be narrowed or revoked between a researcher previewing a
 * query on Monday and running it on Friday, and the brief is explicit
 * that pending, rejected, suspended or expired users must not retrieve
 * protected data — which is only true if the check happens at the moment
 * of retrieval and not once at the start.
 *
 * WHY BILLING HAPPENS AT EXECUTION AND NOT AT PAYMENT
 *
 * The ledger records which farmer records have been paid for. Writing it
 * when the money arrives would bill records that a later-narrowed grant
 * then refuses to deliver. Writing it as the rows go out means a
 * researcher is only ever billed for what they actually received, and the
 * `ON CONFLICT DO NOTHING` on the ledger's primary key means a retry
 * after a failure adds nothing.
 */

const { supabaseAdmin } = require('../config/supabase');
const { ok, created, paginated, badRequest, notFound, conflict, forbidden } = require('../utils/response');
const { parsePagination } = require('../utils/pagination');
const { logActivity } = require('../utils/activity');
const logger = require('../utils/logger');
const config = require('../config');
const paystack = require('../services/payments/paystack');
const { datasetByCode, billsPerFarmer } = require('../services/research/catalogue');
const { buildWorkbook } = require('../services/export/xlsx');
const notify = require('../services/research/notify');

/*
 * The formats a researcher may ask for.
 *
 * Pinned to what `research_exports.format` accepts (migration 029). A
 * format accepted here but refused by that CHECK would 500 AFTER the
 * permission re-check passed and BEFORE the export was logged — an
 * unlogged download, which is the one outcome the audit requirement
 * exists to prevent.
 */
const EXPORT_FORMATS = ['csv', 'xlsx', 'pdf', 'json'];
const {
  QueryRefused,
  authorise,
  priceQuery,
  execute,
  provenance,
  chunk,
} = require('../services/research/engine');

/** Turns an engine refusal into the right HTTP answer. */
function refuse(res, err) {
  if (err instanceof QueryRefused) {
    if (err.status === 400) return badRequest(res, err.message);
    if (err.status === 404) return notFound(res, err.message);
    return forbidden(res, err.message);
  }
  throw err;
}

/** Load a dataset row and the researcher's authorised, normalised spec. */
async function prepare(sb, { researcher, datasetId, spec }) {
  const d = await sb.from('research_datasets').select('*').eq('id', datasetId).maybeSingle();
  if (d.error) throw d.error;
  if (!d.data) throw new QueryRefused('Dataset not found.', 404);

  const { ds, normalised, grant } = await authorise(sb, {
    researcher,
    datasetRow: d.data,
    spec,
  });
  return { datasetRow: d.data, ds, spec: normalised, grant };
}

/* ───────────────────────────────────────────────── preview */

/**
 * Count and price a query without charging for it.
 *
 * Saves a `previewed` query so the researcher can come back to it and so
 * payment has something to attach to. Re-previewing the same query
 * overwrites the price rather than creating a second row.
 */
async function previewQuery(req, res) {
  const sb = supabaseAdmin();
  const b = req.body;

  let prepared;
  try {
    prepared = await prepare(sb, {
      researcher: req.researcher,
      datasetId: b.datasetId,
      spec: b,
    });
  } catch (err) {
    return refuse(res, err);
  }
  const { datasetRow, ds, spec } = prepared;

  const price = await priceQuery(sb, {
    researcher: req.researcher,
    datasetRow,
    ds,
    spec,
  });

  const row = {
    researcher_id: req.researcher.id,
    project_id: b.projectId || null,
    dataset_id: datasetRow.id,
    spec,
    matched_records: price.matched,
    billable_records: price.billable,
    rate_ngn: price.rate,
    amount_ngn: price.amount,
    priced_at: new Date().toISOString(),
    status: 'previewed',
    updated_at: new Date().toISOString(),
  };

  let saved;
  if (b.queryId) {
    const upd = await sb
      .from('research_queries')
      .update(row)
      .eq('id', b.queryId)
      .eq('researcher_id', req.researcher.id)
      .in('status', ['draft', 'previewed', 'awaiting_payment'])
      .select('*')
      .maybeSingle();
    if (upd.error) throw upd.error;
    if (!upd.data) return conflict(res, 'That query can no longer be changed.');
    saved = upd.data;
  } else {
    const ins = await sb.from('research_queries').insert(row).select('*').single();
    if (ins.error) throw ins.error;
    saved = ins.data;
  }

  await logActivity({
    actor: req.user,
    action: 'research_query_previewed',
    entityType: 'research_query',
    entityId: saved.id,
    metadata: { matched: price.matched, billable: price.billable, amount: price.amount },
    req,
  });

  return ok(res, {
    query: saved,
    pricing: {
      matchedRecords: price.matched,
      billableRecords: price.billable,
      alreadyPaidFor: price.matched - price.billable,
      ratePerRecordNgn: price.rate,
      amountNgn: price.amount,
      billsPerFarmerRecord: billsPerFarmer(datasetRow.code),
      // Said plainly, because "0" next to a large match count looks like a
      // mistake rather than the double-charge guard doing its job.
      note:
        price.matched > 0 && price.billable === 0
          ? 'You have already paid for every record this query returns. Running it again costs nothing.'
          : null,
    },
    provenance: provenance(datasetRow, ds, spec),
  });
}

/* ───────────────────────────────────────────────── payment */

/**
 * Raise an invoice and start a Paystack transaction.
 *
 * The amount is taken from the query row, not from the request body. A
 * client that could name its own price would be the whole vulnerability.
 */
async function payQuery(req, res) {
  const sb = supabaseAdmin();

  const q = await sb
    .from('research_queries')
    .select('*')
    .eq('id', req.params.queryId)
    .eq('researcher_id', req.researcher.id)
    .maybeSingle();
  if (q.error) throw q.error;
  if (!q.data) return notFound(res, 'Query not found.');

  const query = q.data;
  if (query.status === 'completed') return conflict(res, 'That query has already run.');
  if (query.priced_at === null) return conflict(res, 'Preview the query before paying for it.');

  // Nothing to pay for: every record is already on the ledger. Move it
  // straight to paid rather than sending the researcher to a ₦0 checkout.
  if (Number(query.amount_ngn) === 0) {
    const upd = await sb
      .from('research_queries')
      .update({ status: 'paid', updated_at: new Date().toISOString() })
      .eq('id', query.id)
      .select('*')
      .single();
    if (upd.error) throw upd.error;
    return ok(res, { query: upd.data, invoice: null, payment: null, alreadyCovered: true });
  }

  if (!paystack.configured()) {
    logger.error('paystack is not configured; refusing to take payment');
    return conflict(
      res,
      'Payments are not available on this environment. Contact Heabron to settle by invoice.',
    );
  }

  const inv = await sb
    .from('research_invoices')
    .insert({
      researcher_id: req.researcher.id,
      query_id: query.id,
      record_count: query.billable_records,
      rate_ngn: query.rate_ngn,
      amount_ngn: query.amount_ngn,
      status: 'awaiting_payment',
      provider: 'paystack',
    })
    .select('*')
    .single();
  if (inv.error) throw inv.error;

  let init;
  try {
    init = await paystack.initialize({
      email: req.user.email,
      amountNaira: Number(inv.data.amount_ngn),
      // Our own invoice number, so a callback always resolves to exactly
      // one invoice without trusting anything in the query string.
      reference: inv.data.invoice_no,
      callbackUrl: `${config.publicAppUrl}/researcher/payments/${inv.data.id}`,
      metadata: {
        invoiceId: inv.data.id,
        queryId: query.id,
        researcherId: req.researcher.id,
      },
    });
  } catch (err) {
    await sb.from('research_invoices').update({ status: 'failed' }).eq('id', inv.data.id);
    logger.error({ err: err.message, invoice: inv.data.invoice_no }, 'paystack initialize failed');
    return conflict(res, 'Could not start the payment. Please try again.');
  }

  await sb
    .from('research_invoices')
    .update({ provider_ref: init.reference })
    .eq('id', inv.data.id);
  await sb
    .from('research_queries')
    .update({ status: 'awaiting_payment', updated_at: new Date().toISOString() })
    .eq('id', query.id);

  await logActivity({
    actor: req.user,
    action: 'research_payment_started',
    entityType: 'research_invoice',
    entityId: inv.data.id,
    metadata: { invoiceNo: inv.data.invoice_no, amount: inv.data.amount_ngn },
    req,
  });

  return created(res, {
    invoice: { ...inv.data, provider_ref: init.reference },
    payment: { authorizationUrl: init.authorizationUrl, reference: init.reference },
  });
}

/**
 * Settle an invoice against what Paystack actually says.
 *
 * Called when the researcher returns from the checkout, and again by the
 * webhook. Both land here so there is one place that decides an invoice is
 * paid. Safe to call repeatedly: an invoice already paid is returned as-is.
 */
async function settleInvoice(sb, invoice, actor) {
  if (invoice.status === 'paid' || invoice.status === 'institutional') {
    return { invoice, changed: false };
  }
  if (!invoice.provider_ref) return { invoice, changed: false, reason: 'No payment was started.' };

  const result = await paystack.verify(invoice.provider_ref);
  if (!result.paid) {
    return { invoice, changed: false, reason: result.reason || 'Payment not completed.' };
  }

  // The amount is checked, not assumed. A transaction initialised for one
  // amount and completed for another is not payment of this invoice.
  const expected = Number(invoice.amount_ngn);
  if (Math.abs(Number(result.amountNaira) - expected) > 0.01) {
    logger.error(
      { invoice: invoice.invoice_no, expected, received: result.amountNaira },
      'paystack amount does not match the invoice',
    );
    return {
      invoice,
      changed: false,
      reason: 'The amount paid does not match this invoice. Heabron has been notified.',
    };
  }

  const upd = await sb
    .from('research_invoices')
    .update({
      status: 'paid',
      verified_at: new Date().toISOString(),
      verified_amount_ngn: result.amountNaira,
      updated_at: new Date().toISOString(),
    })
    .eq('id', invoice.id)
    // Only from awaiting_payment: two callbacks racing cannot both win,
    // and neither can re-settle an invoice an administrator has voided.
    .eq('status', 'awaiting_payment')
    .select('*')
    .maybeSingle();
  if (upd.error) throw upd.error;
  if (!upd.data) {
    const fresh = await sb.from('research_invoices').select('*').eq('id', invoice.id).single();
    return { invoice: fresh.data, changed: false };
  }

  let queryNo = null;
  if (invoice.query_id) {
    const q = await sb
      .from('research_queries')
      .update({ status: 'paid', updated_at: new Date().toISOString() })
      .eq('id', invoice.query_id)
      .eq('status', 'awaiting_payment')
      .select('query_no')
      .maybeSingle();
    queryNo = q.data?.query_no || null;
  }

  await logActivity({
    actor: actor || { userId: null, role: 'system' },
    action: 'research_payment_verified',
    entityType: 'research_invoice',
    entityId: invoice.id,
    metadata: { invoiceNo: invoice.invoice_no, amount: result.amountNaira, channel: result.channel },
  });

  // Inside the `changed` branch, so a webhook and a browser callback that
  // arrive together produce one receipt rather than two. The guarded
  // update above is what makes that true: only one of them gets a row
  // back, and only that one reaches this line.
  await notify.paymentReceived(invoice.researcher_id, {
    invoiceNo: upd.data.invoice_no,
    amountNgn: result.amountNaira,
    records: upd.data.billable_records,
    queryNo: queryNo || null,
    reference: result.reference || upd.data.provider_reference || null,
  });

  return { invoice: upd.data, changed: true };
}

async function verifyPayment(req, res) {
  const sb = supabaseAdmin();
  const inv = await sb
    .from('research_invoices')
    .select('*')
    .eq('id', req.params.invoiceId)
    .eq('researcher_id', req.researcher.id)
    .maybeSingle();
  if (inv.error) throw inv.error;
  if (!inv.data) return notFound(res, 'Invoice not found.');

  const out = await settleInvoice(sb, inv.data, req.user);
  return ok(res, { invoice: out.invoice, paid: out.invoice.status === 'paid', reason: out.reason || null });
}

/**
 * Paystack's own callback.
 *
 * Unauthenticated by nature, so the signature is the only thing that makes
 * it trustworthy — and the invoice is then settled by asking Paystack
 * directly rather than believing the body. Always answers 200: a non-2xx
 * makes Paystack retry, and there is nothing to retry when the problem is
 * that the signature was wrong.
 */
async function paystackWebhook(req, res) {
  const signature = req.headers['x-paystack-signature'];
  if (!paystack.verifySignature(req.rawBody, signature)) {
    logger.warn('paystack webhook rejected: bad signature');
    return res.status(401).json({ status: 'rejected' });
  }

  const event = req.body?.event;
  const reference = req.body?.data?.reference;
  if (event !== 'charge.success' || !reference) return res.status(200).json({ status: 'ignored' });

  const sb = supabaseAdmin();
  const inv = await sb
    .from('research_invoices')
    .select('*')
    .eq('provider_ref', reference)
    .maybeSingle();
  if (inv.error) throw inv.error;
  if (!inv.data) {
    logger.warn({ reference }, 'paystack webhook for an unknown reference');
    return res.status(200).json({ status: 'unknown reference' });
  }

  try {
    await settleInvoice(sb, inv.data, null);
  } catch (err) {
    logger.error({ err: err.message, reference }, 'paystack webhook settlement failed');
  }
  return res.status(200).json({ status: 'ok' });
}

/* ─────────────────────────────────────────────── execution */

/**
 * Run a paid query and return the permitted results.
 *
 * Re-authorises before anything is read, then bills the ledger with the
 * farmer records actually delivered. `ON CONFLICT DO NOTHING` means a
 * second run of the same query bills nothing, which is what makes a retry
 * after a failure safe.
 */
async function runQuery(req, res) {
  const sb = supabaseAdmin();

  const q = await sb
    .from('research_queries')
    .select('*')
    .eq('id', req.params.queryId)
    .eq('researcher_id', req.researcher.id)
    .maybeSingle();
  if (q.error) throw q.error;
  if (!q.data) return notFound(res, 'Query not found.');
  const query = q.data;

  if (!['paid', 'completed', 'failed'].includes(query.status)) {
    return conflict(res, 'This query has not been paid for yet.');
  }

  let prepared;
  try {
    prepared = await prepare(sb, {
      researcher: req.researcher,
      datasetId: query.dataset_id,
      spec: query.spec,
    });
  } catch (err) {
    // Access was withdrawn between paying and running. Recorded on the
    // query so it is visible rather than looking like a server fault.
    await sb
      .from('research_queries')
      .update({
        status: 'failed',
        executed_at: new Date().toISOString(),
        failure_reason: err.message,
        updated_at: new Date().toISOString(),
      })
      .eq('id', query.id);
    await notify.queryFailed(req.researcher.id, {
      queryNo: query.query_no,
      reason: err.message,
    });
    return refuse(res, err);
  }
  const { datasetRow, ds, spec } = prepared;

  await sb.from('research_queries').update({ status: 'executing' }).eq('id', query.id);

  let result;
  try {
    result = await execute(sb, { datasetRow, ds, spec });
  } catch (err) {
    await sb
      .from('research_queries')
      .update({
        status: 'failed',
        executed_at: new Date().toISOString(),
        failure_reason: 'The query could not be completed.',
        updated_at: new Date().toISOString(),
      })
      .eq('id', query.id);
    logger.error({ err: err.message, query: query.query_no }, 'research query failed');
    // The researcher is told it stopped, but NOT why: the underlying error
    // is a database message, and a database message is not something to
    // mail outside the building.
    await notify.queryFailed(req.researcher.id, {
      queryNo: query.query_no,
      reason: 'The query stopped before any results were produced. Heabron has been notified.',
    });
    throw err;
  }

  // Bill what was delivered.
  if (billsPerFarmer(datasetRow.code)) {
    const price = await priceQuery(sb, { researcher: req.researcher, datasetRow, ds, spec });
    if (price.farmerIds.length) {
      const invoice = await sb
        .from('research_invoices')
        .select('id')
        .eq('query_id', query.id)
        .eq('status', 'paid')
        .maybeSingle();
      for (const group of chunk(price.farmerIds, 500)) {
        const rows = group.map((farmerId) => ({
          researcher_id: req.researcher.id,
          dataset_id: datasetRow.id,
          farmer_id: farmerId,
          invoice_id: invoice.data?.id || null,
        }));
        const ins = await sb
          .from('research_billed_records')
          .upsert(rows, { onConflict: 'researcher_id,dataset_id,farmer_id', ignoreDuplicates: true });
        if (ins.error) throw ins.error;
      }
    }
  }

  const done = await sb
    .from('research_queries')
    .update({
      status: 'completed',
      executed_at: new Date().toISOString(),
      failure_reason: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', query.id)
    .select('*')
    .single();
  if (done.error) throw done.error;

  await notify.queryCompleted(req.researcher.id, {
    queryNo: query.query_no,
    rowCount: result.rows.length,
    datasetName: datasetRow.name,
  });

  await logActivity({
    actor: req.user,
    action: 'research_query_executed',
    entityType: 'research_query',
    entityId: query.id,
    metadata: {
      queryNo: query.query_no,
      dataset: datasetRow.code,
      rows: result.rows.length,
      suppressed: result.suppressed,
    },
    req,
  });

  return ok(res, {
    query: done.data,
    result,
    provenance: provenance(datasetRow, ds, spec),
  });
}

/** Re-read a completed query's results. Re-authorises; bills nothing. */
async function queryResults(req, res) {
  const sb = supabaseAdmin();
  const q = await sb
    .from('research_queries')
    .select('*')
    .eq('id', req.params.queryId)
    .eq('researcher_id', req.researcher.id)
    .maybeSingle();
  if (q.error) throw q.error;
  if (!q.data) return notFound(res, 'Query not found.');
  if (q.data.status !== 'completed') return conflict(res, 'That query has not been run.');

  let prepared;
  try {
    prepared = await prepare(sb, {
      researcher: req.researcher,
      datasetId: q.data.dataset_id,
      spec: q.data.spec,
    });
  } catch (err) {
    return refuse(res, err);
  }
  const { datasetRow, ds, spec } = prepared;
  const result = await execute(sb, { datasetRow, ds, spec });

  return ok(res, { query: q.data, result, provenance: provenance(datasetRow, ds, spec) });
}

/* ──────────────────────────────────────────────── history */

async function listQueries(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  let q = sb
    .from('research_queries')
    .select('*, research_datasets(name, code), research_projects(title)', { count: 'exact' })
    .eq('researcher_id', req.researcher.id);
  if (req.query.status) q = q.eq('status', req.query.status);
  if (req.query.projectId) q = q.eq('project_id', req.query.projectId);

  const { data, count, error } = await q.order('created_at', { ascending: false }).range(from, to);
  if (error) throw error;
  return paginated(res, data || [], { page, pageSize, total: count || 0 });
}

async function listInvoices(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  const { data, count, error } = await sb
    .from('research_invoices')
    .select('*, research_queries(query_no, dataset_id)', { count: 'exact' })
    .eq('researcher_id', req.researcher.id)
    .order('created_at', { ascending: false })
    .range(from, to);
  if (error) throw error;
  return paginated(res, data || [], { page, pageSize, total: count || 0 });
}

/* ──────────────────────────────────────────────── exports */

/**
 * Download a completed query's results.
 *
 * Re-authorises before building the file, because a grant revoked after
 * the query ran must stop the download too — the brief names export
 * specifically. Every download is recorded.
 */
async function exportQuery(req, res) {
  const sb = supabaseAdmin();
  const format = (req.query.format || 'csv').toLowerCase();
  if (!EXPORT_FORMATS.includes(format)) {
    return badRequest(res, `Export format must be one of: ${EXPORT_FORMATS.join(', ')}.`);
  }

  const q = await sb
    .from('research_queries')
    .select('*')
    .eq('id', req.params.queryId)
    .eq('researcher_id', req.researcher.id)
    .maybeSingle();
  if (q.error) throw q.error;
  if (!q.data) return notFound(res, 'Query not found.');
  if (q.data.status !== 'completed') return conflict(res, 'That query has not been run.');

  let prepared;
  try {
    prepared = await prepare(sb, {
      researcher: req.researcher,
      datasetId: q.data.dataset_id,
      spec: q.data.spec,
    });
  } catch (err) {
    return refuse(res, err);
  }
  const { datasetRow, ds, spec } = prepared;
  const result = await execute(sb, { datasetRow, ds, spec });

  await sb.from('research_exports').insert({
    researcher_id: req.researcher.id,
    query_id: q.data.id,
    format,
    row_count: result.rows.length,
  });
  await logActivity({
    actor: req.user,
    action: 'research_export',
    entityType: 'research_query',
    entityId: q.data.id,
    metadata: { format, rows: result.rows.length, queryNo: q.data.query_no },
    req,
  });

  const prov = provenance(datasetRow, ds, spec);

  // `json` and `pdf` return data rather than a file.
  //
  // `pdf` is the brief's "PDF summary export". The document is rendered in
  // the browser, which is how this codebase already produces the credit
  // report PDF, and for the same reason: a PDF engine on a serverless
  // function is megabytes of dependency to lay out one page. What matters
  // for the brief is that the permission re-check and the export log
  // happen HERE, on the server, before the browser is handed anything —
  // and they have, above.
  if (format === 'json') {
    // Sent as a FILE, not as the usual envelope. A researcher picking
    // "JSON" wants something to open in R or Python, and a browser handed
    // `application/json` inline renders it in a tab instead of saving it.
    const body = JSON.stringify(
      { query: q.data.query_no, provenance: prov, result },
      null,
      2,
    );
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${q.data.query_no}.json"`);
    return res.send(body);
  }
  if (format === 'pdf') {
    return ok(res, {
      summary: {
        queryNo: q.data.query_no,
        dataset: datasetRow.name,
        aggregation: spec.aggregation,
        rowCount: result.rows.length,
        runAt: q.data.executed_at || q.data.updated_at || null,
      },
      result,
      provenance: prov,
    });
  }

  if (format === 'xlsx') {
    const book = buildWorkbook({
      sheetName: q.data.query_no || 'Results',
      rows: result.rows,
    });
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${q.data.query_no}.xlsx"`);
    // Buffers must be sent with an explicit length; without it Express
    // chunks the response and some clients save a truncated workbook.
    res.setHeader('Content-Length', book.length);
    return res.send(book);
  }

  const csv = toCsv(result.rows);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${q.data.query_no}.csv"`);
  return res.send(csv);
}

/**
 * The researcher's own export history — the brief's "Exports & Downloads".
 *
 * Reads the same rows the admin audit reads, scoped to the signed-in
 * researcher, so what they see and what oversight sees cannot drift apart.
 */
async function listExports(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  const { data, count, error } = await sb
    .from('research_exports')
    .select('*, research_queries(query_no, dataset_id, research_datasets(name))', { count: 'exact' })
    .eq('researcher_id', req.researcher.id)
    .order('created_at', { ascending: false })
    .range(from, to);
  if (error) throw error;
  return paginated(res, data || [], { page, pageSize, total: count || 0 });
}

/** Minimal RFC 4180 writer — no dependency for four lines of logic. */
function toCsv(rows) {
  if (!rows.length) return '';
  const headers = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v) => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers.join(','), ...rows.map((r) => headers.map((h) => cell(r[h])).join(','))].join('\n');
}

module.exports = {
  previewQuery,
  payQuery,
  verifyPayment,
  paystackWebhook,
  runQuery,
  queryResults,
  listQueries,
  listInvoices,
  exportQuery,
  listExports,
  settleInvoice,
  toCsv,
  datasetByCode,
};
