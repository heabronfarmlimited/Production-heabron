'use strict';

const express = require('express');
const asyncHandler = require('../utils/asyncHandler');
const { requireAuth, requirePartner, requireOrgRole } = require('../middleware/auth');
const { validate, requireParamUuid } = require('../middleware/validate');
const v = require('../validators/domain');

const dashboard = require('../controllers/dashboard.controller');
const partner = require('../controllers/partner.controller');
const credit = require('../controllers/credit.controller');
const financing = require('../controllers/financing.controller');
const productions = require('../controllers/productions.controller');
const marketAccess = require('../controllers/marketAccess.controller');
const fieldNotes = require('../controllers/fieldNotes.controller');
const notifications = require('../controllers/notifications.controller');
const profile = require('../controllers/profile.controller');
const uploads = require('../controllers/uploads.controller');
const dataAccess = require('../controllers/dataAccess.controller');
const { imageUpload } = require('../middleware/upload');

const router = express.Router();
router.use(requireAuth(), requirePartner);

/**
 * The four jobs inside a partner organisation, as route guards.
 *
 * Everything below is additionally scoped to the records this organisation
 * has been granted — see services/partner-access. These guards are the second
 * question: not "may this organisation see it" but "is this the person in the
 * organisation whose job it is".
 *
 *   ANY_MEMBER      everyone signed in under the organisation
 *   CAN_DECIDE      answer a financing application, ask Heabron for records
 *   CAN_SEE_MONEY   disbursement, repayment and settlement figures
 *   ADMIN_ONLY      the organisation's own registered details
 */
const ANY_MEMBER = requireOrgRole('org_admin', 'decision', 'analyst', 'finance_officer');
const CAN_DECIDE = requireOrgRole('org_admin', 'decision');
const CAN_SEE_MONEY = requireOrgRole('org_admin', 'decision', 'finance_officer');
const ADMIN_ONLY = requireOrgRole('org_admin');

router.get('/dashboard', asyncHandler(dashboard.partnerDashboard));
router.patch('/profile', validate(v.updateProfile), asyncHandler(profile.updateProfile));
router.delete('/profile', asyncHandler(profile.deleteAccount));

// Partner organisation — view + self-edit (in case admin made a mistake at
// onboarding). Email is NOT editable here (it is the login identity).
router.get('/organization', asyncHandler(partner.getMyOrganization));
router.get('/team', ANY_MEMBER, asyncHandler(partner.listTeam));
router.patch('/organization', ADMIN_ONLY, validate(v.updatePartnerSelf), asyncHandler(partner.updateMyOrganization));

// Logo / image upload for the partner's own organisation
router.post('/uploads/:kind', imageUpload.single('file'), asyncHandler(uploads.uploadGeneric));

// Borrower search + portfolio + watchlist — all SCOPED to the partner's
// forwarded data only (enforced in partner.controller.js).
/**
 * Asking for access.
 *
 * A partner browses nothing by default, so this is how they get records:
 * state what they need and why, and an administrator answers with a named
 * list. See controllers/dataAccess.
 */
router.post('/data-requests', CAN_DECIDE, validate(v.createDataRequest), asyncHandler(dataAccess.createRequest));
router.get('/data-requests', asyncHandler(dataAccess.listMyRequests));

router.get('/search', asyncHandler(partner.search));
router.get('/portfolio', CAN_SEE_MONEY, asyncHandler(partner.portfolio));
router.get('/watchlist', asyncHandler(partner.watchlist));

// Granted records only. These used to return the whole platform — every
// cooperative and every farmer on it — to any signed-in partner user. They
// now return what this organisation has been granted plus what it is
// financing, and nothing else. See services/partner-access.
router.get('/field-agents', asyncHandler(partner.fieldAgents));
router.get('/cooperatives', asyncHandler(partner.browseCooperatives));
router.get('/cooperatives/:cooperativeId/farmers', requireParamUuid('cooperativeId'), asyncHandler(partner.browseCooperativeFarmers));
router.get('/farmers', asyncHandler(partner.browseFarmers));

// Credit reports — partner-scoped (enforced in credit.controller.js).
router.get('/credit/farmers/:farmerId/report', requireParamUuid('farmerId'), asyncHandler(credit.farmerCreditReport));
router.get('/credit/cooperatives/:cooperativeId/report', requireParamUuid('cooperativeId'), asyncHandler(credit.cooperativeCreditReport));

// Borrower profile tabs (read-only) — seasonal yield, offtake history, field notes.
router.get('/farmers/:farmerId/seasonal-yield', requireParamUuid('farmerId'), asyncHandler(productions.farmerSeasonalYield));
router.get('/farmers/:farmerId/market-access', requireParamUuid('farmerId'), asyncHandler(marketAccess.listByFarmer));
router.get('/farmers/:farmerId/field-notes', requireParamUuid('farmerId'), asyncHandler(fieldNotes.listByFarmer));

// Financing requests forwarded to this partner only
router.get('/financing-requests', validate(v.listQueries.financing, 'query'), asyncHandler(financing.list));
router.get('/financing-requests/:requestId', requireParamUuid('requestId'), asyncHandler(financing.getById));
router.post('/financing-requests/:requestId/decision', CAN_DECIDE, requireParamUuid('requestId'), validate(v.partnerDecideFinancing), asyncHandler(financing.partnerDecide));

// Notifications
router.get('/notifications', asyncHandler(notifications.list));
router.get('/notifications/unread-count', asyncHandler(notifications.unreadCount));
router.patch('/notifications/:notificationId/read', requireParamUuid('notificationId'), asyncHandler(notifications.markRead));
router.patch('/notifications/read-all', asyncHandler(notifications.markAllRead));

module.exports = router;
