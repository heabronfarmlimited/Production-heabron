-- 018_audit_trail.sql
--
-- Who did what, from where, and when — including the attempts that failed.
--
-- WHAT THE LOG SAYS TODAY
--
--   login · user
--
-- That is the whole entry. `activity_logs` holds actor_id, actor_role, IP
-- and user agent, but the admin feed renders none of it, so a field agent,
-- an administrator and a lender are indistinguishable in the one place
-- anyone looks. There is no public ID to click, no location, no device, and
-- — the gap that matters most — no record at all of a login that FAILED.
-- Someone trying passwords against an administrator's account leaves no
-- trace whatsoever.
--
-- TWO TABLES, BECAUSE THEY ARE TWO DIFFERENT THINGS
--
--   auth_events     every authentication attempt, successful or not. A
--                   failure often has no user to attribute it to — the email
--                   may not exist — so it cannot live in a table whose actor
--                   is a foreign key to a real account.
--
--   activity_logs   actions taken by someone who is already signed in,
--                   extended here with the before/after values and the
--                   reason that make an entry reviewable rather than merely
--                   present.
--
-- APPEND-ONLY IS ENFORCED, NOT PROMISED
--
-- "Nobody, including the Super Admin, can edit or delete them." A policy
-- document cannot do that; a trigger can. Both tables refuse UPDATE and
-- DELETE outright below. The service-role key the API uses bypasses RLS, so
-- a policy would not have held — a trigger applies to every writer.

-- ---------------------------------------------------------------------------
-- 1. Authentication events
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'auth_event_type') THEN
    CREATE TYPE public.auth_event_type AS ENUM (
      'login_success',
      'login_failure',
      'logout',
      'password_change',
      'password_reset_requested',
      'password_reset_completed',
      'token_refresh',
      'session_expired',
      'otp_challenge',
      'otp_failure'
    );
  END IF;
END$$;

CREATE TABLE IF NOT EXISTS public.auth_events (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event        public.auth_event_type NOT NULL,

  -- Nullable, and that is the point: a failed attempt against an address
  -- that is not registered has no user to point at, and those are precisely
  -- the attempts worth keeping.
  user_id      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  -- Copied, not joined. The public ID is immutable and the account may later
  -- be deleted; an audit row that loses its subject when the account goes is
  -- not an audit row.
  public_id    TEXT,
  full_name    TEXT,
  role         TEXT,
  email        TEXT,

  organization_id   UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  organization_name TEXT,
  organization_type TEXT,

  succeeded    BOOLEAN NOT NULL,
  -- "Wrong password", "account suspended", "account locked". Free text
  -- because the set grows, and a code nobody can read defeats the purpose.
  reason       TEXT,

  ip_address   TEXT,
  -- Derived from the IP at write time. Stored rather than resolved on read:
  -- a geo database updated next year would quietly rewrite history.
  city         TEXT,
  region       TEXT,
  country      TEXT,
  -- Only present on mobile, only when the user granted permission and the
  -- consent was recorded. Null everywhere else.
  gps_lat      NUMERIC(10,8),
  gps_lng      NUMERIC(11,8),

  device_type  TEXT,   -- mobile | tablet | desktop | unknown
  os           TEXT,
  client       TEXT,   -- browser name and version, or the app version
  user_agent   TEXT,

  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_auth_events_recent
  ON public.auth_events(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_auth_events_user
  ON public.auth_events(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_auth_events_public_id
  ON public.auth_events(public_id, created_at DESC);

-- Failures by address and by IP: the two questions asked when something
-- looks wrong, and both are slow without an index once this table is large.
CREATE INDEX IF NOT EXISTS idx_auth_events_failures
  ON public.auth_events(email, created_at DESC)
  WHERE succeeded = false;

CREATE INDEX IF NOT EXISTS idx_auth_events_ip
  ON public.auth_events(ip_address, created_at DESC);

-- ---------------------------------------------------------------------------
-- 2. Action events, made reviewable
-- ---------------------------------------------------------------------------

ALTER TABLE public.activity_logs
  -- Denormalised for the same reason as above: the feed must stay readable
  -- after an account is removed, and a join to a deleted row renders "user".
  ADD COLUMN IF NOT EXISTS actor_public_id TEXT,
  ADD COLUMN IF NOT EXISTS actor_name      TEXT,
  ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  -- What the fields were, and what they became. Only the fields that matter
  -- — a whole-row snapshot of every edit would make this table the largest
  -- in the database and still not say what changed.
  ADD COLUMN IF NOT EXISTS before_values   JSONB,
  ADD COLUMN IF NOT EXISTS after_values    JSONB,
  -- Required by the application for the actions that demand one: revealing a
  -- raw NIN or BVN, voiding a repayment, overriding a duplicate.
  ADD COLUMN IF NOT EXISTS reason          TEXT,
  ADD COLUMN IF NOT EXISTS city            TEXT,
  ADD COLUMN IF NOT EXISTS region          TEXT,
  ADD COLUMN IF NOT EXISTS country         TEXT,
  ADD COLUMN IF NOT EXISTS device_type     TEXT;

CREATE INDEX IF NOT EXISTS idx_activity_logs_actor_public_id
  ON public.activity_logs(actor_public_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_activity_logs_recent
  ON public.activity_logs(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_activity_logs_entity
  ON public.activity_logs(entity_type, entity_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 3. Append-only
-- ---------------------------------------------------------------------------
--
-- An audit trail that can be edited is a record of what someone was willing
-- to leave behind. These triggers make both tables insert-only for everyone,
-- including the service role the API runs as and the Super Admin.
--
-- Deliberately not a BEFORE trigger returning NULL, which would swallow the
-- change silently and report success. An exception is the only outcome that
-- tells the caller the write did not happen.

CREATE OR REPLACE FUNCTION public.audit_rows_are_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION
    'audit rows cannot be % (table %)', lower(TG_OP), TG_TABLE_NAME
    USING
      ERRCODE = 'restrict_violation',
      HINT = 'Audit entries are append-only. Record a correcting entry instead.';
END$$;

DROP TRIGGER IF EXISTS trg_auth_events_append_only ON public.auth_events;
CREATE TRIGGER trg_auth_events_append_only
  BEFORE UPDATE OR DELETE ON public.auth_events
  FOR EACH ROW
  EXECUTE FUNCTION public.audit_rows_are_immutable();

DROP TRIGGER IF EXISTS trg_activity_logs_append_only ON public.activity_logs;
CREATE TRIGGER trg_activity_logs_append_only
  BEFORE UPDATE OR DELETE ON public.activity_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.audit_rows_are_immutable();

COMMENT ON TABLE public.auth_events IS
  'Every authentication attempt, successful or not. Append-only: a trigger refuses UPDATE and DELETE for every writer including the service role.';

COMMENT ON COLUMN public.auth_events.user_id IS
  'Null for an attempt against an address that is not registered — which is exactly the attempt worth keeping.';
