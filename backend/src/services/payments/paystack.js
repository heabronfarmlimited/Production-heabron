'use strict';

/**
 * Paystack.
 *
 * MONEY IS IN KOBO
 *
 * Paystack takes and returns the smallest unit. Every amount crossing this
 * boundary is converted here and nowhere else, because a naira figure sent
 * as if it were kobo undercharges by a hundred times and a kobo figure
 * read as naira overstates a receipt by the same. `toKobo`/`fromKobo` are
 * exported so the tests can hold that line directly.
 *
 * THE BROWSER IS NOT A WITNESS
 *
 * A researcher's browser being redirected to a success page proves nothing
 * — it is a URL anyone can open. Nothing in this module trusts the client:
 * `verify` asks Paystack directly, over the server's own key, and the
 * caller compares the amount it reports against the invoice before marking
 * anything paid. The webhook is the same check arriving unprompted.
 *
 * NO KEY MEANS NO PAYMENTS, NOT FAKE ONES
 *
 * With PAYSTACK_SECRET_KEY unset, `configured()` is false and every entry
 * point refuses. The alternative — quietly behaving as though payment
 * succeeded in a non-production environment — is how a deployment with a
 * missing variable ends up giving data away.
 */

const crypto = require('node:crypto');
const axios = require('axios');
const logger = require('../../utils/logger');

const BASE = 'https://api.paystack.co';
const TIMEOUT_MS = Number(process.env.PAYSTACK_TIMEOUT_MS) || 15000;

const secretKey = () => process.env.PAYSTACK_SECRET_KEY || '';

/** Whether this deployment can take money at all. */
function configured() {
  return secretKey().length > 0;
}

/** Naira to kobo. Rounded, because Paystack rejects a fractional kobo. */
function toKobo(naira) {
  const n = Number(naira);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Not an amount: ${naira}`);
  return Math.round(n * 100);
}

/** Kobo back to naira, to two places. */
function fromKobo(kobo) {
  const n = Number(kobo);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n) / 100;
}

function client() {
  if (!configured()) {
    const err = new Error('Payments are not configured on this environment.');
    err.status = 503;
    throw err;
  }
  return axios.create({
    baseURL: BASE,
    timeout: TIMEOUT_MS,
    headers: {
      Authorization: `Bearer ${secretKey()}`,
      'Content-Type': 'application/json',
    },
    // Paystack describes failures in the body with a 4xx, and those are
    // worth reading rather than throwing as transport errors.
    validateStatus: (s) => s >= 200 && s < 500,
  });
}

/**
 * Start a transaction and get the URL to send the researcher to.
 *
 * `reference` is ours, not Paystack's: it is the invoice number, so a
 * callback can always be traced back to exactly one invoice without
 * trusting anything in the query string.
 */
async function initialize({ email, amountNaira, reference, callbackUrl, metadata }) {
  const res = await client().post('/transaction/initialize', {
    email,
    amount: toKobo(amountNaira),
    reference,
    currency: 'NGN',
    callback_url: callbackUrl,
    metadata: metadata || {},
  });

  if (!res.data?.status) {
    const message = res.data?.message || 'Paystack refused to start the transaction.';
    logger.error({ message, reference }, 'paystack initialize failed');
    const err = new Error(message);
    err.status = 502;
    throw err;
  }

  return {
    authorizationUrl: res.data.data.authorization_url,
    accessCode: res.data.data.access_code,
    reference: res.data.data.reference,
  };
}

/**
 * Ask Paystack what actually happened to a reference.
 *
 * Returns a flat verdict rather than Paystack's envelope, so a caller
 * cannot accidentally read `status: true` (the API call worked) as
 * `status: 'success'` (the money arrived). Those are different fields one
 * level apart in the response and conflating them would mark unpaid
 * invoices paid.
 */
async function verify(reference) {
  const res = await client().get(`/transaction/verify/${encodeURIComponent(reference)}`);

  if (!res.data?.status || !res.data?.data) {
    return {
      paid: false,
      reason: res.data?.message || 'Paystack could not confirm that reference.',
      reference,
    };
  }

  const d = res.data.data;
  return {
    paid: d.status === 'success',
    reason: d.status === 'success' ? null : d.gateway_response || d.status,
    reference: d.reference,
    amountNaira: fromKobo(d.amount),
    currency: d.currency,
    paidAt: d.paid_at || d.paidAt || null,
    channel: d.channel || null,
    customerEmail: d.customer?.email || null,
  };
}

/**
 * Whether a webhook body really came from Paystack.
 *
 * HMAC-SHA512 of the raw request bytes with the secret key, compared in
 * constant time. `timingSafeEqual` throws on a length mismatch, so the
 * lengths are checked first — and the whole thing returns false rather
 * than throwing, because a malformed signature is an unauthenticated
 * request, not a server error.
 */
function verifySignature(rawBody, signature) {
  if (!configured() || !rawBody || !signature) return false;
  const expected = crypto.createHmac('sha512', secretKey()).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(signature), 'utf8');
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

module.exports = {
  configured,
  toKobo,
  fromKobo,
  initialize,
  verify,
  verifySignature,
};
