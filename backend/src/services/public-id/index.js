'use strict';

/**
 * HB-[ROLE]-[SCOPE]-[NUMBER] — the handle a person is known by.
 *
 * Migration 014 created the column, the counter table and the allocator
 * function, and documented the format. Nothing called any of it: every
 * profile's `public_id` was null, so the activity feed still read "login ·
 * user", the team page showed a dash where each person's ID should be, and
 * the audit trail pointed at UUIDs that mean nothing to the person reading
 * them. This is the missing half.
 *
 * Three rules, from the Role IDs document:
 *
 *   NEVER REUSED. The counter only goes up. A number belonging to a closed
 *   account stays spent, because the audit rows that name it do not go away
 *   when the account does.
 *
 *   NEVER CHANGED. A database trigger refuses any update once the ID is set,
 *   so a promotion does not re-point a year of history at a different person.
 *   That means the role code is a record of where someone STARTED, not where
 *   they are now — which is the correct trade: the log has to stay readable.
 *
 *   ALLOCATED ONCE THE ACCOUNT IS REAL. Not at application, not at signup —
 *   at the moment the account can be used. An ID handed to an application
 *   that is then rejected is a number spent on nobody.
 */

const logger = require('../../utils/logger');

/** Role code by app_role, for the people who hold a profile. */
const ROLE_CODES = Object.freeze({
  super_admin: 'SA',
  ops_admin: 'AD',
  finance_admin: 'AD',
  field_agent: 'FA',
});

/** Role code by partner organisation type. */
const ORG_CODES = Object.freeze({
  financial_institution: 'FI',
  insurance: 'IN',
  supplier: 'SU',
  processor: 'PA',
});

/** Scope key under which organisation numbers are counted. */
const ORG_NUMBER_SCOPE = 'ORGNO';

/** Pad to the document's width: four digits for people, two for org users. */
const pad = (n, width) => String(n).padStart(width, '0');

/**
 * A three-letter state code for a field agent's ID: HB-FA-NAS-0042.
 *
 * Letters only, uppercased, first three. "Akwa Ibom" gives AKW and "FCT"
 * gives FCT. Two states could collide in principle (none of Nigeria's 37 do),
 * and a collision would only share a counter, never an ID.
 */
function stateCode(state) {
  const letters = String(state || '').replace(/[^A-Za-z]/g, '').toUpperCase();
  return letters.slice(0, 3) || 'XXX';
}

/**
 * Allocate the next number in a scope.
 *
 * One SQL statement, so two admins approving at the same instant cannot be
 * handed the same number — which matters, because the unique index would
 * otherwise turn a race into a failed approval that neither admin could
 * explain.
 *
 * @param {object} sb      a service-role supabase client
 * @param {string} scopeKey
 * @returns {Promise<number>}
 */
async function nextSeq(sb, scopeKey) {
  const { data, error } = await sb.rpc('next_public_id_seq', { p_scope_key: scopeKey });
  if (error) throw error;
  const n = Number(data);
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(`next_public_id_seq("${scopeKey}") returned ${JSON.stringify(data)}`);
  }
  return n;
}

/**
 * The next organisation number. Feeds both `partners.org_number` and the
 * middle of every public ID belonging to that organisation's users.
 */
async function nextOrgNumber(sb) {
  return nextSeq(sb, ORG_NUMBER_SCOPE);
}

/**
 * An organisation's own ID: HB-ORG-0007.
 *
 * WHY THIS IS DERIVED AND NOT A COLUMN
 *
 * `partners.org_number` has been allocated since migration 014, is unique,
 * and is already immutable in practice — it is the middle of every user ID
 * that organisation issues, so changing it would orphan its whole team. The
 * displayed ID is a pure function of that integer, which means there is
 * nothing to backfill, nothing to keep in step, and no way for the two to
 * disagree. A second stored copy could drift; this cannot.
 *
 * Until now the portal printed the bare integer — "Organisation ID: 7" —
 * next to users carrying HB-FI-0003-U02, so the one ID that identifies the
 * organisation itself was the only one that did not look like an ID.
 *
 * ORG rather than the two-letter type code: an organisation's type can be
 * corrected after it is created, and an identifier that changes when
 * somebody fixes a dropdown is not an identifier. Null in, null out — a
 * partner created before migration 014 has no number, and inventing one
 * would be worse than showing nothing.
 */
function organisationPublicId(orgNumber) {
  const n = Number(orgNumber);
  if (!Number.isInteger(n) || n < 1) return null;
  return `HB-ORG-${pad(n, 4)}`;
}

/**
 * Build a partner user's ID: HB-FI-0003-U02.
 *
 * The organisation's number is already allocated (it is on the row); only the
 * position within the organisation is counted here.
 */
async function allocatePartnerUserId(sb, { orgType, orgNumber }) {
  const code = ORG_CODES[orgType] || ORG_CODES.financial_institution;
  const org = Number(orgNumber);
  if (!Number.isInteger(org) || org < 1) {
    throw new Error(`allocatePartnerUserId needs the organisation number, got ${orgNumber}`);
  }
  const seat = await nextSeq(sb, `ORG:${org}`);
  return { publicId: `HB-${code}-${pad(org, 4)}-U${pad(seat, 2)}`, orgUserNumber: seat };
}

/**
 * Build a staff ID: HB-SA-0001, HB-AD-0007, HB-FA-NAS-0042.
 *
 * Field agents are counted per state, everyone else per role code, because
 * that is what the document's examples say and because a state-scoped number
 * is the one a regional coordinator can actually hold in their head.
 */
async function allocateStaffId(sb, { role, state }) {
  const code = ROLE_CODES[role];
  if (!code) throw new Error(`no public ID role code for "${role}"`);

  if (code === 'FA') {
    const scope = stateCode(state);
    const n = await nextSeq(sb, `FA:${scope}`);
    return { publicId: `HB-FA-${scope}-${pad(n, 4)}` };
  }

  const n = await nextSeq(sb, code);
  return { publicId: `HB-${code}-${pad(n, 4)}` };
}

/**
 * Write a public ID onto a profile, if it has none.
 *
 * Does nothing when one is already set: the trigger would refuse the update
 * anyway, and refusing is the right behaviour — but a caller re-running an
 * approval should not get an error for it, and should not burn a number
 * either, so the existing ID is read first.
 *
 * Never throws. An account that works without an ID is a smaller problem
 * than an approval that fails because the ID could not be written, and the
 * backfill script picks up anything missed. The failure is logged at error.
 *
 * @returns {Promise<string|null>} the ID in force, or null if none could be set
 */
async function assignProfilePublicId(sb, userId, spec) {
  try {
    const { data: existing, error: readErr } = await sb
      .from('profiles')
      .select('public_id')
      .eq('user_id', userId)
      .maybeSingle();
    if (readErr) throw readErr;
    if (existing?.public_id) return existing.public_id;

    const { publicId, orgUserNumber } = spec.partner
      ? await allocatePartnerUserId(sb, spec.partner)
      : await allocateStaffId(sb, spec);

    const { data: written, error: writeErr } = await sb
      .from('profiles')
      .update({ public_id: publicId })
      .eq('user_id', userId)
      .select('public_id');
    if (writeErr) throw writeErr;
    // An UPDATE matching zero rows is not an error in PostgREST, so "written"
    // has to be checked rather than assumed — the whole reason this column
    // could silently stay null.
    if (!written || written.length === 0) {
      throw new Error(`no profile row for ${userId}; public ID ${publicId} was not written`);
    }

    if (orgUserNumber != null) {
      const { error: seatErr } = await sb
        .from('user_roles')
        .update({ org_user_number: orgUserNumber })
        .eq('user_id', userId);
      if (seatErr) logger.error({ err: seatErr.message, userId }, 'org_user_number not recorded');
    }

    return publicId;
  } catch (err) {
    logger.error({ err: err.message, userId }, 'public ID not allocated');
    return null;
  }
}

module.exports = {
  ROLE_CODES,
  ORG_CODES,
  ORG_NUMBER_SCOPE,
  stateCode,
  nextSeq,
  nextOrgNumber,
  organisationPublicId,
  allocatePartnerUserId,
  allocateStaffId,
  assignProfilePublicId,
};
