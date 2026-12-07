'use strict';

/**
 * Heabron's oversight of the researcher portal.
 *
 * Four jobs, and the brief keeps the first two deliberately apart:
 *
 *   Applications   may this person use the portal at all
 *   Grants         what data may this researcher touch
 *   Datasets       what the catalogue says and who may see it
 *   Monitoring     queries run, money taken, files downloaded
 *
 * Approving an application grants no data. A newly approved researcher can
 * read the catalogue and nothing else until somebody writes a grant. That
 * separation is the whole reason a researcher being approved is a low-risk
 * decision an operations administrator can make, while releasing a dataset
 * is a considered one.
 */

const { supabaseAdmin } = require('../config/supabase');
const { ok, created, paginated, badRequest, notFound, conflict } = require('../utils/response');
const { parsePagination } = require('../utils/pagination');
const { logActivity, changedFields } = require('../utils/activity');
const { DATASETS, selectableFields, datasetByCode } = require('../services/research/catalogue');
const { settleInvoice } = require('./researcher.query.controller');
const notify = require('../services/research/notify');

/* ──────────────────────────────────────────────── pricing */

/**
 * The two dials the researcher portal reads from `platform_settings`.
 *
 * Kept apart from the loan-limit settings rather than added to them: that
 * map is "the figures the loan limit reads", and a test holds it to
 * exactly those keys so a stray addition cannot quietly change how much a
 * farmer may borrow. These belong on the research screen anyway.
 *
 * Bounds, not just types. ₦500 is a proposal pending commercial approval
 * and an administrator may well revise it — but a rate typed with two
 * extra zeroes would reprice every outstanding preview, and a minimum
 * group size of 1 would turn every aggregate back into a farmer's own
 * record with a label on it. Hence the floor of 3.
 */
const RESEARCH_SETTINGS = Object.freeze({
  'research.price_per_record_ngn': {
    label: 'Price per farmer record',
    min: 0,
    max: 1_000_000,
    help: 'Naira charged for each unique farmer record delivered. A researcher is charged once per record per dataset.',
  },
  'research.min_group_size': {
    label: 'Minimum group size',
    min: 3,
    max: 100,
    help: 'Aggregated cells covering fewer farmers than this are withheld from results.',
  },
});

async function getResearchSettings(req, res) {
  const sb = supabaseAdmin();
  const { data, error } = await sb
    .from('platform_settings')
    .select('key, value, description, updated_at, updated_by')
    .in('key', Object.keys(RESEARCH_SETTINGS));
  if (error) throw error;

  const byKey = new Map((data || []).map((r) => [r.key, r]));
  return ok(
    res,
    Object.entries(RESEARCH_SETTINGS).map(([key, meta]) => ({
      key,
      ...meta,
      value: byKey.get(key) ? Number(byKey.get(key).value) : null,
      updatedAt: byKey.get(key)?.updated_at || null,
    })),
  );
}

async function updateResearchSettings(req, res) {
  const sb = supabaseAdmin();
  const updates = [];

  for (const [key, raw] of Object.entries(req.body)) {
    const meta = RESEARCH_SETTINGS[key];
    if (!meta) return badRequest(res, `"${key}" is not a research setting.`);
    const value = Number(raw);
    if (!Number.isInteger(value) || value < meta.min || value > meta.max) {
      return badRequest(res, `${meta.label} must be a whole number between ${meta.min} and ${meta.max}.`);
    }
    updates.push({ key, value });
  }
  if (!updates.length) return badRequest(res, 'Nothing to change.');

  for (const u of updates) {
    const { error } = await sb
      .from('platform_settings')
      .update({ value: u.value, updated_by: req.user.userId, updated_at: new Date().toISOString() })
      .eq('key', u.key);
    if (error) throw error;

    await logActivity({
      actor: req.user,
      action: 'research_setting_changed',
      entityType: 'platform_setting',
      metadata: { key: u.key, value: u.value },
      req,
    });
  }

  return getResearchSettings(req, res);
}

/* ──────────────────────────────────────────── applications */

async function listApplications(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  let q = sb.from('researcher_profiles').select('*', { count: 'exact' });
  if (req.query.status) q = q.eq('status', req.query.status);
  if (req.query.search) q = q.ilike('institution', `%${String(req.query.search).trim()}%`);

  const { data, count, error } = await q
    .order('submitted_at', { ascending: false, nullsFirst: false })
    .range(from, to);
  if (error) throw error;

  // The applicant's name and email live on their profile, not here.
  const ids = [...new Set((data || []).map((r) => r.user_id))];
  const names = new Map();
  if (ids.length) {
    const p = await sb.from('profiles').select('user_id, full_name, email, phone').in('user_id', ids);
    if (p.error) throw p.error;
    for (const row of p.data || []) names.set(row.user_id, row);
  }

  return paginated(
    res,
    (data || []).map((r) => ({ ...r, applicant: names.get(r.user_id) || null })),
    { page, pageSize, total: count || 0 },
  );
}

async function getApplication(req, res) {
  const sb = supabaseAdmin();
  const { data, error } = await sb
    .from('researcher_profiles')
    .select('*')
    .eq('id', req.params.researcherId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return notFound(res, 'Application not found.');

  const [profile, grants, projects, queries] = await Promise.all([
    sb.from('profiles').select('full_name, email, phone, status').eq('user_id', data.user_id).maybeSingle(),
    sb.from('researcher_access_grants').select('*, research_datasets(name, code)').eq('researcher_id', data.id),
    sb.from('research_projects').select('id, title, status, created_at').eq('researcher_id', data.id),
    sb.from('research_queries').select('id, query_no, status, amount_ngn, created_at').eq('researcher_id', data.id).order('created_at', { ascending: false }).limit(10),
  ]);

  return ok(res, {
    ...data,
    applicant: profile.data || null,
    grants: grants.data || [],
    projects: projects.data || [],
    recentQueries: queries.data || [],
  });
}

/**
 * Approve, reject, or send it back for more information.
 *
 * The reviewer, the moment and the reason are written together — the
 * database refuses a decision without them. The reason is shown to the
 * researcher, because "rejected" with nothing attached is not a decision
 * anybody can act on.
 */
async function decideApplication(req, res) {
  const sb = supabaseAdmin();
  const { decision, reason } = req.body;

  const before = await sb
    .from('researcher_profiles')
    .select('*')
    .eq('id', req.params.researcherId)
    .maybeSingle();
  if (before.error) throw before.error;
  if (!before.data) return notFound(res, 'Application not found.');

  if (['approved', 'rejected'].includes(before.data.status) && decision !== 'suspended') {
    return conflict(res, `This application was already ${before.data.status}.`);
  }

  const now = new Date().toISOString();
  const patch = {
    status: decision,
    reviewed_by: req.user.userId,
    reviewed_at: now,
    decision_reason: reason || null,
    updated_at: now,
  };

  const upd = await sb
    .from('researcher_profiles')
    .update(patch)
    .eq('id', before.data.id)
    .select('*')
    .single();
  if (upd.error) throw upd.error;

  /*
   * The decision reaches the sign-in account too.
   *
   * `researcher_profiles.status` says whether the application passed;
   * `profiles.status` is what the login path reads. Leaving the second
   * one at 'pending' after an approval would approve a researcher who
   * then could not get in, and leaving it 'active' after a rejection
   * would reject one who still could.
   */
  const accountStatus = { approved: 'active', rejected: 'rejected', suspended: 'suspended' }[decision];
  if (accountStatus) {
    const p = await sb
      .from('profiles')
      .update({ status: accountStatus, updated_at: now })
      .eq('user_id', before.data.user_id);
    if (p.error) throw p.error;
  }

  // Suspending the account suspends the data with it. Leaving live grants
  // behind a suspended account would mean the only thing stopping a query
  // was the sign-in check.
  if (decision === 'suspended') {
    await sb
      .from('researcher_access_grants')
      .update({ status: 'suspended' })
      .eq('researcher_id', before.data.id)
      .eq('status', 'active');
  }

  // After the decision is recorded, never before: a researcher told they
  // are approved by an email that raced the write would open a portal that
  // still refuses them.
  await notify.applicationDecided(upd.data.id, { status: decision, reason });

  const diff = changedFields(before.data, upd.data);
  await logActivity({
    actor: req.user,
    action: `researcher_${decision}`,
    entityType: 'researcher_profile',
    entityId: upd.data.id,
    before: diff.before,
    after: diff.after,
    reason: reason || null,
    req,
  });

  return ok(res, upd.data);
}

/* ────────────────────────────────────────── access requests */

async function listAccessRequests(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  let q = sb
    .from('data_access_requests')
    .select('*, data_access_request_items(dataset_id, fields), researcher_profiles(public_id, institution, user_id)', {
      count: 'exact',
    });
  if (req.query.status) q = q.eq('status', req.query.status);

  const { data, count, error } = await q.order('created_at', { ascending: false }).range(from, to);
  if (error) throw error;
  return paginated(res, data || [], { page, pageSize, total: count || 0 });
}

/**
 * Decide an access request, and write the grants it produces.
 *
 * The decision and the grants are the same action from the
 * administrator's point of view, so they are one endpoint. What they
 * allow may be narrower than what was asked for — different fields, fewer
 * states, a shorter period, a coarser granularity, an expiry — and that
 * narrowing is written into the grant rather than back into the request,
 * because the request is the record of what was wanted.
 */
async function decideAccessRequest(req, res) {
  const sb = supabaseAdmin();
  const { decision, reason, grants } = req.body;

  const before = await sb
    .from('data_access_requests')
    .select('*')
    .eq('id', req.params.requestId)
    .maybeSingle();
  if (before.error) throw before.error;
  if (!before.data) return notFound(res, 'Request not found.');
  if (['approved', 'partially_approved', 'rejected', 'withdrawn'].includes(before.data.status)) {
    return conflict(res, `This request was already ${before.data.status.replace('_', ' ')}.`);
  }

  const now = new Date().toISOString();
  // Collected as the grants are written, so the researcher's email names
  // what they actually got rather than what they asked for — the two are
  // different on every partial approval.
  const grantedNames = [];

  if (decision === 'approved' || decision === 'partially_approved') {
    if (!Array.isArray(grants) || grants.length === 0) {
      return badRequest(res, 'An approval has to say which datasets are being granted.');
    }

    for (const g of grants) {
      const d = await sb
        .from('research_datasets')
        .select('id, code, name')
        .eq('id', g.datasetId)
        .maybeSingle();
      if (d.error) throw d.error;
      if (!d.data) return badRequest(res, 'Unknown dataset in the grant.');

      // A grant cannot hand over a field the dataset never releases. The
      // engine filters these too, but an administrator should be told
      // now rather than have the grant quietly mean less than it says.
      const allowed = new Set(selectableFields(d.data.code).map((f) => f.name));
      const bad = (g.allowedFields || []).filter((f) => !allowed.has(f));
      if (bad.length) {
        return badRequest(
          res,
          `${d.data.name} never releases these fields: ${bad.join(', ')}.`,
        );
      }

      const row = {
        researcher_id: before.data.researcher_id,
        dataset_id: g.datasetId,
        request_id: before.data.id,
        allowed_fields: g.allowedFields || [],
        states: g.states || [],
        crops: g.crops || [],
        period_start: g.periodStart || null,
        period_end: g.periodEnd || null,
        max_granularity: g.maxGranularity || 'state',
        purpose: before.data.purpose,
        status: 'active',
        expires_at: g.expiresAt || null,
        granted_by: req.user.userId,
        granted_at: now,
        revoked_by: null,
        revoked_at: null,
        revoke_reason: null,
      };
      const up = await sb
        .from('researcher_access_grants')
        .upsert(row, { onConflict: 'researcher_id,dataset_id' })
        .select('id')
        .single();
      if (up.error) throw up.error;
      grantedNames.push(d.data.name);
    }
  }

  const upd = await sb
    .from('data_access_requests')
    .update({
      status: decision,
      decided_by: req.user.userId,
      decided_at: now,
      decision_reason: reason || null,
      updated_at: now,
    })
    .eq('id', before.data.id)
    .select('*')
    .single();
  if (upd.error) throw upd.error;

  await notify.accessDecided(upd.data.researcher_id, {
    requestNo: upd.data.request_no,
    decision,
    datasets: grantedNames,
    reason,
    expiresAt: (grants || []).map((g) => g.expiresAt).find(Boolean) || null,
  });

  await logActivity({
    actor: req.user,
    action: `research_access_${decision}`,
    entityType: 'data_access_request',
    entityId: upd.data.id,
    metadata: { requestNo: upd.data.request_no, grants: (grants || []).length },
    reason: reason || null,
    req,
  });

  return ok(res, upd.data);
}

/* ─────────────────────────────────────────────── grants */

async function listGrants(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  let q = sb
    .from('researcher_access_grants')
    .select('*, research_datasets(name, code), researcher_profiles(public_id, institution)', {
      count: 'exact',
    });
  if (req.query.researcherId) q = q.eq('researcher_id', req.query.researcherId);
  if (req.query.status) q = q.eq('status', req.query.status);

  const { data, count, error } = await q.order('granted_at', { ascending: false }).range(from, to);
  if (error) throw error;
  return paginated(res, data || [], { page, pageSize, total: count || 0 });
}

async function revokeGrant(req, res) {
  const sb = supabaseAdmin();
  const now = new Date().toISOString();
  const { data, error } = await sb
    .from('researcher_access_grants')
    .update({
      status: 'revoked',
      revoked_by: req.user.userId,
      revoked_at: now,
      revoke_reason: req.body.reason,
    })
    .eq('id', req.params.grantId)
    .neq('status', 'revoked')
    // The dataset name comes back with the update so the researcher's
    // email can say WHICH access ended. "Your access has been withdrawn"
    // with no subject is the kind of notice that generates a support
    // ticket rather than answering one.
    .select('*, research_datasets(name)')
    .maybeSingle();
  if (error) throw error;
  if (!data) return conflict(res, 'That grant is already revoked.');

  await notify.accessRevoked(data.researcher_id, {
    datasetName: data.research_datasets?.name || 'a dataset',
    reason: req.body.reason,
  });

  await logActivity({
    actor: req.user,
    action: 'research_grant_revoked',
    entityType: 'researcher_access_grant',
    entityId: data.id,
    reason: req.body.reason,
    req,
  });
  return ok(res, data);
}

/* ───────────────────────────────────────────── datasets */

/**
 * Bring the catalogue table in line with the code.
 *
 * The mapping — which table, which columns — lives in the catalogue
 * service and cannot be edited from a screen. This copies the structure
 * into `research_datasets` and `research_dataset_fields` without touching
 * the description, access class, granularity cap or published flag, which
 * are Heabron's to set. A dataset appearing for the first time arrives
 * unpublished.
 */
async function syncCatalogue(req, res) {
  const sb = supabaseAdmin();
  const results = [];

  for (const [code, ds] of Object.entries(DATASETS)) {
    const existing = await sb.from('research_datasets').select('*').eq('code', code).maybeSingle();
    if (existing.error) throw existing.error;

    if (!existing.data) {
      const ins = await sb
        .from('research_datasets')
        .insert({
          code,
          name: ds.name,
          description: ds.description,
          category: ds.category,
          source_tables: ds.sourceTables,
          max_granularity: ds.defaultGranularity,
          verification_note: ds.verificationNote || null,
          limitations: ds.limitations || null,
          is_published: false,
        })
        .select('id')
        .single();
      if (ins.error) throw ins.error;
      results.push({ code, action: 'added (unpublished)' });
      await syncFields(sb, ins.data.id, ds);
    } else {
      // Only what the code owns. Editing a description here would undo an
      // administrator's wording on every deployment.
      const upd = await sb
        .from('research_datasets')
        .update({ source_tables: ds.sourceTables, updated_at: new Date().toISOString() })
        .eq('id', existing.data.id);
      if (upd.error) throw upd.error;
      results.push({ code, action: 'fields refreshed' });
      await syncFields(sb, existing.data.id, ds);
    }
  }

  await logActivity({
    actor: req.user,
    action: 'research_catalogue_synced',
    entityType: 'research_dataset',
    metadata: { datasets: results.length },
    req,
  });
  return ok(res, { datasets: results });
}

async function syncFields(sb, datasetId, ds) {
  const rows = ds.fields.map((f, i) => ({
    dataset_id: datasetId,
    name: f.name,
    label: f.label,
    data_type: f.type,
    is_restricted: Boolean(f.restricted),
    sort_order: i,
  }));
  const up = await sb
    .from('research_dataset_fields')
    .upsert(rows, { onConflict: 'dataset_id,name' });
  if (up.error) throw up.error;
}

async function listAdminDatasets(req, res) {
  const sb = supabaseAdmin();
  const { data, error } = await sb.from('research_datasets').select('*').order('category').order('name');
  if (error) throw error;
  return ok(
    res,
    (data || []).map((d) => ({
      ...d,
      mapped: Boolean(datasetByCode(d.code)),
      selectableFieldCount: selectableFields(d.code).length,
    })),
  );
}

async function updateDataset(req, res) {
  const sb = supabaseAdmin();
  const b = req.body;
  const patch = { updated_at: new Date().toISOString() };
  for (const [key, column] of Object.entries({
    name: 'name',
    description: 'description',
    category: 'category',
    accessClass: 'access_class',
    maxGranularity: 'max_granularity',
    geographyNote: 'geography_note',
    updateFrequency: 'update_frequency',
    verificationNote: 'verification_note',
    limitations: 'limitations',
    restrictions: 'restrictions',
    requiresExtraApproval: 'requires_extra_approval',
    isPublished: 'is_published',
    periodStart: 'period_start',
    periodEnd: 'period_end',
  })) {
    if (b[key] !== undefined) patch[column] = b[key];
  }
  if (b.isPublished === true) patch.last_refreshed_at = new Date().toISOString();

  const before = await sb.from('research_datasets').select('*').eq('id', req.params.datasetId).maybeSingle();
  if (before.error) throw before.error;
  if (!before.data) return notFound(res, 'Dataset not found.');

  // Publishing something the code cannot read would put an entry in the
  // catalogue that fails the moment anybody queries it.
  if (patch.is_published && !datasetByCode(before.data.code)) {
    return badRequest(
      res,
      `"${before.data.code}" has no source mapping in the catalogue service and cannot be published.`,
    );
  }

  const { data, error } = await sb
    .from('research_datasets')
    .update(patch)
    .eq('id', req.params.datasetId)
    .select('*')
    .single();
  if (error) throw error;

  const diff = changedFields(before.data, data);
  await logActivity({
    actor: req.user,
    action: 'research_dataset_updated',
    entityType: 'research_dataset',
    entityId: data.id,
    before: diff.before,
    after: diff.after,
    req,
  });
  return ok(res, data);
}

/* ──────────────────────────────────────────────── terms */

async function listTerms(req, res) {
  const sb = supabaseAdmin();
  const { data, error } = await sb
    .from('research_terms')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return ok(res, data || []);
}

/**
 * Publish a new version of the research terms.
 *
 * The previous version is stood down rather than edited: acceptances
 * point at a version, and rewriting the text under an acceptance would
 * change what somebody is recorded as having agreed to. Everyone is asked
 * to accept the new one at next sign-in.
 */
async function publishTerms(req, res) {
  const sb = supabaseAdmin();
  const { version, body } = req.body;

  const clash = await sb.from('research_terms').select('id').eq('version', version).maybeSingle();
  if (clash.error) throw clash.error;
  if (clash.data) return conflict(res, `Version "${version}" already exists.`);

  // Stood down first: the unique index allows only one current version and
  // would refuse the insert otherwise.
  const down = await sb.from('research_terms').update({ is_current: false }).eq('is_current', true);
  if (down.error) throw down.error;

  const { data, error } = await sb
    .from('research_terms')
    .insert({ version, body, is_current: true, created_by: req.user.userId })
    .select('*')
    .single();
  if (error) throw error;

  // Every approved researcher is paused until they accept this, so every
  // approved researcher is told.
  await notify.termsPublished({ version });

  await logActivity({
    actor: req.user,
    action: 'research_terms_published',
    entityType: 'research_terms',
    entityId: data.id,
    metadata: { version },
    req,
  });
  return created(res, data);
}

/* ──────────────────────────────────────────── monitoring */

async function listAllQueries(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  let q = sb
    .from('research_queries')
    .select('*, research_datasets(name, code), researcher_profiles(public_id, institution)', {
      count: 'exact',
    });
  if (req.query.status) q = q.eq('status', req.query.status);
  if (req.query.researcherId) q = q.eq('researcher_id', req.query.researcherId);

  const { data, count, error } = await q.order('created_at', { ascending: false }).range(from, to);
  if (error) throw error;
  return paginated(res, data || [], { page, pageSize, total: count || 0 });
}

async function listAllInvoices(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  let q = sb
    .from('research_invoices')
    .select('*, researcher_profiles(public_id, institution), research_queries(query_no)', {
      count: 'exact',
    });
  if (req.query.status) q = q.eq('status', req.query.status);

  const { data, count, error } = await q.order('created_at', { ascending: false }).range(from, to);
  if (error) throw error;
  return paginated(res, data || [], { page, pageSize, total: count || 0 });
}

/**
 * Record that an invoice was settled outside Paystack.
 *
 * Institutional billing, per the brief. A separate status from `paid`, so
 * the books can always tell money Paystack confirmed from money an
 * administrator says arrived — they are different kinds of evidence.
 */
async function settleInstitutional(req, res) {
  const sb = supabaseAdmin();
  const inv = await sb
    .from('research_invoices')
    .select('*')
    .eq('id', req.params.invoiceId)
    .maybeSingle();
  if (inv.error) throw inv.error;
  if (!inv.data) return notFound(res, 'Invoice not found.');
  if (['paid', 'institutional'].includes(inv.data.status)) {
    return conflict(res, 'That invoice is already settled.');
  }

  const { data, error } = await sb
    .from('research_invoices')
    .update({
      status: 'institutional',
      settled_by: req.user.userId,
      settled_note: req.body.note || null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', inv.data.id)
    .select('*')
    .single();
  if (error) throw error;

  if (data.query_id) {
    await sb
      .from('research_queries')
      .update({ status: 'paid', updated_at: new Date().toISOString() })
      .eq('id', data.query_id)
      .in('status', ['previewed', 'awaiting_payment']);
  }

  await logActivity({
    actor: req.user,
    action: 'research_invoice_settled_institutionally',
    entityType: 'research_invoice',
    entityId: data.id,
    metadata: { invoiceNo: data.invoice_no, amount: data.amount_ngn },
    reason: req.body.note || null,
    req,
  });
  return ok(res, data);
}

/** Re-check an invoice against Paystack from the admin side. */
async function recheckInvoice(req, res) {
  const sb = supabaseAdmin();
  const inv = await sb
    .from('research_invoices')
    .select('*')
    .eq('id', req.params.invoiceId)
    .maybeSingle();
  if (inv.error) throw inv.error;
  if (!inv.data) return notFound(res, 'Invoice not found.');

  const out = await settleInvoice(sb, inv.data, req.user);
  return ok(res, { invoice: out.invoice, changed: out.changed, reason: out.reason || null });
}

/* ─────────────────────────────────────────────── summary */

/** The researcher portal in one card for the admin dashboard. */
async function researchSummary(req, res) {
  const sb = supabaseAdmin();
  const [apps, grants, queries, invoices, exportsRes] = await Promise.all([
    sb.from('researcher_profiles').select('status').limit(5000),
    sb.from('researcher_access_grants').select('status').limit(5000),
    sb.from('research_queries').select('status, billable_records').limit(5000),
    sb.from('research_invoices').select('status, amount_ngn').limit(5000),
    sb.from('research_exports').select('id', { count: 'exact', head: true }),
  ]);
  for (const r of [apps, grants, queries, invoices]) if (r.error) throw r.error;

  const tally = (rows, key = 'status') =>
    (rows || []).reduce((acc, r) => ({ ...acc, [r[key]]: (acc[r[key]] || 0) + 1 }), {});

  const paid = (invoices.data || []).filter((i) => i.status === 'paid' || i.status === 'institutional');
  const revenue = paid.reduce((sum, i) => sum + (Number(i.amount_ngn) || 0), 0);
  const recordsSold = (queries.data || [])
    .filter((q) => q.status === 'completed')
    .reduce((sum, q) => sum + (Number(q.billable_records) || 0), 0);

  return ok(res, {
    applications: tally(apps.data),
    pendingApplications:
      (tally(apps.data).submitted || 0) + (tally(apps.data).pending_review || 0),
    grants: tally(grants.data),
    queries: tally(queries.data),
    invoices: tally(invoices.data),
    revenueNgn: Math.round(revenue * 100) / 100,
    recordsSold,
    exports: exportsRes.count || 0,
  });
}

module.exports = {
  RESEARCH_SETTINGS,
  getResearchSettings,
  updateResearchSettings,
  listApplications,
  getApplication,
  decideApplication,
  listAccessRequests,
  decideAccessRequest,
  listGrants,
  revokeGrant,
  syncCatalogue,
  listAdminDatasets,
  updateDataset,
  listTerms,
  publishTerms,
  listAllQueries,
  listAllInvoices,
  settleInstitutional,
  recheckInvoice,
  researchSummary,
};
