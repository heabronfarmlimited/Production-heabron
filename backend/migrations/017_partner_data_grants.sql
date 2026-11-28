-- 017_partner_data_grants.sql
--
-- A partner sees nothing until an administrator hands them a list.
--
-- WHAT IT IS TODAY
--
-- `GET /partner/cooperatives` and `GET /partner/farmers` return the whole
-- platform. Every cooperative, every farmer, with names, states, crops,
-- credit scores and tiers — to any signed-in partner user, including one
-- that has never financed anything. The search, portfolio and watchlist
-- pages are scoped to forwarded financing; the browse pages are not, and
-- they are the ones with the complete list in them.
--
-- That is the wrong default twice over. These are smallholders' records: the
-- platform holds their names, their land, their income and their debts, and
-- a farmer consented to Heabron collecting it, not to every institution on
-- the platform reading it. And commercially, the whole list is the asset —
-- a lender who can browse all of it does not need the referrals.
--
-- WHAT THIS BUILDS
--
-- Two tables and one rule.
--
--   partner_data_requests  a partner asks: these states, this crop, this
--                          tier or better, this many records, for this
--                          stated purpose.
--
--   partner_data_grants    the administrator answers with named records.
--                          Not a saved search — a fixed set of rows, each
--                          one a decision, each one revocable, each one
--                          expiring.
--
-- The rule: a partner's visible set is the union of what they have been
-- granted and what they are actually financing. Financing is included
-- because a lender must be able to see a borrower whose loan they are
-- carrying, and removing that would break the portfolio the day this ships.
--
-- CONSENT IS A PRECONDITION, NOT A FORMALITY
--
-- A farmer's consent record carries `third_party_sharing`. A grant covering
-- a farmer who did not agree to that would be the platform disclosing data
-- it was not given permission to disclose — so the grant path checks it, and
-- the check lives in the service rather than here because it needs the
-- consent rules, not just a column.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'partner_data_request_status') THEN
    CREATE TYPE public.partner_data_request_status AS ENUM (
      'pending',
      'approved',
      'partially_approved',  -- some records granted, some withheld
      'declined',
      'cancelled'            -- withdrawn by the partner before a decision
    );
  END IF;
END$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'partner_grant_scope') THEN
    CREATE TYPE public.partner_grant_scope AS ENUM ('farmer', 'cooperative');
  END IF;
END$$;

-- ---------------------------------------------------------------------------
-- The request
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.partner_data_requests (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id    UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  requested_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  -- Required, and deliberately free text. "Why do you want these records"
  -- is the question an administrator is actually answering, and a dropdown
  -- of four options would be answered by picking the first one.
  purpose       TEXT NOT NULL,
  -- What they asked for: { states: [], lgas: [], crops: [], minTier: 'B',
  -- maxRecords: 50, scope: 'farmer' }. JSONB because the shape of a request
  -- will change and a column per filter would need a migration each time.
  criteria      JSONB NOT NULL DEFAULT '{}'::jsonb,
  status        public.partner_data_request_status NOT NULL DEFAULT 'pending',
  decided_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_at    TIMESTAMPTZ,
  decision_note TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partner_data_requests_queue
  ON public.partner_data_requests(status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_partner_data_requests_partner
  ON public.partner_data_requests(partner_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- The grant
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.partner_data_grants (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id  UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  scope       public.partner_grant_scope NOT NULL,
  -- No foreign key: `scope` decides which table this points at, and a column
  -- cannot reference two. Referential integrity is kept by the delete
  -- triggers below rather than left to hope.
  entity_id   UUID NOT NULL,
  request_id  UUID REFERENCES public.partner_data_requests(id) ON DELETE SET NULL,
  granted_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  granted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Null means open-ended. An expiry is better practice and the admin screen
  -- offers one, but a lender carrying a three-year loan needs access for as
  -- long as the loan runs, so it cannot be mandatory.
  expires_at  TIMESTAMPTZ,
  revoked_at  TIMESTAMPTZ,
  revoked_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  revoke_reason TEXT,
  -- Recorded at grant time: which consent record permitted the disclosure.
  -- Kept so that months later it is answerable WHY this was lawful, not just
  -- that somebody approved it.
  consent_record_id UUID REFERENCES public.consent_records(id) ON DELETE SET NULL
);

-- One live grant per partner per record. Re-granting something already
-- granted should update the existing row, not stack duplicates that each
-- have to be revoked separately — which is how a "revoked" record stays
-- visible through a second grant nobody remembered.
CREATE UNIQUE INDEX IF NOT EXISTS uq_partner_grant_live
  ON public.partner_data_grants(partner_id, scope, entity_id)
  WHERE revoked_at IS NULL;

-- The lookup every partner request makes.
CREATE INDEX IF NOT EXISTS idx_partner_grants_scope
  ON public.partner_data_grants(partner_id, scope)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_partner_grants_entity
  ON public.partner_data_grants(entity_id);

-- ---------------------------------------------------------------------------
-- A deleted record must not stay granted
-- ---------------------------------------------------------------------------
--
-- `entity_id` has no foreign key because it points at one of two tables
-- depending on `scope`. Without these, deleting a farmer would leave a live
-- grant behind, and the next farmer to be issued that UUID — or a restored
-- backup — would be visible to a partner nobody granted it to.

CREATE OR REPLACE FUNCTION public.revoke_grants_for_deleted_entity()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  DELETE FROM public.partner_data_grants
   WHERE entity_id = OLD.id
     AND scope = TG_ARGV[0]::public.partner_grant_scope;
  RETURN OLD;
END$$;

DROP TRIGGER IF EXISTS trg_grants_follow_farmer_delete ON public.farmers;
CREATE TRIGGER trg_grants_follow_farmer_delete
  AFTER DELETE ON public.farmers
  FOR EACH ROW
  EXECUTE FUNCTION public.revoke_grants_for_deleted_entity('farmer');

DROP TRIGGER IF EXISTS trg_grants_follow_cooperative_delete ON public.cooperatives;
CREATE TRIGGER trg_grants_follow_cooperative_delete
  AFTER DELETE ON public.cooperatives
  FOR EACH ROW
  EXECUTE FUNCTION public.revoke_grants_for_deleted_entity('cooperative');

COMMENT ON TABLE public.partner_data_grants IS
  'Records an administrator has disclosed to a partner. A partner''s visible set is these plus whatever they are financing — never the whole platform.';

COMMENT ON COLUMN public.partner_data_grants.consent_record_id IS
  'The consent that permitted this disclosure, captured at grant time so the lawful basis is answerable later.';
