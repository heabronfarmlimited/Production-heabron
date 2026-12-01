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
const notifications = require('../controllers/notifications.controller');
const profile = require('../controllers/profile.controller');
const uploads = require('../controllers/uploads.controller');
const dataAccess = require('../controllers/dataAccess.controller');
const insurance = require('../controllers/partner.insurance.controller');
const supplier = require('../controllers/partner.supplier.controller');
const processor = require('../controllers/partner.processor.controller');
const lpo = require('../controllers/partner.lpo.controller');
const messages = require('../controllers/partner.messages.controller');
const { requireModule } = require('../services/partner-modules');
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

// Borrower profile tabs (read-only) — seasonal yield and offtake history.
//
// FIELD NOTES ARE NOT HERE, AND MUST NOT BE ADDED BACK.
//
// `/farmers/:farmerId/field-notes` was registered on this router and served
// a field agent's own account of a visit — what the farmer said, what the
// agent suspected, who else was on the plot — to any lender holding that
// farmer in their portfolio. Heabron decided on 29 Nov 2026 that notes are
// internal: the admin router keeps the endpoint, this one does not, and
// `farmerCreditReport` does not read the table at all for a partner.
// `scripts/verify-field-notes-private.js` fails if either comes back.
router.get('/farmers/:farmerId/seasonal-yield', requireParamUuid('farmerId'), asyncHandler(productions.farmerSeasonalYield));
router.get('/farmers/:farmerId/market-access', requireParamUuid('farmerId'), asyncHandler(marketAccess.listByFarmer));

// Financing requests forwarded to this partner only
router.get('/financing-requests', validate(v.listQueries.financing, 'query'), asyncHandler(financing.list));
router.get('/financing-requests/:requestId', requireParamUuid('requestId'), asyncHandler(financing.getById));
router.post('/financing-requests/:requestId/decision', CAN_DECIDE, requireParamUuid('requestId'), validate(v.partnerDecideFinancing), asyncHandler(financing.partnerDecide));

// Notifications
router.get('/notifications', asyncHandler(notifications.list));
router.get('/notifications/unread-count', asyncHandler(notifications.unreadCount));
router.patch('/notifications/:notificationId/read', requireParamUuid('notificationId'), asyncHandler(notifications.markRead));
router.patch('/notifications/read-all', asyncHandler(notifications.markAllRead));

/* ─────────────────────────────── the non-lending partner modules ────────
 *
 * Three organisation types, six modules, one rule: `requireModule` refuses
 * the request unless this organisation is the type that owns the module —
 * an insurer has no catalogue, a supplier has no claims — and every handler
 * that writes a row naming a farmer or cooperative resolves that subject
 * through the grant system first.
 *
 * That second check is the important one. Without it these endpoints would
 * be a way around migration 017: post a policy against a guessed farmer id,
 * see whether it is accepted, and you have learned the farmer exists.
 * `scripts/verify-partner-modules.js` asserts that no subject-bearing
 * handler skips it.
 *
 * The org-role guards are the same four jobs as everywhere else. Writing
 * cover, placing an order and settling a claim are decisions; reading is
 * not; and money figures stay with the roles that already see money.
 */

// Insurance — cover and claims.
const INSURANCE = [requireModule('policies'), ANY_MEMBER];
router.get('/policies', ...INSURANCE, validate(v.listQueries.policies, 'query'), asyncHandler(insurance.listPolicies));
router.post('/policies', requireModule('policies'), CAN_DECIDE, validate(v.createPolicy), asyncHandler(insurance.createPolicy));
router.get('/policies/:policyId', ...INSURANCE, requireParamUuid('policyId'), asyncHandler(insurance.getPolicy));
router.patch('/policies/:policyId', requireModule('policies'), CAN_DECIDE, requireParamUuid('policyId'), validate(v.updatePolicy), asyncHandler(insurance.updatePolicy));

router.get('/claims', requireModule('claims'), ANY_MEMBER, validate(v.listQueries.claims, 'query'), asyncHandler(insurance.listClaims));
router.post('/claims', requireModule('claims'), CAN_DECIDE, validate(v.createClaim), asyncHandler(insurance.createClaim));
// Settling a claim is money leaving the organisation, so it needs a role
// that is trusted with money as well as one trusted with decisions.
router.patch('/claims/:claimId/decision', requireModule('claims'), CAN_SEE_MONEY, requireParamUuid('claimId'), validate(v.decideClaim), asyncHandler(insurance.decideClaim));

// Supplier — catalogue and orders.
router.get('/catalogue', requireModule('catalogue'), ANY_MEMBER, validate(v.listQuery, 'query'), asyncHandler(supplier.listProducts));
router.post('/catalogue', requireModule('catalogue'), CAN_DECIDE, validate(v.createProduct), asyncHandler(supplier.createProduct));
router.patch('/catalogue/:productId', requireModule('catalogue'), CAN_DECIDE, requireParamUuid('productId'), validate(v.updateProduct), asyncHandler(supplier.updateProduct));
router.post('/catalogue/:productId/prices', requireModule('catalogue'), CAN_DECIDE, requireParamUuid('productId'), validate(v.addPrice), asyncHandler(supplier.addPrice));

router.get('/orders', requireModule('orders'), ANY_MEMBER, validate(v.listQueries.orders, 'query'), asyncHandler(supplier.listOrders));
router.post('/orders', requireModule('orders'), CAN_DECIDE, validate(v.createOrder), asyncHandler(supplier.createOrder));
router.get('/orders/:orderId', requireModule('orders'), ANY_MEMBER, requireParamUuid('orderId'), asyncHandler(supplier.getOrder));
router.patch('/orders/:orderId/status', requireModule('orders'), CAN_DECIDE, requireParamUuid('orderId'), validate(v.updateOrderStatus), asyncHandler(supplier.updateOrderStatus));
// Payment is its own endpoint: an order can be paid before dispatch, on the
// doorstep, or weeks after delivery, so it must not be folded into the
// status flow.
router.patch('/orders/:orderId/payment', requireModule('orders'), CAN_DECIDE, requireParamUuid('orderId'), validate(v.updateOrderPayment), asyncHandler(supplier.updateOrderPayment));

// Processor — intake and batches.
router.get('/intake', requireModule('intake'), ANY_MEMBER, validate(v.intakeListQuery, 'query'), asyncHandler(processor.listIntake));
router.post('/intake', requireModule('intake'), CAN_DECIDE, validate(v.createIntake), asyncHandler(processor.createIntake));

router.get('/batches', requireModule('batches'), ANY_MEMBER, validate(v.listQueries.batches, 'query'), asyncHandler(processor.listBatches));
router.post('/batches', requireModule('batches'), CAN_DECIDE, validate(v.createBatch), asyncHandler(processor.createBatch));
router.get('/batches/:batchId', requireModule('batches'), ANY_MEMBER, requireParamUuid('batchId'), asyncHandler(processor.getBatch));
router.patch('/batches/:batchId', requireModule('batches'), CAN_DECIDE, requireParamUuid('batchId'), validate(v.updateBatch), asyncHandler(processor.updateBatch));

// Processor — the LPO, and what hangs off it.
//
// Order matters: /lpos/exposure is declared before /lpos/:lpoId, or Express
// matches "exposure" as a UUID parameter and the route 404s on a param guard
// instead of answering.
router.get('/lpos', requireModule('lpos'), ANY_MEMBER, validate(v.listQueries.lpos, 'query'), asyncHandler(lpo.listLpos));
router.post('/lpos', requireModule('lpos'), CAN_DECIDE, validate(v.createLpo), asyncHandler(lpo.createLpo));
router.get('/lpos/exposure', requireModule('lpos'), ANY_MEMBER, validate(v.lpoExposureQuery, 'query'), asyncHandler(lpo.exposure));
router.get('/lpos/:lpoId', requireModule('lpos'), ANY_MEMBER, requireParamUuid('lpoId'), asyncHandler(lpo.getLpo));
router.patch('/lpos/:lpoId', requireModule('lpos'), CAN_DECIDE, requireParamUuid('lpoId'), validate(v.updateLpo), asyncHandler(lpo.updateLpo));
router.patch('/lpos/:lpoId/status', requireModule('lpos'), CAN_DECIDE, requireParamUuid('lpoId'), validate(v.setLpoStatus), asyncHandler(lpo.setLpoStatus));

// Payments are their own endpoint rather than a field on the order: one
// order takes an advance and then a balance, and folding either into the
// status flow loses the one that is not the latest.
router.get('/lpo-payments', requireModule('lpo_payments'), ANY_MEMBER, validate(v.lpoPaymentListQuery, 'query'), asyncHandler(lpo.listPayments));
router.post('/lpo-payments', requireModule('lpo_payments'), CAN_DECIDE, validate(v.createLpoPayment), asyncHandler(lpo.createPayment));

// Reaching a farmer. Not behind requireModule: a supplier chasing a failed
// delivery and an aggregator chasing a harvest both need it, and the
// message never carries a phone number either way.
router.get('/messages', ANY_MEMBER, validate(v.listQueries.messages, 'query'), asyncHandler(messages.listMessages));
router.post('/messages', CAN_DECIDE, validate(v.createPartnerMessage), asyncHandler(messages.createMessage));
router.patch('/messages/:messageId/close', CAN_DECIDE, requireParamUuid('messageId'), asyncHandler(messages.closeMessage));

module.exports = router;
