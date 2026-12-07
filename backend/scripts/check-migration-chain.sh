#!/usr/bin/env bash
#
# Run every migration against a throwaway database the way the SUPABASE SQL
# EDITOR runs it, and report honestly.
#
# Why it models the editor rather than using psql
# -----------------------------------------------
# psql honours an embedded COMMIT, so a file that adds an enum value and
# then uses it passes locally and fails in production with
# "55P04: unsafe use of new value". The editor wraps the WHOLE pasted file
# in one transaction and ignores any BEGIN/COMMIT inside it, so the only
# faithful test is to strip those and wrap once. That difference is what
# made 022 and 025 pass here and fail for the user.
#
# Splitting a file in half and pasting both halves does NOT create a commit
# boundary. Only two separate files, run as two separate executions, do —
# which is why 027/028 are two files, and why this script runs each file in
# its own psql invocation.
#
# Honest reporting: every file's real exit code is checked. An earlier
# version of this harness piped to grep, so "no error found" meant the
# success echo never ran and silence was read as a pass. Never again.
#
# Usage: PGHOST=127.0.0.1 PGPORT=5433 ./scripts/check-migration-chain.sh
set -uo pipefail

DB="${DB:-chain_$(date +%s)}"
DIR="$(cd "$(dirname "$0")/../migrations" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

export PGHOST="${PGHOST:-127.0.0.1}"
export PGPORT="${PGPORT:-5433}"
export PGUSER="${PGUSER:-postgres}"

echo "# cluster $PGHOST:$PGPORT   database $DB"
dropdb --if-exists "$DB" >/dev/null 2>&1
createdb "$DB" || { echo "FATAL: could not create $DB"; exit 1; }

# Supabase ships these; a bare cluster does not.
psql -d "$DB" -v ON_ERROR_STOP=1 -q <<'SQL' || { echo "FATAL: could not prepare the database"; exit 1; }
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
-- Supabase's own roles, which the GRANT statements name.
DO $$ BEGIN
  CREATE ROLE anon NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE ROLE authenticated NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE IF NOT EXISTS auth.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT,
  raw_user_meta_data JSONB
);
-- The RLS policies call these. Stubs are enough: this harness tests whether
-- the DDL applies, not whether a policy lets a particular user through.
CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
CREATE OR REPLACE FUNCTION auth.role() RETURNS TEXT LANGUAGE sql STABLE AS $$ SELECT 'authenticated'::text $$;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS JSONB LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
CREATE SCHEMA IF NOT EXISTS storage;
CREATE TABLE IF NOT EXISTS storage.buckets (
  id TEXT PRIMARY KEY, name TEXT, public BOOLEAN DEFAULT false,
  file_size_limit BIGINT, allowed_mime_types TEXT[]
);
CREATE TABLE IF NOT EXISTS storage.objects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id TEXT, name TEXT, owner UUID
);
SQL

fail=0
pass=0

# The order the README prescribes: the consolidated schema, then everything
# numbered above it. 000_initial_schema.sql and 001-009 are superseded by
# 000_heabron_system_schema.sql and must not be run on a fresh database.
for file in "$DIR"/000_heabron_system_schema.sql "$DIR"/0[1-9][0-9]_*.sql; do
  name="$(basename "$file")"

  # Model the editor: drop the file's own transaction control, then wrap
  # the whole thing in exactly one transaction.
  {
    echo 'BEGIN;'
    grep -viE '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK)[[:space:]]*;[[:space:]]*$' "$file"
    echo 'COMMIT;'
  } > "$WORK/$name"

  out="$(psql -d "$DB" -v ON_ERROR_STOP=1 -q -f "$WORK/$name" 2>&1)"
  code=$?
  if [ $code -eq 0 ]; then
    pass=$((pass + 1))
    printf 'ok       %s\n' "$name"
  else
    fail=$((fail + 1))
    printf 'FAILED   %s (exit %d)\n' "$name" $code
    # ERRORs first: NOTICEs about "already exists, skipping" are expected
    # in an idempotent file and would otherwise crowd out the real cause.
    echo "$out" | grep -E 'ERROR|FATAL' | head -3 | sed 's/^/           /'
    echo "$out" | grep -E 'HINT|DETAIL' | head -2 | sed 's/^/           /'
  fi
done

echo
echo "# $((pass + fail)) files: $pass applied, $fail failed"
if [ $fail -eq 0 ]; then
  echo "# keeping $DB for inspection"
else
  echo "# keeping $DB for inspection"
  exit 1
fi
