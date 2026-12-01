'use strict';

/**
 * The rules every partner module obeys.
 *
 * Insurers write policies and claims, suppliers write catalogues and orders,
 * processors write intake and batches. Three different jobs, and the same
 * two questions before any of them touch the database:
 *
 *   1. Is this organisation the right KIND of organisation for this module?
 *      An insurer has no catalogue. A supplier has no claims.
 *
 *   2. Is the farmer or cooperative this row points at one that an
 *      administrator has actually disclosed to them?
 *
 * The second is the one that matters, and it is the reason this file exists
 * rather than each controller checking for itself. Migration 017 gates what
 * a partner can READ. Without the same gate on writes, the modules would be
 * a way around it: post a policy against a guessed farmer id, see whether it
 * is accepted, and you have learned that the farmer exists and which
 * cooperative they belong to — from an endpoint that was only supposed to
 * let you insure your own book.
 *
 * So the check is written once, every module calls it, and `verify-partner-
 * modules.js` asserts that every controller that writes a subject-bearing
 * row goes through it. A guard that one of nine endpoints forgets is not a
 * guard.
 */

const { partnerVisibleIds } = require('../partner-access');

/** Which organisation type owns which module. */
const MODULE_OWNER = Object.freeze({
  policies: 'insurance',
  claims: 'insurance',
  catalogue: 'supplier',
  orders: 'supplier',
  intake: 'processor',
  batches: 'processor',
  lpos: 'processor',
  lpo_payments: 'processor',
});

/**
 * Modules every partner type has.
 *
 * `requireModule` answers "is this your organisation's module", which is
 * the wrong question for reaching a farmer: a supplier chasing a failed
 * delivery and an aggregator chasing a harvest both need it. Kept apart
 * from MODULE_OWNER rather than given a fifth owner value, so the two
 * ideas do not get confused later.
 */
const SHARED_MODULES = Object.freeze(['messages']);

/**
 * An error the central error handler turns into a 403 with this message.
 *
 * Thrown rather than returned so a controller cannot carry on past it by
 * forgetting to check a return value — the failure mode that makes an
 * authorisation helper worse than no helper.
 */
class ModuleAccessError extends Error {
  constructor(message, status = 403) {
    super(message);
    this.name = 'ModuleAccessError';
    this.status = status;
    this.expose = true;
  }
}

/**
 * Refuses the request unless this organisation is the type that owns the
 * module.
 *
 * Express middleware, so it sits in the route table where it can be read
 * next to the route it protects rather than inside the handler.
 */
function requireModule(moduleName) {
  const owner = MODULE_OWNER[moduleName];
  if (!owner) throw new Error(`unknown partner module: ${moduleName}`);

  return function moduleGuard(req, res, next) {
    const orgType = req.user?.orgType;
    if (orgType !== owner) {
      return next(
        new ModuleAccessError(
          `This module is for ${owner.replace('_', ' ')} organisations.`,
        ),
      );
    }
    return next();
  };
}

/**
 * The subject of a row — exactly one farmer or one cooperative — checked
 * against what this partner has been granted.
 *
 * Returns `{ farmer_id, cooperative_id }` ready to spread into an insert,
 * with the one that was not supplied set to null so a partial update cannot
 * leave both populated and trip the database's one-subject constraint with
 * a 500 instead of a 400.
 *
 * Why the same 404 for "no such farmer" and "not disclosed to you": those
 * two answers together are a membership oracle. Distinguishing them would
 * let a partner enumerate the platform's farmers by id, one request at a
 * time, which is the thing the grant system exists to prevent.
 */
async function resolveSubject(sb, { partnerId, farmerId, cooperativeId }) {
  const hasFarmer = Boolean(farmerId);
  const hasCoop = Boolean(cooperativeId);

  if (hasFarmer === hasCoop) {
    throw new ModuleAccessError(
      'Name either a farmer or a cooperative, not both and not neither.',
      400,
    );
  }

  const visible = await partnerVisibleIds(sb, partnerId);

  if (hasFarmer && !visible.farmerIds.has(farmerId)) {
    throw new ModuleAccessError(
      'That farmer has not been disclosed to your organisation. Ask Heabron for the record first.',
      404,
    );
  }
  if (hasCoop && !visible.cooperativeIds.has(cooperativeId)) {
    throw new ModuleAccessError(
      'That cooperative has not been disclosed to your organisation. Ask Heabron for the record first.',
      404,
    );
  }

  return {
    farmer_id: hasFarmer ? farmerId : null,
    cooperative_id: hasCoop ? cooperativeId : null,
  };
}

/**
 * Loads one row belonging to this partner, or throws 404.
 *
 * Every module needs this and every module would otherwise write
 * `.eq('partner_id', partnerId)` by hand — which works right up to the one
 * place it is left out, where a partner can read another organisation's
 * policy by its id. One function, used everywhere, so that line cannot be
 * forgotten.
 */
async function loadOwned(sb, table, id, partnerId, select = '*') {
  const { data, error } = await sb
    .from(table)
    .select(select)
    .eq('id', id)
    .eq('partner_id', partnerId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new ModuleAccessError('Not found.', 404);
  return data;
}

/**
 * Names for the subjects of a set of rows, for display.
 *
 * Two batched lookups rather than a join, because a row points at a farmer
 * OR a cooperative and PostgREST cannot express that as one embed. Returns
 * a plain map so callers stay simple.
 */
async function subjectLabels(sb, rows) {
  const farmerIds = [...new Set(rows.map((r) => r.farmer_id).filter(Boolean))];
  const coopIds = [...new Set(rows.map((r) => r.cooperative_id).filter(Boolean))];
  const labels = new Map();

  if (farmerIds.length) {
    const { data, error } = await sb
      .from('farmers')
      .select('id, full_name, public_id')
      .in('id', farmerIds);
    if (error) throw error;
    for (const f of data || []) {
      labels.set(`farmer:${f.id}`, { kind: 'farmer', name: f.full_name, publicId: f.public_id });
    }
  }
  if (coopIds.length) {
    const { data, error } = await sb
      .from('cooperatives')
      .select('id, name, public_id')
      .in('id', coopIds);
    if (error) throw error;
    for (const c of data || []) {
      labels.set(`cooperative:${c.id}`, { kind: 'cooperative', name: c.name, publicId: c.public_id });
    }
  }

  return labels;
}

/** Attaches `subject` to each row from `subjectLabels`. */
function withSubjects(rows, labels) {
  return (rows || []).map((r) => ({
    ...r,
    subject:
      (r.farmer_id && labels.get(`farmer:${r.farmer_id}`)) ||
      (r.cooperative_id && labels.get(`cooperative:${r.cooperative_id}`)) ||
      null,
  }));
}

module.exports = {
  MODULE_OWNER,
  SHARED_MODULES,
  ModuleAccessError,
  requireModule,
  resolveSubject,
  loadOwned,
  subjectLabels,
  withSubjects,
};
