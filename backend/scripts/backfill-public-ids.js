#!/usr/bin/env node
'use strict';

/**
 * Give the accounts that predate public IDs one.
 *
 *   node scripts/backfill-public-ids.js            # report only
 *   node scripts/backfill-public-ids.js --write    # allocate and write
 *
 * Migration 014 added `profiles.public_id` and left every existing row null.
 * Accounts created from now on get an ID at the moment they become real
 * (partner onboarding, agent approval); this covers everyone who was already
 * here, and anything a live allocation failed to write.
 *
 * The order is deliberate. Rows are processed oldest first, so the numbers
 * run in the order people actually joined — HB-FA-NAS-0001 is Nasarawa's
 * first field agent, not whichever row Postgres happened to return first.
 *
 * Safe to re-run. A profile that already has an ID is skipped without
 * spending a number, and the immutability trigger refuses an overwrite even
 * if this script were wrong about that.
 *
 * Organisations are handled first, because a partner user's ID contains
 * their organisation's number and cannot be built before it exists.
 */

require('dotenv').config();

const { supabaseAdmin } = require('../src/config/supabase');
const {
  nextOrgNumber,
  allocatePartnerUserId,
  allocateStaffId,
  ROLE_CODES,
} = require('../src/services/public-id');

const WRITE = process.argv.includes('--write');

/** Anything this script could not do, reported at the end rather than thrown. */
const problems = [];

async function backfillOrganisationNumbers(sb) {
  const { data: partners, error } = await sb
    .from('partners')
    .select('id, organization_name, org_type, org_number, created_at')
    .is('org_number', null)
    .order('created_at', { ascending: true })
    .limit(5000);
  if (error) throw error;

  for (const p of partners || []) {
    if (!p.org_type) {
      // Not a blocker: the ID prefix falls back to FI, the same fallback the
      // portal uses. Reported so an admin can set the real type.
      problems.push(`partner ${p.organization_name} (${p.id}) has no org_type — ID prefix will be FI`);
    }
    if (!WRITE) {
      console.log(`  would number organisation: ${p.organization_name}`);
      continue;
    }
    const n = await nextOrgNumber(sb);
    const { data, error: wErr } = await sb
      .from('partners')
      .update({ org_number: n })
      .eq('id', p.id)
      .select('id');
    if (wErr) throw wErr;
    // Zero rows is not an error in PostgREST, so it has to be checked.
    if (!data || data.length === 0) {
      problems.push(`partner ${p.id}: org_number ${n} was not written (0 rows matched)`);
      continue;
    }
    console.log(`  ${p.organization_name} -> organisation ${n}`);
  }
  return (partners || []).length;
}

async function backfillProfiles(sb) {
  const { data: rows, error } = await sb
    .from('profiles')
    .select('user_id, full_name, email, state, created_at')
    .is('public_id', null)
    .order('created_at', { ascending: true })
    .limit(20000);
  if (error) throw error;
  if (!rows || rows.length === 0) return 0;

  // One read for every role, rather than one per profile.
  const { data: roles, error: rErr } = await sb
    .from('user_roles')
    .select('user_id, role, partner_id, org_role');
  if (rErr) throw rErr;
  const roleBy = new Map((roles || []).map((r) => [r.user_id, r]));

  const { data: partners, error: pErr } = await sb
    .from('partners')
    .select('id, org_type, org_number');
  if (pErr) throw pErr;
  const partnerBy = new Map((partners || []).map((p) => [p.id, p]));

  let done = 0;
  for (const profile of rows) {
    const role = roleBy.get(profile.user_id);
    if (!role) {
      problems.push(`${profile.email}: no user_roles row — cannot tell what they are`);
      continue;
    }

    let allocated;
    try {
      if (role.partner_id) {
        const org = partnerBy.get(role.partner_id);
        if (!org?.org_number) {
          problems.push(`${profile.email}: organisation ${role.partner_id} still has no number`);
          continue;
        }
        if (!WRITE) {
          console.log(`  would allocate partner ID for ${profile.email}`);
          continue;
        }
        allocated = await allocatePartnerUserId(sb, {
          orgType: org.org_type,
          orgNumber: org.org_number,
        });
      } else {
        if (!ROLE_CODES[role.role]) {
          problems.push(`${profile.email}: role "${role.role}" has no ID prefix`);
          continue;
        }
        if (!WRITE) {
          console.log(`  would allocate ${ROLE_CODES[role.role]} ID for ${profile.email}`);
          continue;
        }
        allocated = await allocateStaffId(sb, { role: role.role, state: profile.state });
      }
    } catch (err) {
      problems.push(`${profile.email}: ${err.message}`);
      continue;
    }

    const { data: written, error: wErr } = await sb
      .from('profiles')
      .update({ public_id: allocated.publicId })
      .eq('user_id', profile.user_id)
      .select('public_id');
    if (wErr) {
      problems.push(`${profile.email}: ${wErr.message}`);
      continue;
    }
    if (!written || written.length === 0) {
      problems.push(`${profile.email}: ${allocated.publicId} was not written (0 rows matched)`);
      continue;
    }

    if (allocated.orgUserNumber != null) {
      const { error: seatErr } = await sb
        .from('user_roles')
        .update({ org_user_number: allocated.orgUserNumber })
        .eq('user_id', profile.user_id);
      if (seatErr) problems.push(`${profile.email}: seat number not recorded (${seatErr.message})`);
    }

    console.log(`  ${profile.email} -> ${allocated.publicId}`);
    done += 1;
  }
  return WRITE ? done : rows.length;
}

async function main() {
  const sb = supabaseAdmin();

  if (!WRITE) {
    console.log('DRY RUN — nothing is written. Re-run with --write to allocate.\n');
  }

  console.log('Organisations without a number:');
  const orgs = await backfillOrganisationNumbers(sb);
  if (orgs === 0) console.log('  none');

  console.log('\nProfiles without a public ID:');
  const people = await backfillProfiles(sb);
  if (people === 0) console.log('  none');

  if (problems.length > 0) {
    console.log(`\n${problems.length} could not be done:`);
    for (const p of problems) console.log(`  - ${p}`);
    // Not a failure exit: the rows that could be allocated were, and the
    // remainder are described. An exit code would make a partial success
    // look like a broken script in a deploy log.
  }

  console.log(
    WRITE
      ? `\nDone. ${orgs} organisation(s), ${people} profile(s).`
      : `\n${orgs} organisation(s) and ${people} profile(s) would be given IDs.`
  );
}

main().catch((err) => {
  console.error('\nFailed:', err.message);
  process.exitCode = 1;
});
