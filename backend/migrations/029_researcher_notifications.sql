-- ===========================================================================
-- 029 — Researcher notifications, and the export format a JSON download needs
-- ===========================================================================
--
-- RUN THIS AFTER 028.
--
-- This file ONLY adds enum values and widens one CHECK. It never reads a
-- value it has just added, so it is safe to run in a single execution —
-- unlike 027, which adds `researcher` to `app_role` and must therefore be
-- committed before 028 can grant anything to it.
--
-- The 55P04 rule, written down because it has now bitten this project
-- twice: PostgreSQL will not let a transaction USE an enum value that the
-- same transaction added, and the Supabase SQL editor runs a whole pasted
-- file as ONE transaction regardless of any BEGIN/COMMIT inside it. So a
-- migration that adds a value and then references it has to be two files,
-- run twice. Splitting one file into two halves and pasting both does not
-- help; only two separate executions do.
--
-- ---------------------------------------------------------------------------
BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Notification types for the researcher portal
-- ---------------------------------------------------------------------------
-- Brief, section 16: "Application decisions, information requests, access
-- approvals, payment and query updates."
--
-- Email only. SMS is deliberately absent from this project.
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'research_application_approved';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'research_application_rejected';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'research_application_more_info';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'research_access_approved';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'research_access_rejected';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'research_access_revoked';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'research_payment_received';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'research_query_completed';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'research_query_failed';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'research_terms_updated';

-- ---------------------------------------------------------------------------
-- 2. research_exports.format
-- ---------------------------------------------------------------------------
-- 028 allowed csv, xlsx and pdf. The export endpoint also serves `json`
-- (the same authorised result, machine-readable, for a researcher who is
-- going to analyse it in R or Python rather than open it in Excel), and
-- that insert would have failed the CHECK — meaning the download would
-- have 500'd AFTER the permission re-check passed but BEFORE the export
-- was logged. An unlogged export is exactly what the brief's audit
-- requirement exists to prevent, so this is a correctness fix, not a
-- convenience.
ALTER TABLE public.research_exports
  DROP CONSTRAINT IF EXISTS research_exports_format_check;

ALTER TABLE public.research_exports
  ADD CONSTRAINT research_exports_format_check
  CHECK (format IN ('csv', 'xlsx', 'pdf', 'json'));

-- ---------------------------------------------------------------------------
-- 3. A researcher's own index on their exports
-- ---------------------------------------------------------------------------
-- 028 indexed (query_id, created_at). The Exports & Downloads page lists a
-- researcher's whole history newest-first, which that index cannot serve.
CREATE INDEX IF NOT EXISTS idx_research_exports_researcher
  ON public.research_exports(researcher_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 4. Support contact
-- ---------------------------------------------------------------------------
-- Brief, section 17: "provide support contact". Held as a setting so it is
-- changed in the admin screen rather than in a deploy.
INSERT INTO public.platform_settings (key, value, description)
VALUES
  ('research.support_email', '"research@heabronfarm.com"'::jsonb,
   'Address shown to researchers on the Profile & Support page.'),
  ('research.support_phone', '"+234 800 000 0000"'::jsonb,
   'Support line shown to researchers on the Profile & Support page.')
ON CONFLICT (key) DO NOTHING;

COMMIT;
