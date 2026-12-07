-- 027 — the researcher role
--
-- RUN THIS FIRST, THEN 028. TWO SEPARATE RUNS.
--
-- This file does one thing: add 'researcher' to app_role. It is on its own
-- because PostgreSQL will not let a new enum label be used in the same
-- transaction that added it, and the Supabase SQL editor runs a whole
-- pasted file as one transaction — so a COMMIT in the middle of a file
-- creates no boundary. 022 and 026 are split for the same reason.
--
-- 028 creates the researcher tables. It does NOT name the label anywhere,
-- so the two files were tested merged and PostgreSQL accepted them — the
-- split here is defensive, not currently load-bearing. It stays split
-- because the first line of 028 that compares a role against 'researcher'
-- would otherwise fail with 55P04, and that line is far likelier to be
-- added by a later change than this header is to be re-read.
--
-- The first USE of the label is at runtime: the signup path writes
-- role = 'researcher' onto a profile, which is a separate transaction
-- however these files are run.
--
-- WHY A ROLE AND NOT AN ORG TYPE
--
-- A researcher is not a partner. Partners are onboarded by Heabron, belong
-- to an organisation row, and get a slice of the live operational data for
-- their own book of business. A researcher registers themselves from the
-- public entry page, is reviewed as an individual, is tied to an academic
-- institution rather than a counterparty, and buys aggregated extracts by
-- the record. Folding them into partner_org_type would give every
-- researcher the partner portal's visibility rules, which are the wrong
-- rules — those grant access to named farmers a partner already deals
-- with. A researcher starts with access to nothing at all.
--
-- Safe to re-run.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_enum e
      JOIN pg_type t ON t.oid = e.enumtypid
     WHERE t.typname = 'app_role' AND e.enumlabel = 'researcher'
  ) THEN
    ALTER TYPE public.app_role ADD VALUE 'researcher';
  END IF;
END$$;
