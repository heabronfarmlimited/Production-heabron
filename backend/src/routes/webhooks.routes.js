'use strict';

/**
 * Callbacks from payment providers.
 *
 * Unauthenticated by nature — Paystack has no session with us — so the
 * signature is the only thing that makes a request trustworthy, and the
 * handler verifies it against the raw bytes before reading anything. It
 * then asks Paystack directly what happened rather than believing the
 * body it was handed.
 *
 * Mounted outside /api/auth and outside every role guard on purpose. It
 * must also stay out of the rate limiter: Paystack retries a delivery it
 * cannot complete, and throttling those retries loses payments.
 */

const express = require('express');
const asyncHandler = require('../utils/asyncHandler');
const query = require('../controllers/researcher.query.controller');

const router = express.Router();

router.post('/paystack', asyncHandler(query.paystackWebhook));

module.exports = router;
