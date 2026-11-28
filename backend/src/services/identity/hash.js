'use strict';

/**
 * Keyed hashing for national identity numbers.
 *
 * WHY A HASH AND NOT THE NUMBER
 *
 * A BVN cannot be verified against a live bank registry here, so the only
 * check available is "has this number been used before?". Making that check
 * does not require storing the number in a comparable form — a keyed hash
 * compares just as well and cannot be read back.
 *
 * WHY THE KEY MATTERS MORE THAN USUAL
 *
 * A BVN is exactly 11 digits and a NIN is exactly 11 digits. The entire
 * search space is 10^11 values, which a plain SHA-256 column surrenders in
 * minutes on commodity hardware — anyone with a copy of the table could
 * recover every farmer's BVN. HMAC with a secret the database never sees
 * removes that: without the pepper the hashes are not reversible at all.
 *
 * So the pepper lives only in the environment, and a deployment missing it is
 * refused at boot (see config/index.js) rather than running with duplicate
 * detection quietly switched off.
 */

const crypto = require('node:crypto');

const config = require('../../config');

/** BVN and NIN are both exactly 11 digits in Nigeria. */
const IDENTITY_DIGITS = 11;

/**
 * Reduces an entered value to the digits an agent meant to type.
 *
 * Agents type into a phone in a field. Spaces, dashes and a stray leading
 * apostrophe from a spreadsheet paste are all common, and `"221 345 678 90"`
 * must collide with `"22134567890"` or the duplicate check is trivially
 * defeated by a space.
 *
 * Returns null when nothing usable remains, so "not provided" stays distinct
 * from "provided and empty".
 */
function normaliseIdentity(value) {
  if (value === null || value === undefined) return null;
  const digits = String(value).replace(/\D+/g, '');
  return digits.length > 0 ? digits : null;
}

/** Is this a plausible BVN/NIN? Format only; nothing here proves it is real. */
function isWellFormedIdentity(value) {
  const digits = normaliseIdentity(value);
  return digits !== null && digits.length === IDENTITY_DIGITS;
}

/**
 * The pepper, or a thrown error.
 *
 * Deliberately not defaulted. A fallback value would make every deployment
 * that forgot to set it share one key, and — worse — a deployment that set it
 * LATER would find none of its existing hashes matched, so duplicates would
 * stop being detected with no error anywhere. Failing here is the only
 * outcome that cannot be mistaken for working.
 */
function pepper() {
  const value = config.identity && config.identity.hashPepper;
  if (!value) {
    throw new Error(
      'IDENTITY_HASH_PEPPER is not set. BVN and NIN duplicate detection ' +
        'cannot run without it, and running without it would silently admit ' +
        'duplicate identities. Set it in the environment (e.g. `openssl rand ' +
        '-base64 48`) and redeploy. Changing it later invalidates every ' +
        'stored hash — see scripts/backfill-identity-hashes.js.'
    );
  }
  return value;
}

/**
 * HMAC-SHA256 of a normalised identity number.
 *
 * Returns null when there is no number, which is the common case: most
 * farmers are recorded without a BVN, and null must stay null so the partial
 * unique index lets many such rows coexist.
 *
 * @param {string|null|undefined} value raw as entered
 * @returns {string|null} hex digest, or null when nothing was provided
 */
function hashIdentity(value) {
  const digits = normaliseIdentity(value);
  if (digits === null) return null;
  return crypto.createHmac('sha256', pepper()).update(digits).digest('hex');
}

/** True when the pepper is configured, for a health check that must not throw. */
function isHashingAvailable() {
  return Boolean(config.identity && config.identity.hashPepper);
}

module.exports = {
  IDENTITY_DIGITS,
  normaliseIdentity,
  isWellFormedIdentity,
  hashIdentity,
  isHashingAvailable,
};
