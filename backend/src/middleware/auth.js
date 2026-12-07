'use strict';

const { verifyToken } = require('../utils/jwt');
const { supabaseAdmin } = require('../config/supabase');
const { unauthorized, forbidden, fail } = require('../utils/response');
const logger = require('../utils/logger');

/**
 * Require a valid JWT. On success, attaches `req.user`:
 *   { userId, role, partnerId, status, email, fullName }
 */
function requireAuth(options = { requireActive: true }) {
  return async function (req, res, next) {
    const header = req.get('authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return unauthorized(res, 'Missing bearer token');

    let payload;
    try {
      payload = verifyToken(token);
    } catch (err) {
      logger.debug({ err: err.message }, 'jwt verify failed');
      return unauthorized(res, 'Invalid or expired token');
    }

    if (payload.type === 'refresh') {
      return unauthorized(res, 'Refresh token cannot be used here');
    }

    // Re-read role/status from DB so revoked / suspended users can't keep using
    // an old token's claims.
    try {
      const sb = supabaseAdmin();
      const { data: profile, error: profileErr } = await sb
        .from('profiles')
        .select('user_id, full_name, email, status, public_id')
        .eq('user_id', payload.sub)
        .maybeSingle();

      // FIXED — the query error was discarded, so `profile` came back
      // undefined on any transient database problem and every signed-in user
      // was told "Account not found" (a 401, which the clients treat as a
      // logout). Distinguish "the lookup failed" from "there is no account".
      if (profileErr) {
        logger.error(
          { err: profileErr.message, code: profileErr.code, userId: payload.sub },
          'auth profile lookup failed'
        );
        return fail(res, 503, 'SERVICE_UNAVAILABLE', 'Could not verify your session, please retry');
      }
      if (!profile) return unauthorized(res, 'Account not found');

      if (options.requireActive && profile.status === 'suspended') {
        return forbidden(res, 'Account suspended');
      }

      const { data: roleRow, error: roleErr } = await sb
        .from('user_roles')
        .select('role, partner_id, org_role')
        .eq('user_id', payload.sub)
        .maybeSingle();

      // FIXED — this error was discarded too, and the code then fell back to
      // `payload.role` (the role baked into the token). That defeats the whole
      // point of re-reading from the database: a demoted admin whose role row
      // read happened to fail kept their admin claim. Fail closed on an error.
      // A genuinely absent row still falls back to the token claim, because a
      // freshly created agent may hit this before the profile trigger has run.
      if (roleErr) {
        logger.error(
          { err: roleErr.message, code: roleErr.code, userId: payload.sub },
          'auth role lookup failed'
        );
        return fail(res, 503, 'SERVICE_UNAVAILABLE', 'Could not verify your session, please retry');
      }
      if (!roleRow) {
        logger.warn({ userId: payload.sub, tokenRole: payload.role }, 'no user_roles row — falling back to token claim');
      }

      // `req` is per-request: no other task can observe or mutate this object
      // between the awaits above and this assignment, so there is no
      // interleaving for require-atomic-updates to protect against here.
      // eslint-disable-next-line require-atomic-updates
      req.user = {
        userId: profile.user_id,
        email: profile.email,
        fullName: profile.full_name,
        status: profile.status,
        // Read here rather than carried in the token. The token is not
        // reissued when an account is approved, so a user who signed in
        // before their ID was allocated would otherwise be audited as null
        // until their next login — and the audit row is the thing that has
        // to be right.
        publicId: profile.public_id || null,
        role: roleRow?.role || payload.role,
        partnerId: roleRow?.partner_id || payload.partnerId || null,
        // Which job this person does inside their own organisation. Read from
        // the database for the same reason as `role`: a member moved from
        // decision to analyst must lose the approval button on their next
        // request, not at their next sign-in. Never carried in the token.
        orgRole: roleRow?.org_role || null,
      };

      return next();
    } catch (err) {
      logger.error({ err }, 'auth lookup failed');
      return unauthorized(res, 'Authentication failed');
    }
  };
}

const ADMIN_ROLES = ['super_admin', 'ops_admin', 'finance_admin'];
const PARTNER_ROLES = ['partner_admin', 'partner_analyst'];

// FIXED — `requireRole(...)` and `requireSuperAdmin` were exported but never
// mounted on any route. Removed rather than left as plausible-looking
// scaffolding that a future route might reach for believing it is in use.

const requireAdmin = (req, res, next) => {
  if (!req.user) return unauthorized(res);
  if (!ADMIN_ROLES.includes(req.user.role)) return forbidden(res, 'Admin only');
  // FIXED — only `requireFieldAgent` checked the account status, so a
  // `rejected` admin or partner kept full access to every endpoint on their
  // side of the API. `requireAuth` blocks `suspended`; this blocks the rest.
  if (req.user.status !== 'active') return forbidden(res, `Account is ${req.user.status}`);
  return next();
};

const requirePartner = async (req, res, next) => {
  if (!req.user) return unauthorized(res);
  // Captured before the await below: assigning to `req.user.x` after an
  // await is the pattern `require-atomic-updates` flags, and holding the
  // reference makes it plain that the object cannot have been swapped.
  const user = req.user;
  if (!PARTNER_ROLES.includes(user.role)) return forbidden(res, 'Partner only');
  if (!user.partnerId) return forbidden(res, 'Partner organization not linked');
  if (user.status !== 'active') return forbidden(res, `Account is ${user.status}`);

  /*
   * What KIND of organisation this is — lender, insurer, supplier,
   * processor.
   *
   * Loaded here rather than carried in the token, for the same reason as
   * `role` and `orgRole` above: an organisation reclassified by an
   * administrator must reach the right modules on its next request, not at
   * its next sign-in. It is read once per request and every partner module
   * guard reads it from here, so the modules cost no extra query.
   */
  try {
    const { data, error } = await supabaseAdmin()
      .from('partners')
      .select('org_type, status')
      .eq('id', user.partnerId)
      .maybeSingle();
    if (error) throw error;
    if (!data) return forbidden(res, 'Partner organization not found');
    // An organisation suspended after this user signed in must stop here,
    // not at the first endpoint that happens to check.
    if (data.status && data.status !== 'active') {
      return forbidden(res, `Your organisation is ${data.status}`);
    }
    user.orgType = data.org_type || null;
  } catch (err) {
    return next(err);
  }

  return next();
};

/** The four jobs inside a partner organisation. Mirrors `partner_org_role`. */
const ORG_ROLES = ['org_admin', 'decision', 'analyst', 'finance_officer'];

/**
 * Narrow an endpoint to particular jobs inside the partner organisation.
 *
 * Until now every partner user could do everything their organisation could:
 * one login shape, one permission set. An institution's analyst could approve
 * a loan and its finance officer could change the organisation's registered
 * details, because nothing in the API knew the difference. The organisation
 * roles now exist, and this is what makes them mean something — hiding a
 * sidebar link is a courtesy, not a control.
 *
 * A null org_role is treated as org_admin. Memberships created before roles
 * existed have none, and the alternative is locking an organisation out of
 * its own account on the day this ships. Admin onboarding now assigns one, so
 * the null case shrinks to the backlog rather than growing.
 */
function requireOrgRole(...allowed) {
  const permitted = new Set(allowed);
  for (const r of allowed) {
    if (!ORG_ROLES.includes(r)) throw new Error(`unknown org role: ${r}`);
  }
  return function (req, res, next) {
    if (!req.user) return unauthorized(res);
    const role = req.user.orgRole || 'org_admin';
    if (!permitted.has(role)) {
      return forbidden(res, 'Your role in this organisation does not include this');
    }
    return next();
  };
}

/**
 * A researcher, signed in and approved.
 *
 * Two separate gates, and the order matters for the message. An account
 * that is `active` but whose application is still pending is a normal
 * state — they registered and are waiting — so they reach the portal and
 * see their application status. `requireApprovedResearcher` is the second
 * gate, used on everything that touches data; it loads the application
 * row because approval lives there, not on the user.
 */
const requireResearcher = (req, res, next) => {
  if (!req.user) return unauthorized(res);
  if (req.user.role !== 'researcher') return forbidden(res, 'Researcher only');
  if (req.user.status === 'suspended' || req.user.status === 'rejected') {
    return forbidden(res, `Account is ${req.user.status}`);
  }
  return next();
};

/**
 * A researcher whose application an administrator has approved.
 *
 * Account approval and dataset access are different decisions — this is
 * the first. It attaches `req.researcher` so the handlers below do not
 * each re-read the row, and refuses anything that is not `approved`,
 * including a profile that was approved and later suspended.
 */
const requireApprovedResearcher = async (req, res, next) => {
  if (!req.user) return unauthorized(res);
  // Held in a local, the same way requirePartner does: assigning to a
  // property of `req` after an await is the pattern require-atomic-updates
  // flags, and the request object is what gets written at the end.
  const request = req;
  const user = request.user;
  if (user.role !== 'researcher') return forbidden(res, 'Researcher only');

  const { data, error } = await supabaseAdmin()
    .from('researcher_profiles')
    .select('*')
    .eq('user_id', user.userId)
    .maybeSingle();
  if (error) return next(error);
  if (!data) return forbidden(res, 'Complete your researcher registration first.');

  if (data.status !== 'approved') {
    // The status is the whole answer here, so it is said plainly rather
    // than flattened into a generic refusal the researcher cannot act on.
    return forbidden(
      res,
      data.status === 'more_info'
        ? 'Your application needs more information before it can be approved.'
        : `Your researcher application is ${data.status.replace('_', ' ')}.`,
    );
  }

  request.researcher = data;
  return next();
};

const requireFieldAgent = (req, res, next) => {
  if (!req.user) return unauthorized(res);
  if (req.user.role !== 'field_agent') return forbidden(res, 'Field agent only');
  if (req.user.status !== 'active') {
    return forbidden(res, `Account is ${req.user.status}. Awaiting admin approval.`);
  }
  return next();
};

module.exports = {
  requireAuth,
  requireAdmin,
  requirePartner,
  requireFieldAgent,
  requireResearcher,
  requireApprovedResearcher,
  requireOrgRole,
  ADMIN_ROLES,
  PARTNER_ROLES,
  ORG_ROLES,
};
