-- 023 — where a login came from, and how we know
--
-- Migration 018 gave both audit tables city/region/country and gave
-- auth_events a device breakdown. Two gaps have shown up in review.
--
-- THE AUDIT TRAIL KNOWS LESS ABOUT THE DEVICE THAN THE SIGN-IN LOG
--
-- activity_logs got device_type and nothing else, so an administrator
-- reading "who changed this farmer's BVN" sees "desktop" where the sign-in
-- log would have said "Windows · Chrome 131". The two screens are read
-- side by side during a fraud review and they should answer the same
-- question the same way.
--
-- THERE IS NO WAY TO TELL "NOWHERE" FROM "WE DID NOT LOOK"
--
-- Location comes from the host's edge headers, which cost nothing and are
-- correct when they are there. They are not always there: some Vercel
-- plans send only the country, and a self-hosted or proxied deployment
-- sends none of it. Today that is indistinguishable from a login that
-- genuinely had no location, so a blank column reads as a broken feature.
--
-- location_source records which it was: 'edge' from the platform header,
-- 'geoip' from a lookup against the stored address, null for neither. An
-- admin tracing a Lagos account that signed in from Abuja needs to know
-- whether the city on the row is the host's answer or a third party's.
--
-- Safe to re-run.

BEGIN;

ALTER TABLE public.activity_logs
  ADD COLUMN IF NOT EXISTS os              TEXT,
  ADD COLUMN IF NOT EXISTS client          TEXT,
  ADD COLUMN IF NOT EXISTS location_source TEXT;

ALTER TABLE public.auth_events
  ADD COLUMN IF NOT EXISTS location_source TEXT;

-- A small, closed set. Left as TEXT with a CHECK rather than an enum: the
-- values may grow (a second provider, a device-reported location) and
-- adding an enum label is the one migration that cannot be done inside a
-- transaction, which is how 022 broke the first time.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'activity_logs_location_source_known'
  ) THEN
    ALTER TABLE public.activity_logs
      ADD CONSTRAINT activity_logs_location_source_known
      CHECK (location_source IS NULL OR location_source IN ('edge', 'geoip'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'auth_events_location_source_known'
  ) THEN
    ALTER TABLE public.auth_events
      ADD CONSTRAINT auth_events_location_source_known
      CHECK (location_source IS NULL OR location_source IN ('edge', 'geoip'));
  END IF;
END$$;

-- "Show me every sign-in from outside this account's usual city" is the
-- query this whole feature exists to serve, and it runs over the sign-in
-- log filtered by country. Partial, because rows with no location are
-- never the answer to it.
CREATE INDEX IF NOT EXISTS idx_auth_events_country_created
  ON public.auth_events(country, created_at DESC)
  WHERE country IS NOT NULL;

COMMIT;
