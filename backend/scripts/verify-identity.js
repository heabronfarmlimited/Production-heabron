#!/usr/bin/env node
'use strict';

/**
 * One BVN, one person — pinned.
 *
 * Run: node scripts/verify-identity.js
 *
 * The protection here has three layers and each can fail silently:
 *
 *   the hash    — if it ever returns null, or stops being keyed, duplicates
 *                 become invisible rather than throwing;
 *   the gate    — if the controller stops calling it, the index still blocks
 *                 but the agent gets an unreadable error and nothing reaches
 *                 the Data quality queue;
 *   the index   — verified separately against a real Postgres, because a
 *                 partial unique index cannot be tested from Node.
 *
 * So the hash is tested directly, and the controller is asserted against its
 * own source: a test that only exercised the service would keep passing if
 * the call site were deleted, which is exactly the failure that matters.
 */

process.env.IDENTITY_HASH_PEPPER = process.env.IDENTITY_HASH_PEPPER || 'test-pepper-for-verification-only';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const {
  normaliseIdentity,
  isWellFormedIdentity,
  hashIdentity,
  isHashingAvailable,
} = require(path.join(ROOT, 'src/services/identity/hash.js'));
const {
  identityHashColumns,
  identityConflictFromError,
  conflictMessage,
  FIELDS,
} = require(path.join(ROOT, 'src/services/identity/duplicates.js'));

// ───────────────────────────────────────────── the hash

test('spacing and punctuation cannot defeat the check', () => {
  // An agent typing on a phone produces all of these for one number. If any
  // hashed differently, the duplicate gate would be bypassed by a space.
  const forms = ['22134567890', '221 345 678 90', '221-345-678-90', ' 22134567890 ', "'22134567890"];
  const hashes = new Set(forms.map(hashIdentity));
  assert.equal(hashes.size, 1, 'every spelling of one number must hash alike');
});

test('different numbers hash differently', () => {
  assert.notEqual(hashIdentity('22134567890'), hashIdentity('22134567891'));
});

test('absent stays absent — null, not a hash of empty', () => {
  // The partial unique index ignores NULL, which is what lets the many
  // farmers recorded without a BVN coexist. A hash of "" would be one shared
  // value and the second such farmer would be refused.
  for (const empty of [null, undefined, '', '   ', '--', 'abc']) {
    assert.equal(hashIdentity(empty), null, `${JSON.stringify(empty)} must hash to null`);
  }
});

test('the hash is keyed, not a bare digest', () => {
  // A plain SHA-256 of an 11-digit number is reversible by brute force in
  // minutes. If the pepper stopped being mixed in, this would match.
  const crypto = require('node:crypto');
  const bare = crypto.createHash('sha256').update('22134567890').digest('hex');
  assert.notEqual(hashIdentity('22134567890'), bare);
});

test('changing the pepper changes every hash', () => {
  const before = hashIdentity('22134567890');
  const original = process.env.IDENTITY_HASH_PEPPER;
  delete require.cache[require.resolve(path.join(ROOT, 'src/config/index.js'))];
  delete require.cache[require.resolve(path.join(ROOT, 'src/services/identity/hash.js'))];
  process.env.IDENTITY_HASH_PEPPER = 'a-different-pepper';
  const { hashIdentity: rehash } = require(path.join(ROOT, 'src/services/identity/hash.js'));
  const after = rehash('22134567890');
  assert.notEqual(before, after, 'a rotated pepper must invalidate old hashes');
  process.env.IDENTITY_HASH_PEPPER = original;
  delete require.cache[require.resolve(path.join(ROOT, 'src/config/index.js'))];
  delete require.cache[require.resolve(path.join(ROOT, 'src/services/identity/hash.js'))];
});

test('a missing pepper throws rather than quietly skipping the check', () => {
  const original = process.env.IDENTITY_HASH_PEPPER;
  delete process.env.IDENTITY_HASH_PEPPER;
  delete require.cache[require.resolve(path.join(ROOT, 'src/config/index.js'))];
  delete require.cache[require.resolve(path.join(ROOT, 'src/services/identity/hash.js'))];
  const mod = require(path.join(ROOT, 'src/services/identity/hash.js'));
  assert.equal(mod.isHashingAvailable(), false);
  assert.throws(() => mod.hashIdentity('22134567890'), /IDENTITY_HASH_PEPPER/);
  process.env.IDENTITY_HASH_PEPPER = original;
  delete require.cache[require.resolve(path.join(ROOT, 'src/config/index.js'))];
  delete require.cache[require.resolve(path.join(ROOT, 'src/services/identity/hash.js'))];
});

test('format validation accepts 11 digits and nothing else', () => {
  assert.equal(isWellFormedIdentity('22134567890'), true);
  assert.equal(isWellFormedIdentity('221 345 678 90'), true);
  assert.equal(isWellFormedIdentity('2213456789'), false, 'ten digits is not a BVN');
  assert.equal(isWellFormedIdentity('221345678901'), false, 'twelve digits is not a BVN');
  assert.equal(isWellFormedIdentity(''), false);
  assert.equal(normaliseIdentity('221-345'), '221345');
});

// ───────────────────────────────────────────── the row fragment

test('only the keys that were sent are touched', () => {
  // This is the partial-update promise: a PATCH that does not mention bvn
  // must not clear bvn_hash, or editing a phone number would silently free
  // that farmer's BVN for someone else to claim.
  assert.deepEqual(identityHashColumns({ fullName: 'Ada' }), {});
  assert.deepEqual(Object.keys(identityHashColumns({ bvn: '22134567890' })), ['bvn_hash']);
  assert.deepEqual(
    Object.keys(identityHashColumns({ bvn: '22134567890', nin: '11122233344' })).sort(),
    ['bvn_hash', 'nin_hash'],
  );
});

test('clearing a number clears its hash', () => {
  // Distinct from the case above: the key IS present, set to empty, so the
  // farmer is giving up the number and the index must release it.
  assert.deepEqual(identityHashColumns({ bvn: '' }), { bvn_hash: null });
  assert.deepEqual(identityHashColumns({ bvn: null }), { bvn_hash: null });
});

// ───────────────────────────────────────────── error translation

test('a 23505 is attributed by constraint name, not by code', () => {
  // A duplicate cooperative registration number is also 23505. Reporting
  // that as a BVN problem would send an agent looking at the wrong field.
  assert.equal(identityConflictFromError({ constraint: 'uq_farmers_bvn_hash' })?.kind, 'bvn');
  assert.equal(identityConflictFromError({ constraint: 'uq_farmers_nin_hash' })?.kind, 'nin');
  assert.equal(identityConflictFromError({ constraint: 'cooperatives_registration_number_key' }), null);
  assert.equal(identityConflictFromError({ code: '23505' }), null);
  assert.equal(identityConflictFromError(null), null);
});

test('the name is read out of the message when the driver omits constraint', () => {
  // supabase-js does not always populate `constraint`; the index name is in
  // the message text, and missing it would drop the agent back to a generic
  // conflict.
  const err = {
    code: '23505',
    message: 'duplicate key value violates unique constraint "uq_farmers_bvn_hash"',
  };
  assert.equal(identityConflictFromError(err)?.kind, 'bvn');
});

test('the refusal names the field but never the other farmer', () => {
  const message = conflictMessage({ kind: 'bvn', label: 'BVN' });
  assert.match(message, /BVN/);
  assert.match(message, /already registered/i);
  // An agent in one cooperative must not learn a farmer's name in another
  // from an error message.
  assert.doesNotMatch(message, /Ada|Nwosu|held by/i);
});

// ───────────────────────────────────────────── the call sites

/**
 * Asserted against source, because a service test passes just as happily
 * when nothing calls the service.
 */
const controller = fs.readFileSync(path.join(ROOT, 'src/controllers/farmers.controller.js'), 'utf8');

test('create() runs the gate before writing', () => {
  assert.match(controller, /checkAndFlag\(/, 'create must consult the duplicate gate');
  const gateAt = controller.indexOf('checkAndFlag(');
  const insertAt = controller.indexOf("sb.from('farmers').insert(row)");
  assert.ok(gateAt !== -1 && insertAt !== -1);
  assert.ok(gateAt < insertAt, 'the gate must come before the insert');
});

test('the gate runs before the consent gate, so consent is not spent on a doomed create', () => {
  const gateAt = controller.indexOf('checkAndFlag(');
  const consentAt = controller.indexOf('Farmer consent is required');
  assert.ok(gateAt !== -1 && consentAt !== -1);
  assert.ok(gateAt < consentAt);
});

test('a lost race is translated, not thrown as a 500', () => {
  // The check and the insert are not atomic. Without this the agent gets an
  // unhandled unique violation for a case the gate was written to explain.
  assert.match(controller, /conflictFromInsertError\(/);
  assert.ok(
    (controller.match(/conflictFromInsertError\(/g) || []).length >= 2,
    'both create and update must translate the index violation',
  );
});

test('update() excludes the farmer being edited', () => {
  // Without excludeFarmerId, saving a farmer whose BVN has not changed
  // reports them as a duplicate of themselves and no edit ever succeeds.
  assert.match(controller, /excludeFarmerId: existing\.id/);
});

test('every farmer write carries the hash columns', () => {
  // farmerRow builds both the INSERT and the PATCH. If the spread were
  // dropped, rows would be written with a NULL hash and the unique index —
  // which ignores NULL — would let the same BVN through unlimited times.
  assert.match(controller, /\.\.\.identityHashColumns\(input\)/);
});

test('the error middleware knows both index names as a backstop', () => {
  const errorMw = fs.readFileSync(path.join(ROOT, 'src/middleware/error.js'), 'utf8');
  assert.match(errorMw, /uq_farmers_bvn_hash/);
  assert.match(errorMw, /uq_farmers_nin_hash/);
});

test('the pepper is required of any real deployment', () => {
  const cfg = fs.readFileSync(path.join(ROOT, 'src/config/index.js'), 'utf8');
  const requiredBlock = cfg.slice(cfg.indexOf('const required = ['), cfg.indexOf('];'));
  assert.match(requiredBlock, /IDENTITY_HASH_PEPPER/);
});

test('isHashingAvailable reports without throwing, for health checks', () => {
  assert.equal(typeof isHashingAvailable(), 'boolean');
  assert.equal(isHashingAvailable(), true);
});

test('the column map has no typos in it', () => {
  // These strings are the contract with the migration; a typo here disables
  // the gate for that field with nothing to show for it.
  assert.equal(FIELDS.bvn.hash, 'bvn_hash');
  assert.equal(FIELDS.bvn.override, 'bvn_duplicate_override');
  assert.equal(FIELDS.bvn.index, 'uq_farmers_bvn_hash');
  assert.equal(FIELDS.nin.hash, 'nin_hash');
  assert.equal(FIELDS.nin.override, 'nin_duplicate_override');
  assert.equal(FIELDS.nin.index, 'uq_farmers_nin_hash');
});
