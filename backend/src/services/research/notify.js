'use strict';

/**
 * Telling a researcher what happened.
 *
 * Two channels, both of them deliberate:
 *
 *   - a row in `notifications`, which is what the portal's bell reads;
 *   - an email, because a researcher is not sitting in the portal waiting
 *     for a decision that takes days.
 *
 * NO SMS. This project does not send text messages, and nothing here
 * should ever be the place that starts.
 *
 * Nothing in this file throws. A decision that was made, recorded and
 * audited must not be rolled back because Resend was briefly unreachable
 * or because the notification insert hit a type the enum does not have
 * yet. Every failure is logged and swallowed, and the caller's work
 * stands. That is the opposite of how the payment path behaves, and for
 * the opposite reason: a receipt that did not arrive is an inconvenience,
 * a payment that was not verified is a loss.
 */

const { supabaseAdmin } = require('../../config/supabase');
const email = require('../email');
const logger = require('../../utils/logger');

/**
 * Look up what both channels need: the auth user behind a researcher
 * profile, their address, and a name to greet them by.
 */
async function recipient(sb, researcherId) {
  const { data, error } = await sb
    .from('researcher_profiles')
    .select('id, user_id, public_id, institution')
    .eq('id', researcherId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const p = await accountFor(sb, data.user_id);
  return {
    researcherId: data.id,
    userId: data.user_id,
    publicId: data.public_id,
    institution: data.institution,
    fullName: p?.full_name || '',
    email: p?.email || '',
  };
}

/**
 * The profile row behind an auth user.
 *
 * TWO QUERIES, NOT AN EMBED. `researcher_profiles.user_id` references
 * `auth.users(id)`, not `public.profiles`, so PostgREST has no foreign
 * key to follow and `profiles:user_id (...)` fails the whole request with
 * PGRST200.
 *
 * That is exactly what it did. And because every function below catches
 * and logs rather than throwing — so that a decision which was made and
 * audited is never undone by a mail failure — the error never surfaced.
 * Approvals were recorded correctly and no researcher was ever told.
 * A silent failure is the reason this is now two plain queries.
 *
 * The same trap is noted in admin.agents.controller.js, where embedding
 * profiles through user_roles made agents vanish from the list.
 */
async function accountFor(sb, userId) {
  if (!userId) return null;
  const { data, error } = await sb
    .from('profiles')
    .select('user_id, full_name, email')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

/** Write the in-app row. Never throws. */
async function inApp(sb, { userId, type, title, message, metadata }) {
  if (!userId) return;
  const { error } = await sb.from('notifications').insert({
    user_id: userId,
    type,
    title,
    message: message ? String(message).slice(0, 300) : null,
    metadata: metadata || null,
  });
  if (error) {
    // The commonest cause is migration 029 not having been run, which
    // makes the type an unknown enum label. Worth naming in the log,
    // because the fix is a migration rather than a code change.
    logger.warn({ err: error.message, type }, 'research notification row not written');
  }
}

/** Send one email through the non-throwing wrapper. */
async function mail(sender, to, params) {
  if (!to) return;
  const result = await email.safe(sender)(to, params);
  if (result && result.error) {
    logger.warn({ err: result.error, to }, 'research email not sent');
  }
}

/*
 * One function per event.
 *
 * Each takes the researcher's id rather than a pre-loaded row, so a
 * caller cannot pass a half-populated object and silently send an email
 * addressed to nobody.
 */

async function applicationSubmitted(researcherId) {
  try {
    const sb = supabaseAdmin();
    const r = await recipient(sb, researcherId);
    if (!r) return;
    await mail(email.sendResearchApplicationSubmitted, r.email, {
      fullName: r.fullName,
      institution: r.institution,
    });
  } catch (err) {
    logger.warn({ err: err.message }, 'applicationSubmitted notice failed');
  }
}

async function applicationDecided(researcherId, { status, reason }) {
  try {
    const sb = supabaseAdmin();
    const r = await recipient(sb, researcherId);
    if (!r) return;

    if (status === 'approved') {
      await inApp(sb, {
        userId: r.userId,
        type: 'research_application_approved',
        title: 'Your research account is approved',
        message: 'Accept the data-use terms to open the catalogue.',
        metadata: { researcherId },
      });
      await mail(email.sendResearchApplicationApproved, r.email, {
        fullName: r.fullName,
        publicId: r.publicId,
      });
      return;
    }

    if (status === 'more_info') {
      await inApp(sb, {
        userId: r.userId,
        type: 'research_application_more_info',
        title: 'More information needed',
        message: reason,
        metadata: { researcherId },
      });
      await mail(email.sendResearchApplicationMoreInfo, r.email, {
        fullName: r.fullName,
        reason,
      });
      return;
    }

    if (status === 'rejected' || status === 'suspended') {
      await inApp(sb, {
        userId: r.userId,
        type: 'research_application_rejected',
        title: status === 'suspended' ? 'Your research account is suspended' : 'Application not approved',
        message: reason,
        metadata: { researcherId, status },
      });
      await mail(email.sendResearchApplicationRejected, r.email, {
        fullName: r.fullName,
        reason,
      });
    }
  } catch (err) {
    logger.warn({ err: err.message }, 'applicationDecided notice failed');
  }
}

async function accessDecided(researcherId, { requestNo, decision, datasets = [], reason, expiresAt }) {
  try {
    const sb = supabaseAdmin();
    const r = await recipient(sb, researcherId);
    if (!r) return;
    const approved = decision === 'approved' || decision === 'partially_approved';

    await inApp(sb, {
      userId: r.userId,
      type: approved ? 'research_access_approved' : 'research_access_rejected',
      title: approved
        ? `Data access ${decision === 'partially_approved' ? 'partly ' : ''}approved`
        : 'Data access not approved',
      message: datasets.length ? datasets.join(', ') : reason,
      metadata: { researcherId, requestNo, decision },
    });
    await mail(email.sendResearchAccessDecision, r.email, {
      fullName: r.fullName,
      requestNo,
      decision,
      datasets,
      reason,
      expiresAt,
    });
  } catch (err) {
    logger.warn({ err: err.message }, 'accessDecided notice failed');
  }
}

async function accessRevoked(researcherId, { datasetName, reason }) {
  try {
    const sb = supabaseAdmin();
    const r = await recipient(sb, researcherId);
    if (!r) return;
    await inApp(sb, {
      userId: r.userId,
      type: 'research_access_revoked',
      title: `Access withdrawn — ${datasetName}`,
      message: reason,
      metadata: { researcherId, datasetName },
    });
    await mail(email.sendResearchAccessRevoked, r.email, {
      fullName: r.fullName,
      datasetName,
      reason,
    });
  } catch (err) {
    logger.warn({ err: err.message }, 'accessRevoked notice failed');
  }
}

async function paymentReceived(researcherId, { invoiceNo, amountNgn, records, queryNo, reference }) {
  try {
    const sb = supabaseAdmin();
    const r = await recipient(sb, researcherId);
    if (!r) return;
    await inApp(sb, {
      userId: r.userId,
      type: 'research_payment_received',
      title: `Payment received — ${invoiceNo}`,
      message: `₦${Number(amountNgn || 0).toLocaleString('en-NG')} verified with the payment provider.`,
      metadata: { researcherId, invoiceNo, queryNo },
    });
    await mail(email.sendResearchPaymentReceived, r.email, {
      fullName: r.fullName,
      invoiceNo,
      amountNgn,
      records,
      queryNo,
      reference,
    });
  } catch (err) {
    logger.warn({ err: err.message }, 'paymentReceived notice failed');
  }
}

async function queryCompleted(researcherId, { queryNo, rowCount, datasetName }) {
  try {
    const sb = supabaseAdmin();
    const r = await recipient(sb, researcherId);
    if (!r) return;
    await inApp(sb, {
      userId: r.userId,
      type: 'research_query_completed',
      title: `Results ready — ${queryNo}`,
      message: `${Number(rowCount || 0).toLocaleString('en-NG')} rows returned.`,
      metadata: { researcherId, queryNo, rowCount },
    });
    await mail(email.sendResearchQueryCompleted, r.email, {
      fullName: r.fullName,
      queryNo,
      rowCount,
      datasetName,
    });
  } catch (err) {
    logger.warn({ err: err.message }, 'queryCompleted notice failed');
  }
}

async function queryFailed(researcherId, { queryNo, reason }) {
  try {
    const sb = supabaseAdmin();
    const r = await recipient(sb, researcherId);
    if (!r) return;
    await inApp(sb, {
      userId: r.userId,
      type: 'research_query_failed',
      title: `Query ${queryNo} did not finish`,
      message: reason,
      metadata: { researcherId, queryNo },
    });
    await mail(email.sendResearchQueryFailed, r.email, {
      fullName: r.fullName,
      queryNo,
      reason,
    });
  } catch (err) {
    logger.warn({ err: err.message }, 'queryFailed notice failed');
  }
}

/**
 * A new terms version pauses every approved researcher until they accept
 * it, so every approved researcher is told.
 */
async function termsPublished({ version }) {
  try {
    const sb = supabaseAdmin();
    const { data, error } = await sb
      .from('researcher_profiles')
      .select('id, user_id')
      .eq('status', 'approved');
    if (error) throw error;

    // One query for every account, rather than one per researcher.
    const ids = (data || []).map((r) => r.user_id).filter(Boolean);
    const accounts = new Map();
    if (ids.length) {
      const { data: rows, error: accErr } = await sb
        .from('profiles')
        .select('user_id, full_name, email')
        .in('user_id', ids);
      if (accErr) throw accErr;
      for (const row of rows || []) accounts.set(row.user_id, row);
    }

    for (const row of data || []) {
      const p = accounts.get(row.user_id) || null;
      // Sequential on purpose. This runs once when an administrator
      // publishes terms, and a burst of parallel sends is the fastest way
      // to meet a provider's rate limit.
      await inApp(sb, {
        userId: row.user_id,
        type: 'research_terms_updated',
        title: 'Updated data-use terms',
        message: 'Queries are paused until the new version is accepted.',
        metadata: { version },
      });
      await mail(email.sendResearchTermsUpdated, p?.email, {
        fullName: p?.full_name || '',
        version,
      });
    }
  } catch (err) {
    logger.warn({ err: err.message }, 'termsPublished notice failed');
  }
}

module.exports = {
  recipient,
  applicationSubmitted,
  applicationDecided,
  accessDecided,
  accessRevoked,
  paymentReceived,
  queryCompleted,
  queryFailed,
  termsPublished,
};
