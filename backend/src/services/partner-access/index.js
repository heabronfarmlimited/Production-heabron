'use strict';

/**
 * What a partner is allowed to see.
 *
 * THE OLD ANSWER WAS "EVERYTHING"
 *
 * `GET /partner/cooperatives` and `GET /partner/farmers` returned the entire
 * platform to any signed-in partner user. Names, states, crops, scores,
 * tiers — for every smallholder on the system, including to an institution
 * that had never financed anything.
 *
 * THE NEW ANSWER
 *
 * A partner's visible set is the union of two things and nothing else:
 *
 *   GRANTED   records an administrator has deliberately disclosed to that
 *             organisation, each one revocable and each one expiring.
 *
 *   FINANCED  records that organisation is actually carrying a loan on.
 *             Included because a lender must be able to see a borrower whose
 *             money is at risk, and dropping it would empty every existing
 *             portfolio on the day this ships.
 *
 * Everything else is invisible, including by calling the API directly — the
 * scope is resolved on the server from the token's partner, never from a
 * parameter the client supplies.
 */

const logger = require('../../utils/logger');
const consentRules = require('../consent/rules');

/**
 * The ids this partner may see, by kind.
 *
 * Throws on a failed read rather than returning an empty set. An empty set
 * reads to every caller as "this partner may see nothing", so a transient
 * database error would silently blank a lender's whole portfolio and look
 * like a deliberate revocation. The same mistake was already fixed once in
 * `partnerScopedIds`; it is written down here so it is not made a third time.
 */
async function partnerVisibleIds(sb, partnerId) {
  if (!partnerId) return { farmerIds: new Set(), cooperativeIds: new Set() };

  const farmerIds = new Set();
  const cooperativeIds = new Set();

  // 1. Granted.
  const { data: grants, error: grantErr } = await sb
    .from('partner_data_grants')
    .select('scope, entity_id, expires_at')
    .eq('partner_id', partnerId)
    .is('revoked_at', null)
    .limit(20000);
  if (grantErr) throw grantErr;

  const now = Date.now();
  for (const g of grants || []) {
    // Expiry is filtered here rather than in the query so that a row with a
    // null expiry is unambiguous: PostgREST's `or` on a nullable timestamp
    // is easy to get subtly wrong, and getting it wrong in the direction of
    // "included" would keep expired access alive.
    if (g.expires_at && new Date(g.expires_at).getTime() <= now) continue;
    if (g.scope === 'farmer') farmerIds.add(g.entity_id);
    else if (g.scope === 'cooperative') cooperativeIds.add(g.entity_id);
  }

  // 2. Financed.
  const { data: financings, error: finErr } = await sb
    .from('financing_requests')
    .select('cooperative_id, farmer_id')
    .eq('forwarded_to_partner_id', partnerId)
    .limit(5000);
  if (finErr) throw finErr;

  for (const r of financings || []) {
    if (r.cooperative_id) cooperativeIds.add(r.cooperative_id);
    if (r.farmer_id) farmerIds.add(r.farmer_id);
  }

  return { farmerIds, cooperativeIds };
}

/**
 * May this partner see this one record?
 *
 * Used by the detail endpoints, where listing is not the risk — guessing a
 * UUID is unlikely, but a farmer id that appears in one partner's financing
 * request and is then pasted into another partner's URL is not a guess.
 */
async function partnerCanSee(sb, partnerId, scope, entityId) {
  if (!partnerId || !entityId) return false;

  const { data: grant, error } = await sb
    .from('partner_data_grants')
    .select('id, expires_at')
    .eq('partner_id', partnerId)
    .eq('scope', scope)
    .eq('entity_id', entityId)
    .is('revoked_at', null)
    .limit(1);
  if (error) throw error;

  const live = (grant || []).find(
    (g) => !g.expires_at || new Date(g.expires_at).getTime() > Date.now()
  );
  if (live) return true;

  // Financing is the other half of the scope.
  const column = scope === 'farmer' ? 'farmer_id' : 'cooperative_id';
  const { data: financed, error: finErr } = await sb
    .from('financing_requests')
    .select('id')
    .eq('forwarded_to_partner_id', partnerId)
    .eq(column, entityId)
    .limit(1);
  if (finErr) throw finErr;

  return (financed || []).length > 0;
}

/**
 * Whether a farmer may lawfully be disclosed to a third party.
 *
 * Two consents have to agree. A farmer cannot grant sharing their
 * cooperative refused — the cooperative's agreement governs its members'
 * data as well — so both are read and both must permit it.
 *
 * Returns the consent record that permits it, so the grant can record WHICH
 * consent made the disclosure lawful rather than merely asserting that one
 * did.
 */
async function sharingConsentFor(sb, farmer) {
  const farmerConsent = await latestConsent(sb, 'farmer', farmer.id);
  if (!consentRules.allowsThirdPartySharing(farmerConsent)) {
    return { allowed: false, reason: 'The farmer has not consented to third-party sharing.' };
  }

  if (farmer.cooperative_id) {
    const coopConsent = await latestConsent(sb, 'cooperative', farmer.cooperative_id);
    if (!consentRules.allowsThirdPartySharing(coopConsent)) {
      return {
        allowed: false,
        reason: "The farmer's cooperative has not consented to third-party sharing.",
      };
    }
  }

  return { allowed: true, consentRecordId: farmerConsent?.id || null };
}

/** The live consent for an entity, newest first. */
async function latestConsent(sb, entityType, entityId) {
  if (!entityId) return null;
  const { data, error } = await sb
    .from('consent_records')
    .select('id, status, third_party_sharing, item_responses')
    .eq('entity_type', entityType)
    .eq('entity_id', entityId)
    .in('status', ['active', 'pending_verification'])
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  return data?.[0] || null;
}

/**
 * Grants a set of records to a partner, one decision at a time.
 *
 * Each record is checked and granted individually, and the result says what
 * happened to each. A batch that fails wholesale on one ineligible farmer
 * would push an administrator toward granting without the consent check, so
 * the ineligible ones are reported and the rest proceed.
 *
 * Re-granting something already live is reported as `already` rather than
 * failing: an administrator working through a long list should not be
 * stopped by a record they granted last week.
 */
async function grantRecords(sb, { partnerId, scope, entityIds, grantedBy, requestId = null, expiresAt = null }) {
  const results = { granted: [], already: [], refused: [] };

  for (const entityId of entityIds) {
    let consentRecordId = null;

    if (scope === 'farmer') {
      const { data: farmer, error } = await sb
        .from('farmers')
        .select('id, full_name, cooperative_id')
        .eq('id', entityId)
        .maybeSingle();
      if (error) throw error;
      if (!farmer) {
        results.refused.push({ entityId, reason: 'Farmer not found.' });
        continue;
      }

      const consent = await sharingConsentFor(sb, farmer);
      if (!consent.allowed) {
        results.refused.push({ entityId, name: farmer.full_name, reason: consent.reason });
        continue;
      }
      consentRecordId = consent.consentRecordId;
    } else {
      const coopConsent = await latestConsent(sb, 'cooperative', entityId);
      if (!consentRules.allowsThirdPartySharing(coopConsent)) {
        results.refused.push({
          entityId,
          reason: 'The cooperative has not consented to third-party sharing.',
        });
        continue;
      }
      consentRecordId = coopConsent?.id || null;
    }

    const { error: insErr } = await sb.from('partner_data_grants').insert({
      partner_id: partnerId,
      scope,
      entity_id: entityId,
      request_id: requestId,
      granted_by: grantedBy,
      expires_at: expiresAt,
      consent_record_id: consentRecordId,
    });

    if (!insErr) {
      results.granted.push({ entityId });
      continue;
    }
    if (insErr.code === '23505') {
      results.already.push({ entityId });
      continue;
    }
    logger.error({ err: insErr.message, code: insErr.code, entityId }, 'partner grant insert failed');
    results.refused.push({ entityId, reason: 'Could not be granted.' });
  }

  return results;
}

/** Revokes a live grant. Returns false when there was nothing live to revoke. */
async function revokeGrant(sb, { partnerId, scope, entityId, revokedBy, reason }) {
  const { data, error } = await sb
    .from('partner_data_grants')
    .update({ revoked_at: new Date().toISOString(), revoked_by: revokedBy, revoke_reason: reason })
    .eq('partner_id', partnerId)
    .eq('scope', scope)
    .eq('entity_id', entityId)
    .is('revoked_at', null)
    .select('id');
  if (error) throw error;
  // supabase-js reports no error when an UPDATE matches zero rows, so the
  // returned rows are the only evidence anything happened.
  return (data || []).length > 0;
}

module.exports = {
  partnerVisibleIds,
  partnerCanSee,
  sharingConsentFor,
  grantRecords,
  revokeGrant,
};
