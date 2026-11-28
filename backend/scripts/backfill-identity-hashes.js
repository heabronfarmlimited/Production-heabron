#!/usr/bin/env node
'use strict';

/**
 * Fills in bvn_hash / nin_hash for farmers who already exist.
 *
 * Run once after migration 015, and again after any rotation of
 * IDENTITY_HASH_PEPPER:
 *
 *     node scripts/backfill-identity-hashes.js            # report only
 *     node scripts/backfill-identity-hashes.js --write    # apply
 *
 * WHY THIS IS NOT IN THE MIGRATION
 *
 * The hash is keyed with a secret that deliberately never reaches the
 * database, so SQL cannot compute it. That is the whole point of the pepper —
 * an 11-digit number hashed without one can be brute-forced straight back out
 * of a leaked table.
 *
 * WHY IT MATTERS THAT IT RUNS
 *
 * Until it does, every farmer recorded before the migration has a NULL hash,
 * and the unique index ignores NULLs. So an existing farmer's BVN can still
 * be handed to a new record and nothing will object. The gate is only as
 * complete as this backfill.
 *
 * EXISTING DUPLICATES
 *
 * The data predates the constraint, so duplicates may already be in there.
 * This script therefore reports them rather than failing: it writes the
 * hashes it can, lists the collisions it cannot, and leaves those rows
 * untouched for an administrator to resolve in the Data quality queue. A
 * partial backfill that names its gaps is more use than an all-or-nothing run
 * that aborts on the first clash.
 */

const { supabaseAdmin } = require('../src/config/supabase');
const { hashIdentity, isHashingAvailable } = require('../src/services/identity/hash');

const WRITE = process.argv.includes('--write');
const PAGE = 500;
const bar = '-'.repeat(72);

async function main() {
  if (!isHashingAvailable()) {
    console.error(
      '\nIDENTITY_HASH_PEPPER is not set, so no hash can be computed.\n' +
        'Set it in the environment first — and note that whichever value you\n' +
        'use here must be the one the API runs with, or nothing will match.\n'
    );
    process.exitCode = 1;
    return;
  }

  const sb = supabaseAdmin();

  console.log(`\n${bar}`);
  console.log(`identity hash backfill — ${WRITE ? 'WRITING' : 'dry run (pass --write to apply)'}`);
  console.log(bar);

  let from = 0;
  let scanned = 0;
  let updated = 0;
  const seen = { bvn: new Map(), nin: new Map() };
  const collisions = [];
  const failures = [];

  for (;;) {
    const { data, error } = await sb
      .from('farmers')
      .select('id, full_name, bvn, nin, bvn_hash, nin_hash')
      .order('created_at', { ascending: true })
      .range(from, from + PAGE - 1);

    if (error) {
      console.error(`\nRead failed at offset ${from}: ${error.message}`);
      process.exitCode = 1;
      return;
    }
    if (!data || data.length === 0) break;

    for (const farmer of data) {
      scanned += 1;
      const patch = {};

      for (const kind of ['bvn', 'nin']) {
        const raw = farmer[kind];
        const existing = farmer[`${kind}_hash`];
        const hash = hashIdentity(raw);
        if (!hash) continue;
        if (hash === existing) continue;

        // Would this collide with a row already carrying the hash?
        const owner = seen[kind].get(hash);
        if (owner && owner !== farmer.id) {
          collisions.push({ kind, hash, first: owner, second: farmer.id, name: farmer.full_name });
          continue;
        }
        seen[kind].set(hash, farmer.id);
        patch[`${kind}_hash`] = hash;
      }

      // Record hashes that were already present, so a later row colliding
      // with them is caught too.
      for (const kind of ['bvn', 'nin']) {
        const existing = farmer[`${kind}_hash`];
        if (existing && !seen[kind].has(existing)) seen[kind].set(existing, farmer.id);
      }

      if (Object.keys(patch).length === 0) continue;

      if (!WRITE) {
        updated += 1;
        continue;
      }

      const { error: updErr } = await sb.from('farmers').update(patch).eq('id', farmer.id);
      if (updErr) {
        // A unique violation here means the database already holds this hash
        // on another row — the same finding as a collision, reached from the
        // other side.
        failures.push({ id: farmer.id, name: farmer.full_name, reason: updErr.message });
      } else {
        updated += 1;
      }
    }

    if (data.length < PAGE) break;
    from += PAGE;
  }

  console.log(`  farmers scanned     : ${scanned}`);
  console.log(`  hashes ${WRITE ? 'written     ' : 'that would be written'}: ${updated}`);
  console.log(`  collisions found    : ${collisions.length}`);
  console.log(`  write failures      : ${failures.length}`);

  if (collisions.length > 0) {
    console.log(`\n${bar}\nDUPLICATES ALREADY IN THE DATA\n${bar}`);
    console.log('These rows share an identity number with an earlier farmer. Their');
    console.log('hash was NOT written, so the earlier farmer keeps the number and');
    console.log('these need an administrator to decide which record is right.\n');
    for (const c of collisions) {
      console.log(`  ${c.kind.toUpperCase()}  ${c.second}  (${c.name || 'unnamed'})`);
      console.log(`        already held by ${c.first}`);
    }
  }

  if (failures.length > 0) {
    console.log(`\n${bar}\nCOULD NOT WRITE\n${bar}`);
    for (const f of failures) console.log(`  ${f.id} (${f.name || 'unnamed'}): ${f.reason}`);
  }

  console.log(`\n${bar}`);
  if (!WRITE) {
    console.log('Nothing was changed. Re-run with --write to apply.');
  } else if (collisions.length === 0 && failures.length === 0) {
    console.log('Every farmer with an identity number now has a hash.');
  } else {
    console.log('Backfill applied, with the exceptions listed above still to resolve.');
  }
  console.log(`${bar}\n`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
