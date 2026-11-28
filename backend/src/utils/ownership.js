'use strict';

const logger = require('./logger');
const { partnerCanSee } = require('../services/partner-access');
const { ADMIN_ROLES, PARTNER_ROLES } = require('../middleware/auth');

/**
 * Row-level ownership checks.
 *
 * FIXED — `assertFarmerAccess` was copy-pasted into productions,
 * marketAccess and fieldNotes with three slightly different `select` lists,
 * and several endpoints that needed the same check had none at all
 * (see AUDIT_BACKEND.md: farmers.getCreditScore, cooperatives.listFarmers).
 * One implementation, used everywhere, so a new endpoint cannot forget it.
 *
 * Returns `{ error: 'not_found' | 'forbidden' | 'lookup_failed' }` or
 * `{ farmer }` / `{ cooperative }`. Callers map the code to a response.
 */

const BASE_FARMER_COLUMNS = 'id, full_name, created_by_agent_id, cooperative_id';

async function assertFarmerAccess(sb, farmerId, user, columns = BASE_FARMER_COLUMNS) {
  if (!farmerId) return { error: 'not_found' };
  const { data: farmer, error } = await sb.from('farmers').select(columns).eq('id', farmerId).maybeSingle();
  if (error) {
    // Previously discarded: a transient error read as "farmer not found",
    // so the agent was told their own farmer did not exist.
    logger.error({ err: error.message, code: error.code, farmerId }, 'farmer ownership lookup failed');
    return { error: 'lookup_failed' };
  }
  if (!farmer) return { error: 'not_found' };
  if (user.role === 'field_agent' && farmer.created_by_agent_id !== user.userId) {
    return { error: 'forbidden' };
  }
  return { farmer };
}

const BASE_COOP_COLUMNS = 'id, name, created_by_agent_id';

async function assertCooperativeAccess(sb, cooperativeId, user, columns = BASE_COOP_COLUMNS) {
  if (!cooperativeId) return { error: 'not_found' };
  const { data: cooperative, error } = await sb
    .from('cooperatives')
    .select(columns)
    .eq('id', cooperativeId)
    .maybeSingle();
  if (error) {
    logger.error({ err: error.message, code: error.code, cooperativeId }, 'cooperative ownership lookup failed');
    return { error: 'lookup_failed' };
  }
  if (!cooperative) return { error: 'not_found' };
  if (user.role === 'field_agent' && cooperative.created_by_agent_id !== user.userId) {
    return { error: 'forbidden' };
  }
  return { cooperative };
}

/**
 * Whether a partner may read one record's full file.
 *
 * Delegates to services/partner-access, which is the single definition of a
 * partner's scope: records an administrator has granted them, plus records
 * they are financing. This file used to carry a third, narrower copy of that
 * logic, and the three disagreed — the browse list showed one set, search
 * showed another, and the credit report a third.
 *
 * ONE RULE CHANGED HERE, DELIBERATELY.
 *
 * `partnerMaySeeFarmer` used to return true for ANY farmer belonging to a
 * cooperative the partner could see. So a lender with a single
 * cooperative-level loan could pull the complete credit file — score,
 * repayment history, farm location, production record — of every member of
 * that cooperative, including members the administrator never disclosed and
 * members whose consent does not permit third-party sharing.
 *
 * Cooperative visibility no longer cascades to its members. A member is
 * visible when they were granted or when they are the named borrower. The
 * cooperative credit report still carries its member summary, because that
 * is the cooperative's own aggregate standing and is what a lender assessing
 * a cooperative loan actually needs.
 */
async function partnerMaySeeFarmer(sb, partnerId, farmerId) {
  return partnerCanSee(sb, partnerId, 'farmer', farmerId);
}

/** True when this partner may read the given cooperative's credit file. */
async function partnerMaySeeCooperative(sb, partnerId, cooperativeId) {
  return partnerCanSee(sb, partnerId, 'cooperative', cooperativeId);
}

const isAdmin = (user) => ADMIN_ROLES.includes(user?.role);
const isPartner = (user) => PARTNER_ROLES.includes(user?.role);

module.exports = {
  assertFarmerAccess,
  assertCooperativeAccess,
  partnerMaySeeFarmer,
  partnerMaySeeCooperative,
  isAdmin,
  isPartner,
};
