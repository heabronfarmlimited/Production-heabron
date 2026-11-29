-- 020_farmer_demographics.sql
--
-- YOUTH / ADULT x MALE / FEMALE, FOR THE ADMIN DASHBOARD
--
-- Heabron wants the split on the dashboard: how many youth women, youth men,
-- adult women, adult men. Age comes from `farmers.date_of_birth`, which the
-- onboarding form already collects and the CSV import already accepts.
--
-- WHY THIS IS A DATABASE FUNCTION AND NOT A LOOP IN THE API
--
-- The only other way to get these numbers over PostgREST is to select every
-- farmer's date_of_birth and gender and count them in Node. That is the same
-- mistake the money totals on this dashboard already had once — they summed
-- the first 1000 rows and then quietly stopped changing. A dashboard figure
-- that is wrong in a way nobody can see is worse than no figure.
--
-- One grouped scan returns eight numbers. It stays correct at any size.
--
-- WHERE THE YOUTH CEILING COMES FROM
--
-- 35, inclusive. That is the band Nigerian agricultural youth programmes
-- actually use — the Nigeria Youth Investment Fund and the AfDB ENABLE Youth
-- programme both run 18-35 — so a "youth farmer" count built on it is the
-- one that lines up with the schemes these farmers are being put forward
-- for. Note that Nigeria's own National Youth Policy (2019) says 15-29, so
-- this is a choice rather than the only answer: it is a single constant
-- below, the API reports it alongside the counts, and the dashboard labels
-- itself from what the API says rather than hard-coding "18-35" in the UI.
-- Changing the band is changing this one number.
--
-- WHAT THE BUCKETS HAVE TO INCLUDE
--
-- Four age buckets, not two, and three genders, not two. A farmer with no
-- date of birth, a farmer recorded as under 18, and a farmer whose gender was
-- never captured are all real rows in this table, and if they are dropped the
-- four headline numbers do not add up to the farmer count on the same screen.
-- Somebody will notice that and stop trusting the dashboard. They are
-- counted and reported, so the parts always sum to the whole, and
-- `missingData` gives the data-quality queue something to work from.

BEGIN;

CREATE OR REPLACE FUNCTION public.admin_farmer_demographics()
RETURNS TABLE (
  age_band    TEXT,
  gender      TEXT,
  farmer_count BIGINT
)
LANGUAGE sql
STABLE
AS $$
  SELECT
    CASE
      WHEN f.date_of_birth IS NULL THEN 'unknown'
      -- A date of birth in the future, or one implying an age over 120, is a
      -- typo (2095 for 1995, say). Counting it as an adult would bury it;
      -- 'unknown' puts it where the data-quality queue looks.
      WHEN f.date_of_birth > CURRENT_DATE THEN 'unknown'
      WHEN f.date_of_birth < CURRENT_DATE - INTERVAL '120 years' THEN 'unknown'
      WHEN date_part('year', AGE(CURRENT_DATE, f.date_of_birth)) < 18 THEN 'minor'
      WHEN date_part('year', AGE(CURRENT_DATE, f.date_of_birth)) <= 35 THEN 'youth'
      ELSE 'adult'
    END AS age_band,
    -- `gender` is the enum `gender_type`, not text, so it is cast before it
    -- is compared: COALESCE(f.gender, '') asks Postgres to read '' as a
    -- gender_type and the whole migration fails to apply. Caught by running
    -- this against a real Postgres rather than reading it.
    CASE
      WHEN LOWER(BTRIM(COALESCE(f.gender::TEXT, ''))) = 'male'   THEN 'male'
      WHEN LOWER(BTRIM(COALESCE(f.gender::TEXT, ''))) = 'female' THEN 'female'
      ELSE 'unknown'
    END AS gender,
    COUNT(*)::BIGINT AS farmer_count
  FROM public.farmers f
  GROUP BY 1, 2;
$$;

COMMENT ON FUNCTION public.admin_farmer_demographics() IS
  'Farmer counts by age band (minor / youth 18-35 / adult / unknown) and gender. Youth ceiling is 35 inclusive.';

-- AGE(), used above, is stable rather than immutable because it reads the
-- current date, so this cannot be a materialised view or an indexed
-- expression. It does not need to be: one sequential scan over the farmer
-- table is cheap at this size, and the numbers must reflect today — a farmer
-- who turned 36 last night is an adult this morning.

COMMIT;
