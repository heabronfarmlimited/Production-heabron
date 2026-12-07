'use strict';

/**
 * The researcher's own side of the portal.
 *
 * Registration, application status, terms, catalogue, projects, access
 * requests, the query builder, payment and results.
 *
 * WHAT THIS FILE WILL NOT DO
 *
 * It never decides whether a researcher may see data. That lives in
 * `services/research/engine.js` and is re-read from the database on every
 * preview, every execution and every export. A handler here that answered
 * the permission question itself would be a second copy of the rule, and
 * the two would disagree the first time one was changed.
 *
 * It never marks anything paid from a client request. Payment is settled
 * by `verifyPayment`, which asks Paystack, or by an administrator
 * recording an institutional settlement. A browser arriving at the
 * callback URL is a hint to go and check, nothing more.
 */

const { supabaseAdmin } = require('../config/supabase');
const { ok, created, paginated, badRequest, notFound, conflict } = require('../utils/response');
const { parsePagination } = require('../utils/pagination');
const { logActivity } = require('../utils/activity');
const { requestContext } = require('../services/audit/context');
const notify = require('../services/research/notify');
const {
  datasetByCode,
  selectableFields,
  billsPerFarmer,
} = require('../services/research/catalogue');

/* ─────────────────────────────────────────── the application */

/** The signed-in researcher's own profile, creating nothing. */
async function myProfile(req, res) {
  const sb = supabaseAdmin();
  const { data, error } = await sb
    .from('researcher_profiles')
    .select('*')
    .eq('user_id', req.user.userId)
    .maybeSingle();
  if (error) throw error;
  const account = await sb
    .from('profiles')
    .select('full_name, email, phone, status')
    .eq('user_id', req.user.userId)
    .maybeSingle();
  if (account.error) throw account.error;

  if (!data) return ok(res, { profile: null, account: account.data || null, terms: null });

  const terms = await currentTermsFor(sb, data.id);
  return ok(res, { profile: data, account: account.data || null, terms });
}

/**
 * Create or update the application, and submit it.
 *
 * One endpoint for both because a researcher filling this in over two
 * sittings is normal and a half-finished application is still theirs. The
 * row is only locked once it is with a reviewer.
 */
async function saveApplication(req, res) {
  const sb = supabaseAdmin();
  const b = req.body;

  const existing = await sb
    .from('researcher_profiles')
    .select('*')
    .eq('user_id', req.user.userId)
    .maybeSingle();
  if (existing.error) throw existing.error;

  const current = existing.data;
  if (current && !['draft', 'more_info', 'rejected'].includes(current.status)) {
    return conflict(
      res,
      `Your application is ${current.status.replace('_', ' ')} and cannot be edited.`,
    );
  }

  const patch = {
    institution: b.institution,
    department: b.department || null,
    designation: b.designation || null,
    country: b.country || 'Nigeria',
    discipline: b.discipline,
    research_title: b.researchTitle,
    research_objective: b.researchObjective,
    intended_use: b.intendedUse,
    supporting_doc_url: b.supportingDocUrl || null,
    updated_at: new Date().toISOString(),
  };

  if (b.submit) {
    patch.status = 'submitted';
    patch.submitted_at = new Date().toISOString();
    // Cleared on resubmission: the previous reviewer's note was about the
    // previous version, and leaving it would show a researcher a rejection
    // reason against an application they have since rewritten.
    patch.decision_reason = null;
    patch.reviewed_by = null;
    patch.reviewed_at = null;
  }

  // Name and phone belong to the profile. Written here so registration is
  // the single form the brief describes rather than two.
  if (b.fullName || b.phone) {
    const profilePatch = { updated_at: new Date().toISOString() };
    if (b.fullName) profilePatch.full_name = b.fullName;
    if (b.phone !== undefined) profilePatch.phone = b.phone || null;
    const p = await sb.from('profiles').update(profilePatch).eq('user_id', req.user.userId);
    if (p.error) throw p.error;
  }

  let row;
  if (current) {
    const upd = await sb
      .from('researcher_profiles')
      .update(patch)
      .eq('id', current.id)
      .select('*')
      .single();
    if (upd.error) throw upd.error;
    row = upd.data;
  } else {
    const ins = await sb
      .from('researcher_profiles')
      .insert({ user_id: req.user.userId, ...patch })
      .select('*')
      .single();
    if (ins.error) throw ins.error;
    row = ins.data;
  }

  // Only on submit. Saving a draft is not an event anyone needs an email
  // about, and a researcher who saves eight times should get one
  // acknowledgement, not eight.
  if (b.submit) {
    await notify.applicationSubmitted(row.id);
  }

  await logActivity({
    actor: req.user,
    action: b.submit ? 'researcher_application_submitted' : 'researcher_application_saved',
    entityType: 'researcher_profile',
    entityId: row.id,
    req,
  });

  return current ? ok(res, row) : created(res, row);
}

/* ─────────────────────────────────────────────────── terms */

async function currentTermsFor(sb, researcherId) {
  const t = await sb.from('research_terms').select('*').eq('is_current', true).maybeSingle();
  if (t.error) throw t.error;
  if (!t.data) return { current: null, accepted: false };

  const a = await sb
    .from('research_terms_acceptances')
    .select('accepted_at')
    .eq('researcher_id', researcherId)
    .eq('terms_id', t.data.id)
    .maybeSingle();
  if (a.error) throw a.error;

  return {
    current: { id: t.data.id, version: t.data.version, body: t.data.body, effectiveFrom: t.data.effective_from },
    accepted: Boolean(a.data),
    acceptedAt: a.data?.accepted_at || null,
  };
}

async function getTerms(req, res) {
  const sb = supabaseAdmin();
  return ok(res, await currentTermsFor(sb, req.researcher.id));
}

/**
 * Record acceptance of the current terms.
 *
 * The version, the moment, the address and the device are all stored.
 * "They accepted the terms" is not a useful record a year later; "they
 * accepted v2 on this date from this address" is the one that answers a
 * dispute about what they agreed to.
 */
async function acceptTerms(req, res) {
  const sb = supabaseAdmin();
  const t = await sb.from('research_terms').select('id, version').eq('is_current', true).maybeSingle();
  if (t.error) throw t.error;
  if (!t.data) return conflict(res, 'There are no current research terms to accept.');

  const ctx = requestContext(req);
  const { error } = await sb.from('research_terms_acceptances').insert({
    researcher_id: req.researcher.id,
    terms_id: t.data.id,
    ip_address: ctx.ipAddress || null,
    user_agent: ctx.userAgent || null,
  });
  // Accepting twice is not an error worth showing anybody.
  if (error && error.code !== '23505') throw error;

  await logActivity({
    actor: req.user,
    action: 'research_terms_accepted',
    entityType: 'researcher_profile',
    entityId: req.researcher.id,
    metadata: { version: t.data.version },
    req,
  });

  return ok(res, await currentTermsFor(sb, req.researcher.id));
}

/* ───────────────────────────────────────────────── catalogue */

/**
 * The published catalogue, with this researcher's access marked on it.
 *
 * Descriptions are public to any approved researcher; the brief is
 * explicit that browsing is free and exposes no protected records. What
 * varies per researcher is `access`, which says whether they could
 * actually query it.
 */
async function listDatasets(req, res) {
  const sb = supabaseAdmin();
  const { category, search, accessClass } = req.query;

  let q = sb.from('research_datasets').select('*').eq('is_published', true);
  if (category) q = q.eq('category', category);
  if (accessClass) q = q.eq('access_class', accessClass);
  if (search) q = q.ilike('name', `%${String(search).trim()}%`);

  const { data, error } = await q.order('category').order('name');
  if (error) throw error;

  const grants = await sb
    .from('researcher_access_grants')
    .select('dataset_id, status, expires_at, max_granularity, allowed_fields, states, crops, period_start, period_end')
    .eq('researcher_id', req.researcher.id);
  if (grants.error) throw grants.error;
  const byDataset = new Map((grants.data || []).map((g) => [g.dataset_id, g]));

  const rows = (data || []).map((d) => {
    const g = byDataset.get(d.id) || null;
    const live = g && g.status === 'active' && (!g.expires_at || new Date(g.expires_at) > new Date());
    return {
      ...d,
      fieldCount: selectableFields(d.code).length,
      access: {
        status: g ? g.status : 'none',
        live: Boolean(live),
        expiresAt: g?.expires_at || null,
        maxGranularity: g?.max_granularity || null,
      },
    };
  });

  return ok(res, rows);
}

async function getDataset(req, res) {
  const sb = supabaseAdmin();
  const { data, error } = await sb
    .from('research_datasets')
    .select('*')
    .eq('id', req.params.datasetId)
    .eq('is_published', true)
    .maybeSingle();
  if (error) throw error;
  if (!data) return notFound(res, 'Dataset not found.');

  const ds = datasetByCode(data.code);
  const grant = await sb
    .from('researcher_access_grants')
    .select('*')
    .eq('researcher_id', req.researcher.id)
    .eq('dataset_id', data.id)
    .maybeSingle();
  if (grant.error) throw grant.error;

  // Restricted columns are named but never offered. A researcher seeing
  // that NIN exists and is withheld is better served than one left to
  // guess whether the platform holds it.
  const all = (ds?.fields || []).map((f) => ({
    name: f.name,
    label: f.label,
    type: f.type,
    restricted: Boolean(f.restricted),
  }));

  return ok(res, {
    ...data,
    sourceTables: ds?.sourceTables || [],
    fields: all,
    selectableFields: selectableFields(data.code).map((f) => f.name),
    billsPerFarmerRecord: billsPerFarmer(data.code),
    grant: grant.data || null,
  });
}

/* ──────────────────────────────────────────────── projects */

async function listProjects(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  const { data, count, error } = await sb
    .from('research_projects')
    .select('*', { count: 'exact' })
    .eq('researcher_id', req.researcher.id)
    .order('created_at', { ascending: false })
    .range(from, to);
  if (error) throw error;
  return paginated(res, data || [], { page, pageSize, total: count || 0 });
}

async function createProject(req, res) {
  const sb = supabaseAdmin();
  const b = req.body;
  const { data, error } = await sb
    .from('research_projects')
    .insert({
      researcher_id: req.researcher.id,
      title: b.title,
      objective: b.objective || null,
      discipline: b.discipline || null,
      period_start: b.periodStart || null,
      period_end: b.periodEnd || null,
    })
    .select('*')
    .single();
  if (error) throw error;

  await logActivity({
    actor: req.user,
    action: 'research_project_created',
    entityType: 'research_project',
    entityId: data.id,
    req,
  });
  return created(res, data);
}

async function updateProject(req, res) {
  const sb = supabaseAdmin();
  const b = req.body;
  const patch = { updated_at: new Date().toISOString() };
  if (b.title !== undefined) patch.title = b.title;
  if (b.objective !== undefined) patch.objective = b.objective || null;
  if (b.discipline !== undefined) patch.discipline = b.discipline || null;
  if (b.periodStart !== undefined) patch.period_start = b.periodStart || null;
  if (b.periodEnd !== undefined) patch.period_end = b.periodEnd || null;
  if (b.status !== undefined) patch.status = b.status;

  const { data, error } = await sb
    .from('research_projects')
    .update(patch)
    .eq('id', req.params.projectId)
    .eq('researcher_id', req.researcher.id)
    .select('*')
    .maybeSingle();
  if (error) throw error;
  if (!data) return notFound(res, 'Project not found.');
  return ok(res, data);
}

/* ────────────────────────────────────────── access requests */

async function listAccessRequests(req, res) {
  const sb = supabaseAdmin();
  const { page, pageSize, from, to } = parsePagination(req.query);
  const { data, count, error } = await sb
    .from('data_access_requests')
    .select('*, data_access_request_items(dataset_id, fields), research_projects(title)', {
      count: 'exact',
    })
    .eq('researcher_id', req.researcher.id)
    .order('created_at', { ascending: false })
    .range(from, to);
  if (error) throw error;
  return paginated(res, data || [], { page, pageSize, total: count || 0 });
}

/**
 * Ask for access to one or more datasets.
 *
 * Free, always — the brief says submitting a request is not billable, and
 * nothing in this path touches an invoice. What comes back is a request in
 * `submitted`; what the researcher can actually query is whatever an
 * administrator later writes into a grant.
 */
async function createAccessRequest(req, res) {
  const sb = supabaseAdmin();
  const b = req.body;

  const datasets = await sb
    .from('research_datasets')
    .select('id, code, name, is_published')
    .in('id', b.items.map((i) => i.datasetId));
  if (datasets.error) throw datasets.error;

  const found = new Map((datasets.data || []).map((d) => [d.id, d]));
  for (const item of b.items) {
    const d = found.get(item.datasetId);
    if (!d || !d.is_published) return badRequest(res, 'One of those datasets is not available.');
    // Asking for a restricted field is refused at the request, not left to
    // be refused later at query time — the researcher should learn it is
    // never available while they are still writing the justification.
    const allowed = new Set(selectableFields(d.code).map((f) => f.name));
    const bad = (item.fields || []).filter((f) => !allowed.has(f));
    if (bad.length) {
      return badRequest(
        res,
        `${d.name} does not release these fields to researchers: ${bad.join(', ')}.`,
      );
    }
  }

  const ins = await sb
    .from('data_access_requests')
    .insert({
      researcher_id: req.researcher.id,
      project_id: b.projectId || null,
      purpose: b.purpose,
      justification: b.justification,
      crops: b.crops || [],
      states: b.states || [],
      period_start: b.periodStart || null,
      period_end: b.periodEnd || null,
      aggregation: b.aggregation || 'state',
    })
    .select('*')
    .single();
  if (ins.error) throw ins.error;

  const items = b.items.map((i) => ({
    request_id: ins.data.id,
    dataset_id: i.datasetId,
    fields: i.fields || [],
  }));
  const itemsRes = await sb.from('data_access_request_items').insert(items);
  if (itemsRes.error) throw itemsRes.error;

  await logActivity({
    actor: req.user,
    action: 'research_access_requested',
    entityType: 'data_access_request',
    entityId: ins.data.id,
    metadata: { requestNo: ins.data.request_no, datasets: items.length },
    req,
  });

  return created(res, ins.data);
}

async function withdrawAccessRequest(req, res) {
  const sb = supabaseAdmin();
  const { data, error } = await sb
    .from('data_access_requests')
    .update({ status: 'withdrawn', updated_at: new Date().toISOString() })
    .eq('id', req.params.requestId)
    .eq('researcher_id', req.researcher.id)
    .in('status', ['submitted', 'under_review', 'more_info'])
    .select('*')
    .maybeSingle();
  if (error) throw error;
  if (!data) return conflict(res, 'That request can no longer be withdrawn.');
  return ok(res, data);
}

/* ────────────────────────────────────── profile & support */

/*
 * The brief's section 17: "Manage permitted profile details, institution
 * and password; provide support contact."
 *
 * PERMITTED is the operative word. An approved researcher may correct
 * how to reach them and who they work for. They may NOT edit the
 * research title, objective or intended use from here, because those
 * three fields are what the approval was granted against — changing them
 * silently would turn an approved purpose into a different one with the
 * approval still attached. Changing those means a new application, which
 * `saveApplication` already handles and which goes back to a reviewer.
 *
 * The password is changed through the shared auth endpoint, which already
 * does the strength check and the re-authentication; duplicating it here
 * would mean two places to keep correct.
 */
async function updateOwnProfile(req, res) {
  const sb = supabaseAdmin();
  const b = req.body;

  const current = await sb
    .from('researcher_profiles')
    .select('*')
    .eq('user_id', req.user.userId)
    .maybeSingle();
  if (current.error) throw current.error;
  if (!current.data) return notFound(res, 'No researcher profile yet.');

  const patch = { updated_at: new Date().toISOString() };
  if (b.institution !== undefined) patch.institution = b.institution;
  if (b.department !== undefined) patch.department = b.department || null;
  if (b.designation !== undefined) patch.designation = b.designation || null;
  if (b.country !== undefined) patch.country = b.country;

  let row = current.data;
  if (Object.keys(patch).length > 1) {
    const upd = await sb
      .from('researcher_profiles')
      .update(patch)
      .eq('id', current.data.id)
      .select('*')
      .single();
    if (upd.error) throw upd.error;
    row = upd.data;
  }

  if (b.fullName !== undefined || b.phone !== undefined) {
    const profilePatch = { updated_at: new Date().toISOString() };
    if (b.fullName !== undefined) profilePatch.full_name = b.fullName;
    if (b.phone !== undefined) profilePatch.phone = b.phone || null;
    const p = await sb.from('profiles').update(profilePatch).eq('user_id', req.user.userId);
    if (p.error) throw p.error;
  }

  await logActivity({
    actor: req.user,
    action: 'researcher_profile_updated',
    entityType: 'researcher_profile',
    entityId: row.id,
    before: { institution: current.data.institution, department: current.data.department },
    after: { institution: row.institution, department: row.department },
    req,
  });

  const account = await sb
    .from('profiles')
    .select('full_name, email, phone, status')
    .eq('user_id', req.user.userId)
    .maybeSingle();
  return ok(res, { profile: row, account: account.data || null });
}

/**
 * Who to contact for help. Read from settings rather than hard-coded, so
 * it is changed in the admin screen instead of in a deploy.
 */
async function supportContact(req, res) {
  const sb = supabaseAdmin();
  const { data, error } = await sb
    .from('platform_settings')
    .select('key, value')
    .in('key', ['research.support_email', 'research.support_phone']);
  if (error) throw error;

  const byKey = Object.fromEntries((data || []).map((r) => [r.key, r.value]));
  return ok(res, {
    email: byKey['research.support_email'] || null,
    phone: byKey['research.support_phone'] || null,
  });
}

module.exports = {
  myProfile,
  updateOwnProfile,
  supportContact,
  saveApplication,
  getTerms,
  acceptTerms,
  listDatasets,
  getDataset,
  listProjects,
  createProject,
  updateProject,
  listAccessRequests,
  createAccessRequest,
  withdrawAccessRequest,
  // The query controller reports terms state alongside its own answers.
  currentTermsFor,
};
