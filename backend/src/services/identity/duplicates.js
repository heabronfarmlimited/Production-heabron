'use strict';

/**
 * Refusing a BVN or NIN that already belongs to someone else.
 *
 * The database enforces this with a partial unique index, which is what makes
 * it true rather than likely — two agents submitting the same BVN in the same
 * second cannot both succeed, however the application is written. This module
 * is the layer above it, and exists for three reasons the index cannot serve:
 *
 *   1. A raw 23505 reaches the agent as "That record already exists", which
 *      tells a person standing in a field nothing. They need to know it is
 *      the BVN, and that it is registered to someone else.
 *
 *   2. A refusal is a finding. Two farmers sharing a BVN is either a typo or
 *      one person registering twice, and somebody should look at it — so the
 *      attempt is recorded in the queue for the Data quality permission set.
 *
 *   3. The check has to survive losing the race. Checking first and inserting
 *      second is not atomic; between the two, another agent can take the
 *      number. So the insert error is translated by the same code path, and
 *      both routes produce the same response and the same flag.
 */

const logger = require('../../utils/logger');
const { hashIdentity, isWellFormedIdentity, normaliseIdentity } = require('./hash');

/** Column names per identity kind, so nothing is spelled twice. */
const FIELDS = {
  bvn: {
    raw: 'bvn',
    hash: 'bvn_hash',
    override: 'bvn_duplicate_override',
    index: 'uq_farmers_bvn_hash',
    label: 'BVN',
  },
  nin: {
    raw: 'nin',
    hash: 'nin_hash',
    override: 'nin_duplicate_override',
    index: 'uq_farmers_nin_hash',
    label: 'NIN',
  },
};

const KINDS = Object.keys(FIELDS);

/**
 * The hash columns for whichever identity values are present on an input.
 *
 * Only keys that were actually supplied come back. That distinction carries
 * the whole partial-update promise: a PATCH that does not mention `bvn` must
 * not clear `bvn_hash`, and a PATCH that sets `bvn` to empty must clear it.
 *
 * @param {object} input validated request body (camelCase)
 * @returns {object} row fragment, e.g. { bvn_hash: 'a1b2…' }
 */
function identityHashColumns(input) {
  const out = {};
  for (const kind of KINDS) {
    if (!(kind in input)) continue;
    out[FIELDS[kind].hash] = hashIdentity(input[kind]);
  }
  return out;
}

/**
 * Does any other farmer already hold this number?
 *
 * `excludeFarmerId` is the farmer being edited — without it, saving a farmer
 * without changing their BVN would report them as a duplicate of themselves.
 *
 * @returns {Promise<{kind: string, label: string, existing: object}|null>}
 */
async function findIdentityConflict(sb, input, { excludeFarmerId = null } = {}) {
  for (const kind of KINDS) {
    if (!(kind in input)) continue;
    const hash = hashIdentity(input[kind]);
    if (!hash) continue;

    let q = sb
      .from('farmers')
      .select('id, full_name, cooperative_id, created_by_agent_id, created_at, cooperatives(name)')
      .eq(FIELDS[kind].hash, hash)
      // An admin-admitted duplicate is not a conflict to report again; it was
      // already decided. Without this, every later edit of either farmer
      // would be blocked by the exception someone deliberately granted.
      .eq(FIELDS[kind].override, false)
      .limit(1);

    if (excludeFarmerId) q = q.neq('id', excludeFarmerId);

    const { data, error } = await q;
    if (error) {
      // A failed lookup must not be read as "no duplicate". Letting the write
      // proceed here would be the one outcome this module exists to prevent.
      throw Object.assign(new Error(`duplicate check failed: ${error.message}`), {
        code: error.code,
        identityCheckFailed: true,
      });
    }
    if (data && data.length > 0) {
      return { kind, label: FIELDS[kind].label, hash, existing: data[0] };
    }
  }
  return null;
}

/**
 * Records the attempt for the Data quality queue.
 *
 * Idempotent by design: a partial unique index allows one OPEN flag per
 * colliding value, so an agent retrying six times produces one queue item,
 * not six. A conflict on that index therefore means "already queued" and is
 * success, not failure.
 *
 * Never throws. A flag that could not be written must not turn a clean
 * refusal into a 500 — the refusal itself is the part that protects the data.
 */
async function raiseDuplicateFlag(sb, conflict, { input, agentId, attemptedFarmerId = null }) {
  const row = {
    kind: conflict.kind,
    value_hash: conflict.hash,
    existing_farmer_id: conflict.existing.id,
    attempted_farmer_id: attemptedFarmerId,
    attempted_name: input.fullName || null,
    attempted_phone: input.phone || null,
    attempted_cooperative_id: input.cooperativeId || null,
    raised_by_agent_id: agentId || null,
  };

  const { error } = await sb.from('identity_duplicate_flags').insert(row);
  if (!error) return { raised: true };

  if (error.code === '23505') return { raised: false, alreadyQueued: true };

  logger.warn(
    { err: error.message, code: error.code, kind: conflict.kind },
    'could not record identity duplicate flag'
  );
  return { raised: false, error: error.message };
}

/**
 * The sentence the agent reads.
 *
 * Deliberately says which number, and that it belongs to another record,
 * without naming the other farmer. An agent in one cooperative has no
 * business learning the name of a farmer in another one from an error
 * message — that is a disclosure, and the admin queue is where the two
 * records get compared.
 */
function conflictMessage(conflict) {
  return (
    `That ${conflict.label} is already registered to another farmer. ` +
    `Check the digits with the farmer. If they are correct, an administrator ` +
    `can review it — the attempt has been recorded.`
  );
}

/**
 * Is this error the unique index for one of the identity columns?
 *
 * Checked by constraint name, not by error code. A duplicate registration
 * number is also 23505 and must not be reported as a BVN problem.
 */
function identityConflictFromError(err) {
  const name = err?.constraint || '';
  const text = `${err?.message || ''} ${err?.details || ''}`;
  for (const kind of KINDS) {
    const index = FIELDS[kind].index;
    if (name === index || text.includes(index)) {
      return { kind, label: FIELDS[kind].label };
    }
  }
  return null;
}

/**
 * The whole gate in one call: look, record, and say what to tell the agent.
 *
 * Returns `{ conflict: false }` when the write may proceed. Otherwise the
 * flag has already been queued and `message`/`details` are ready to hand to
 * `conflict(res, …)`.
 */
async function checkAndFlag(sb, { input, agentId, excludeFarmerId = null, attemptedFarmerId = null }) {
  const found = await findIdentityConflict(sb, input, { excludeFarmerId });
  if (!found) return { conflict: false };

  await raiseDuplicateFlag(sb, found, { input, agentId, attemptedFarmerId });

  return {
    conflict: true,
    kind: found.kind,
    message: conflictMessage(found),
    details: { field: found.kind, gate: 'identity_duplicate' },
  };
}

/**
 * The same outcome, reached from a unique-index violation instead of a
 * lookup — the path taken when another agent claimed the number between the
 * check and the insert.
 *
 * Returns null when the error is not one of the identity indexes, so callers
 * can rethrow anything else untouched.
 */
async function conflictFromInsertError(sb, err, { input, agentId }) {
  const hit = identityConflictFromError(err);
  if (!hit) return null;

  // Re-read to find who holds it, so the flag points at a real record. The
  // lookup is cheap and only runs on the rare lost race.
  let found = null;
  try {
    found = await findIdentityConflict(sb, { [hit.kind]: input[hit.kind] }, {});
  } catch (lookupErr) {
    logger.warn({ err: lookupErr.message }, 'could not identify the holder of a duplicate identity');
  }

  if (found) await raiseDuplicateFlag(sb, found, { input, agentId });

  return {
    conflict: true,
    kind: hit.kind,
    message: conflictMessage(hit),
    details: { field: hit.kind, gate: 'identity_duplicate' },
  };
}

module.exports = {
  FIELDS,
  KINDS,
  checkAndFlag,
  conflictFromInsertError,
  identityHashColumns,
  findIdentityConflict,
  raiseDuplicateFlag,
  conflictMessage,
  identityConflictFromError,
  normaliseIdentity,
  isWellFormedIdentity,
};
