'use strict';

/**
 * The researcher's own endpoints.
 *
 * Two gates, used deliberately:
 *
 *   requireResearcher          signed in as a researcher. Reaches the
 *                              application form and its status, and
 *                              nothing else.
 *   requireApprovedResearcher  an administrator has approved them. Loads
 *                              the application row onto the request and
 *                              refuses anything short of `approved`.
 *
 * Everything that touches data sits behind the second one — and behind
 * that, the engine re-checks the dataset grant on every preview, run and
 * export. Three layers, because the brief asks for the rule to live in
 * the API and the database rather than in what the interface chooses to
 * show.
 */

const express = require('express');
const { requireAuth, requireResearcher, requireApprovedResearcher } = require('../middleware/auth');
const { validate, requireParamUuid } = require('../middleware/validate');
const asyncHandler = require('../utils/asyncHandler');
const v = require('../validators/domain');
const ctrl = require('../controllers/researcher.controller');
const query = require('../controllers/researcher.query.controller');
const notifications = require('../controllers/notifications.controller');

const router = express.Router();

router.use(requireAuth({ requireActive: false }));

// --- The application itself. Reachable before approval, by design: this
// --- is where a pending or returned researcher reads what happens next.
router.get('/me', requireResearcher, asyncHandler(ctrl.myProfile));
router.put('/application', requireResearcher, validate(v.researcherApplication), asyncHandler(ctrl.saveApplication));

const approved = [requireResearcher, requireApprovedResearcher];

// --- Terms. Accepted once per version, before anything else is useful.
router.get('/terms', ...approved, asyncHandler(ctrl.getTerms));
router.post('/terms/accept', ...approved, asyncHandler(ctrl.acceptTerms));

// --- Catalogue. Browsing is free and exposes no records.
router.get('/datasets', ...approved, validate(v.researchCatalogueQuery, 'query'), asyncHandler(ctrl.listDatasets));
router.get('/datasets/:datasetId', ...approved, requireParamUuid('datasetId'), asyncHandler(ctrl.getDataset));

// --- Projects.
router.get('/projects', ...approved, validate(v.listQuery, 'query'), asyncHandler(ctrl.listProjects));
router.post('/projects', ...approved, validate(v.researchProject), asyncHandler(ctrl.createProject));
router.patch('/projects/:projectId', ...approved, requireParamUuid('projectId'), validate(v.researchProjectUpdate), asyncHandler(ctrl.updateProject));

// --- Asking for access. Free, and grants nothing on its own.
router.get('/access-requests', ...approved, validate(v.listQuery, 'query'), asyncHandler(ctrl.listAccessRequests));
router.post('/access-requests', ...approved, validate(v.dataAccessRequest), asyncHandler(ctrl.createAccessRequest));
router.patch('/access-requests/:requestId/withdraw', ...approved, requireParamUuid('requestId'), asyncHandler(ctrl.withdrawAccessRequest));

// --- Query builder. Preview counts and prices; it charges nothing.
router.get('/queries', ...approved, validate(v.listQueries.researchQueries, 'query'), asyncHandler(query.listQueries));
router.post('/queries/preview', ...approved, validate(v.researchQuerySpec), asyncHandler(query.previewQuery));
router.post('/queries/:queryId/pay', ...approved, requireParamUuid('queryId'), asyncHandler(query.payQuery));
router.post('/queries/:queryId/run', ...approved, requireParamUuid('queryId'), asyncHandler(query.runQuery));
router.get('/queries/:queryId/results', ...approved, requireParamUuid('queryId'), asyncHandler(query.queryResults));
router.get('/queries/:queryId/export', ...approved, requireParamUuid('queryId'), validate(v.researchExportQuery, 'query'), asyncHandler(query.exportQuery));

// --- Exports & downloads. The history of what left the platform.
router.get('/exports', ...approved, validate(v.listQuery, 'query'), asyncHandler(query.listExports));

// --- Billing.
router.get('/invoices', ...approved, validate(v.listQuery, 'query'), asyncHandler(query.listInvoices));
router.post('/invoices/:invoiceId/verify', ...approved, requireParamUuid('invoiceId'), asyncHandler(query.verifyPayment));

// --- Notifications. The shared controller, scoped to the signed-in user
// --- by `user_id` exactly as it is for agents, partners and admins.
// --- Reachable BEFORE approval, deliberately: the decision on the
// --- application is itself one of these notifications.
router.get('/notifications', requireResearcher, validate(v.listQuery, 'query'), asyncHandler(notifications.list));
router.get('/notifications/unread-count', requireResearcher, asyncHandler(notifications.unreadCount));
router.patch('/notifications/:notificationId/read', requireResearcher, requireParamUuid('notificationId'), asyncHandler(notifications.markRead));
router.patch('/notifications/read-all', requireResearcher, asyncHandler(notifications.markAllRead));

// --- Profile & support.
router.get('/support', requireResearcher, asyncHandler(ctrl.supportContact));
router.patch('/profile', requireResearcher, validate(v.researcherProfileUpdate), asyncHandler(ctrl.updateOwnProfile));

module.exports = router;
