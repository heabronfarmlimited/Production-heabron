'use strict';

const express = require('express');
const asyncHandler = require('../utils/asyncHandler');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { validate, requireParamUuid } = require('../middleware/validate');
const { imageUpload } = require('../middleware/upload');
const v = require('../validators/domain');

const dashboard = require('../controllers/dashboard.controller');
const agents = require('../controllers/admin.agents.controller');
const consent = require('../controllers/consent.controller');
const creditReport = require('../controllers/creditReport.controller');
const partners = require('../controllers/admin.partners.controller');
const cooperatives = require('../controllers/cooperatives.controller');
const farmers = require('../controllers/farmers.controller');
const deliveries = require('../controllers/deliveries.controller');
const financing = require('../controllers/financing.controller');
const repayments = require('../controllers/repayments.controller');
const credit = require('../controllers/credit.controller');
const productions = require('../controllers/productions.controller');
const marketAccess = require('../controllers/marketAccess.controller');
const fieldNotes = require('../controllers/fieldNotes.controller');
const changeRequests = require('../controllers/changeRequests.controller');
const benchmarks = require('../controllers/benchmarks.controller');
const adminWallet = require('../controllers/admin.wallet.controller');
const activity = require('../controllers/activity.controller');
const settings = require('../controllers/settings.controller');
const dataAccess = require('../controllers/dataAccess.controller');
const duplicates = require('../controllers/duplicates.controller');
const notifications = require('../controllers/notifications.controller');
const uploads = require('../controllers/uploads.controller');
const profile = require('../controllers/profile.controller');

const router = express.Router();
router.use(requireAuth(), requireAdmin);

// --- Dashboard / analytics ---
router.get('/dashboard', asyncHandler(dashboard.adminDashboard));

// --- Profile ---
router.patch('/profile', validate(v.updateProfile), asyncHandler(profile.updateProfile));

// --- Agent applications + agents ---
router.get('/agent-applications', validate(v.listQueries.agentApplications, 'query'), asyncHandler(agents.listApplications));
router.get('/agent-applications/:applicationId', requireParamUuid('applicationId'), asyncHandler(agents.getApplication));
router.post('/agent-applications/:applicationId/decision', requireParamUuid('applicationId'), validate(v.decideAgentApplication), asyncHandler(agents.decideApplication));
router.get('/agents', validate(v.listQueries.agents, 'query'), asyncHandler(agents.listAgents));
router.get('/agents/:agentId', requireParamUuid('agentId'), asyncHandler(agents.getAgent));
router.post('/agents/:agentId/suspend', requireParamUuid('agentId'), validate(v.suspendAgent), asyncHandler(agents.suspendAgent));
router.post('/agents/:agentId/reactivate', requireParamUuid('agentId'), asyncHandler(agents.reactivateAgent));

// --- Partners (lenders/investors) — admin-controlled onboarding only ---
router.get('/partners', validate(v.listQueries.partners, 'query'), asyncHandler(partners.listPartners));
router.post('/partners', validate(v.createPartner), asyncHandler(partners.createPartner));
router.get('/partners/:partnerId', requireParamUuid('partnerId'), asyncHandler(partners.getPartner));
router.get('/partners/:partnerId/team', requireParamUuid('partnerId'), asyncHandler(partners.listPartnerTeam));
router.patch('/partners/:partnerId', requireParamUuid('partnerId'), validate(v.updatePartner), asyncHandler(partners.updatePartner));
router.post('/partners/:partnerId/suspend', requireParamUuid('partnerId'), asyncHandler(partners.suspendPartner));
router.post('/partners/:partnerId/reactivate', requireParamUuid('partnerId'), asyncHandler(partners.reactivatePartner));
router.post('/partners/:partnerId/reset-password', requireParamUuid('partnerId'), asyncHandler(partners.resetPartnerPassword));

// --- Cooperatives ---
router.get('/cooperatives', validate(v.listQuery, 'query'), asyncHandler(cooperatives.list));
router.get('/cooperatives/:cooperativeId', requireParamUuid('cooperativeId'), asyncHandler(cooperatives.getById));
router.patch('/cooperatives/:cooperativeId', requireParamUuid('cooperativeId'), validate(v.updateCooperative), asyncHandler(cooperatives.update));
router.delete('/cooperatives/:cooperativeId', requireParamUuid('cooperativeId'), asyncHandler(cooperatives.remove));

// --- Farmers ---
router.get('/farmers', validate(v.listQuery, 'query'), asyncHandler(farmers.list));
router.get('/farmers/:farmerId', requireParamUuid('farmerId'), asyncHandler(farmers.getById));
router.patch('/farmers/:farmerId', requireParamUuid('farmerId'), validate(v.updateFarmer), asyncHandler(farmers.update));
router.delete('/farmers/:farmerId', requireParamUuid('farmerId'), asyncHandler(farmers.remove));
router.get('/farmers/:farmerId/financing-history', requireParamUuid('farmerId'), asyncHandler(farmers.getFinancingHistory));
router.get('/farmers/:farmerId/seasonal-yield', requireParamUuid('farmerId'), asyncHandler(productions.farmerSeasonalYield));
router.get('/farmers/:farmerId/market-access', requireParamUuid('farmerId'), asyncHandler(marketAccess.listByFarmer));
router.get('/farmers/:farmerId/field-notes', requireParamUuid('farmerId'), asyncHandler(fieldNotes.listByFarmer));
router.post('/farmers/:farmerId/map-farm', requireParamUuid('farmerId'), validate(v.mapFarm), asyncHandler(farmers.mapFarm));

// --- Seasonal yield / productions + verification ---
router.get('/productions', validate(v.listQueries.productions, 'query'), asyncHandler(productions.list));
router.get('/productions/:productionId', requireParamUuid('productionId'), asyncHandler(productions.getById));
router.patch('/productions/:productionId', requireParamUuid('productionId'), validate(v.updateProduction), asyncHandler(productions.update));
router.post('/productions/:productionId/verify', requireParamUuid('productionId'), validate(v.verifyProduction), asyncHandler(productions.verify));
router.get('/cooperatives/:cooperativeId/yield-volume', requireParamUuid('cooperativeId'), asyncHandler(productions.cooperativeYieldVolume));

// --- Pending changes (review + decide) ---
router.get('/change-requests', validate(v.listQueries.changeRequests, 'query'), asyncHandler(changeRequests.list));
router.get('/change-requests/:changeRequestId', requireParamUuid('changeRequestId'), asyncHandler(changeRequests.getById));
router.post('/change-requests/:changeRequestId/decision', requireParamUuid('changeRequestId'), validate(v.decideChangeRequest), asyncHandler(changeRequests.decide));

// --- Deliveries ---
router.get('/deliveries', validate(v.listQuery, 'query'), asyncHandler(deliveries.list));

// --- Financing ---
router.get('/financing-requests', validate(v.listQueries.financing, 'query'), asyncHandler(financing.list));
router.get('/financing-requests/:requestId', requireParamUuid('requestId'), asyncHandler(financing.getById));
router.post('/financing-requests/:requestId/decision', requireParamUuid('requestId'), validate(v.adminDecideFinancing), asyncHandler(financing.adminDecide));

// --- Repayments ---
router.get('/repayments', validate(v.listQuery, 'query'), asyncHandler(repayments.list));
router.get('/repayments/:repaymentId', requireParamUuid('repaymentId'), asyncHandler(repayments.getById));
router.post('/repayments/:repaymentId/void', requireParamUuid('repaymentId'), validate(v.voidRepayment), asyncHandler(repayments.voidRepayment));

// --- Credit scoring ---
// The model in force, and how many stored scores predate it. The formula
// is reported from the code that implements it, never retyped.
router.get('/credit/model', asyncHandler(credit.creditModel));
// Re-scoring is batched: one bounded slice per call, repeated until
// `remaining` is zero. A single sweep would be killed by the function
// timeout part-way through, with no record of where it stopped.
router.post('/credit/model/recalculate-farmers', asyncHandler(credit.recalcStaleFarmers));
router.post('/credit/model/recalculate-cooperatives', asyncHandler(credit.recalcStaleCooperatives));
router.get('/credit/farmers', validate(v.listQuery, 'query'), asyncHandler(credit.listFarmerScores));
router.get('/credit/farmers/:farmerId', requireParamUuid('farmerId'), asyncHandler(credit.getFarmerScore));
router.post('/credit/farmers/:farmerId/recalculate', requireParamUuid('farmerId'), asyncHandler(credit.recalcFarmer));
router.get('/credit/farmers/:farmerId/report', requireParamUuid('farmerId'), asyncHandler(credit.farmerCreditReport));
router.get('/credit/cooperatives', validate(v.listQuery, 'query'), asyncHandler(credit.listCooperativeScores));
router.get('/credit/cooperatives/:cooperativeId', requireParamUuid('cooperativeId'), asyncHandler(credit.getCooperativeScore));
router.post('/credit/cooperatives/:cooperativeId/recalculate', requireParamUuid('cooperativeId'), asyncHandler(credit.recalcCooperative));
router.get('/credit/cooperatives/:cooperativeId/report', requireParamUuid('cooperativeId'), asyncHandler(credit.cooperativeCreditReport));

// --- Benchmarks ---
router.get('/benchmarks', validate(v.listQuery, 'query'), asyncHandler(benchmarks.list));
// FIXED — this POST had NO validator. Every farmer's yield score divides by
// `benchmark_yield_tonnes_per_hectare`, so an unvalidated write here silently
// zeroed the production score of every farmer growing that crop in that state.
router.post('/benchmarks', validate(v.upsertBenchmark), asyncHandler(benchmarks.upsert));

// --- Wallet / settlements / manual payment flow ---
router.get('/wallets', validate(v.listQuery, 'query'), asyncHandler(adminWallet.listAllWallets));
router.get('/settlements', validate(v.listQueries.settlements, 'query'), asyncHandler(adminWallet.listSettlements));
router.post('/settlements/:settlementId/decision', requireParamUuid('settlementId'), validate(v.decideSettlement), asyncHandler(adminWallet.decideSettlement));
// NEW — admin records a manual transfer of cash to a field agent with receipt proof
router.post('/disbursements', validate(v.recordAgentDisbursement), asyncHandler(adminWallet.recordAgentDisbursement));
router.get('/transactions', validate(v.listQuery, 'query'), asyncHandler(adminWallet.listAllTransactions));
// NEW — field-agent purchase proofs: list + confirm/reject
router.get('/cash-purchases', validate(v.listQueries.transactions, 'query'), asyncHandler(adminWallet.listCashPurchases));
router.post('/cash-purchases/:transactionId/confirm', requireParamUuid('transactionId'), validate(v.confirmCashPurchase), asyncHandler(adminWallet.confirmCashPurchase));

// --- Activity logs ---
/**
 * Audit. `activity-logs` is kept at its existing path so nothing that links
 * to it breaks; the login feed and the per-user history are new.
 */
router.get('/activity-logs', validate(v.auditLogQuery, 'query'), asyncHandler(activity.list));
router.get('/audit/logins', validate(v.auditLogQuery, 'query'), asyncHandler(activity.logins));
router.get('/audit/users/:publicId', asyncHandler(activity.userHistory));

/**
 * The numbers behind the loan limit.
 *
 * Seeded by migration 016 and read by the loan-limit service on every
 * calculation, with no way to change them but an SQL console. Three figures
 * that decide how much every farmer may borrow were constants that happened
 * to live in a table.
 */
router.get('/settings/loan-limits', asyncHandler(settings.getLoanSettings));
router.patch('/settings/loan-limits', validate(v.updateLoanSettings), asyncHandler(settings.updateLoanSettings));
router.put('/settings/input-costs', validate(v.upsertInputCost), asyncHandler(settings.upsertInputCost));

// --- Notifications (admin's own) ---
router.get('/notifications', asyncHandler(notifications.list));
router.get('/notifications/unread-count', asyncHandler(notifications.unreadCount));
router.patch('/notifications/:notificationId/read', requireParamUuid('notificationId'), asyncHandler(notifications.markRead));
router.patch('/notifications/read-all', asyncHandler(notifications.markAllRead));

// --- Uploads (partner logos, receipt images, proof images, etc.) ---
router.post('/uploads/:kind', imageUpload.single('file'), asyncHandler(uploads.uploadGeneric));

// --- PDF export data (admin can pull any agent / farmer / coop) ---
router.get('/exports/agent', validate(v.listQuery, 'query'), asyncHandler(dashboard.agentExport));
router.get('/exports/farmer/:farmerId', requireParamUuid('farmerId'), asyncHandler(dashboard.farmerExport));
router.get('/exports/cooperative/:cooperativeId', requireParamUuid('cooperativeId'), asyncHandler(dashboard.cooperativeExport));

// --- Credit reports ---
router.get('/farmers/:farmerId/credit-report', requireParamUuid('farmerId'), asyncHandler(creditReport.farmerCreditReport));
router.get('/cooperatives/:cooperativeId/credit-report', requireParamUuid('cooperativeId'), asyncHandler(creditReport.cooperativeCreditReport));

// --- Data consent ---
/**
 * The duplicate queue. A refused BVN is a finding, not just an error the
 * agent saw — two farmers sharing an identity number is either a typo or
 * one person registering twice, and this is where that is decided.
 */
router.get('/duplicates', validate(v.listQueries.duplicates, 'query'), asyncHandler(duplicates.list));
router.get('/duplicates/:flagId', requireParamUuid('flagId'), asyncHandler(duplicates.detail));
router.post(
  '/duplicates/:flagId/resolve',
  requireParamUuid('flagId'),
  validate(v.resolveDuplicate),
  asyncHandler(duplicates.resolve)
);

/**
 * Partner data access.
 *
 * Disclosure is a list of named records, not a switch. `/candidates` shows
 * what matches a request AND what may lawfully be disclosed, including the
 * records that cannot be and why — an administrator who is not shown the
 * exclusions cannot tell a short list from a filtered one.
 */
router.get('/data-requests', validate(v.listQueries.dataRequests, 'query'), asyncHandler(dataAccess.listRequests));
router.get(
  '/data-requests/:requestId/candidates',
  requireParamUuid('requestId'),
  asyncHandler(dataAccess.requestCandidates)
);
router.post(
  '/data-requests/:requestId/decision',
  requireParamUuid('requestId'),
  validate(v.decideDataRequest),
  asyncHandler(dataAccess.decideRequest)
);
router.get('/partners/:partnerId/grants', requireParamUuid('partnerId'), asyncHandler(dataAccess.listGrants));
router.post(
  '/partners/:partnerId/grants',
  requireParamUuid('partnerId'),
  validate(v.createGrants),
  asyncHandler(dataAccess.createGrants)
);
router.delete(
  '/partners/:partnerId/grants',
  requireParamUuid('partnerId'),
  validate(v.revokeGrants),
  asyncHandler(dataAccess.revokeGrants)
);

router.get('/consent', validate(v.listQueries.consent, 'query'), asyncHandler(consent.listConsent));
router.get('/consent/:consentId', requireParamUuid('consentId'), asyncHandler(consent.getConsent));
router.post('/consent/:consentId/withdraw', requireParamUuid('consentId'), validate(v.withdrawConsent), asyncHandler(consent.withdrawConsent));

/* ── Researcher portal ─────────────────────────────────────────────
 *
 * Account approval and dataset access are separate decisions, so they
 * are separate endpoints. Approving an application grants no data.
 */
const research = require('../controllers/admin.research.controller');

router.get('/research/summary', asyncHandler(research.researchSummary));
router.get('/research/settings', asyncHandler(research.getResearchSettings));
router.patch('/research/settings', validate(v.researchSettingsUpdate), asyncHandler(research.updateResearchSettings));

// Who may use the portal at all.
router.get('/research/applications', validate(v.listQueries.researchApplications, 'query'), asyncHandler(research.listApplications));
router.get('/research/applications/:researcherId', requireParamUuid('researcherId'), asyncHandler(research.getApplication));
router.patch('/research/applications/:researcherId/decision', requireParamUuid('researcherId'), validate(v.researcherDecision), asyncHandler(research.decideApplication));

// What they may touch. The decision and the grants it produces are one
// action from the reviewer's side, so they are one endpoint.
router.get('/research/access-requests', validate(v.listQueries.researchAccessRequests, 'query'), asyncHandler(research.listAccessRequests));
router.patch('/research/access-requests/:requestId/decision', requireParamUuid('requestId'), validate(v.accessRequestDecision), asyncHandler(research.decideAccessRequest));
router.get('/research/grants', validate(v.listQueries.researchGrants, 'query'), asyncHandler(research.listGrants));
router.patch('/research/grants/:grantId/revoke', requireParamUuid('grantId'), validate(v.revokeGrantBody), asyncHandler(research.revokeGrant));

// The catalogue. Structure comes from code; prose and policy from here.
router.get('/research/datasets', asyncHandler(research.listAdminDatasets));
router.post('/research/datasets/sync', asyncHandler(research.syncCatalogue));
router.patch('/research/datasets/:datasetId', requireParamUuid('datasetId'), validate(v.researchDatasetUpdate), asyncHandler(research.updateDataset));

router.get('/research/terms', asyncHandler(research.listTerms));
router.post('/research/terms', validate(v.researchTermsPublish), asyncHandler(research.publishTerms));

// Monitoring and money.
router.get('/research/queries', validate(v.listQueries.researchQueries, 'query'), asyncHandler(research.listAllQueries));
router.get('/research/invoices', validate(v.listQueries.researchInvoices, 'query'), asyncHandler(research.listAllInvoices));
router.post('/research/invoices/:invoiceId/recheck', requireParamUuid('invoiceId'), asyncHandler(research.recheckInvoice));
router.patch('/research/invoices/:invoiceId/institutional', requireParamUuid('invoiceId'), validate(v.settleInstitutionalBody), asyncHandler(research.settleInstitutional));

module.exports = router;
