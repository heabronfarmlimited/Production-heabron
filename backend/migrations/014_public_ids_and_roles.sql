-- 014_public_ids_and_roles.sql
--
-- Identity and authority: who a person is, and what they are allowed to do.
--
-- Three problems this closes, all of them from the Role IDs document:
--
--   1. Nobody has a visible identity. The activity feed says "login · user".
--      A field agent, an admin and a lender look identical in the log, so
--      "who did this" cannot be answered from the interface at all.
--
--   2. Every admin is effectively a super admin. `requireAdmin` accepts
--      super_admin, ops_admin and finance_admin alike, so a data-entry admin
--      can change fee terms, and a finance admin can edit the scoring model.
--
--   3. Every partner user is `partner_admin`, whatever organisation they
--      belong to. A lender, an insurer, a seed supplier and a grain buyer are
--      the same role to this system, which is why the partner portal can only
--      show one menu and one set of pages.
--
-- WHAT IS DELIBERATELY NOT DONE HERE
--
-- No value is added to the `app_role` enum. Postgres will not let a new enum
-- value be USED in the same transaction that adds it, and the Supabase SQL
-- editor runs a whole file as one transaction — so `ALTER TYPE ... ADD VALUE
-- 'admin'` followed by `UPDATE ... SET role = 'admin'` fails with "unsafe use
-- of new value". Splitting it across two files would work, but it is not
-- needed: the document's requirement is that an admin's capability comes from
-- their PERMISSION SETS, not from which admin role they hold. So the enum is
-- left alone, ops_admin and finance_admin keep working, and authority moves
-- into `admin_permission_sets` below. The interface calls them all "Admin".
--
-- Super Admin stays the one genuinely distinct role, as the document requires.

-- ---------------------------------------------------------------------------
-- 1. Partner organisation types
-- ---------------------------------------------------------------------------

-- A brand new type, so CREATE TYPE is safe — the transaction restriction
-- above applies only to adding values to a type that already exists.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'partner_org_type') THEN
    CREATE TYPE public.partner_org_type AS ENUM (
      'financial_institution',
      'insurance',
      'supplier',
      'processor'
    );
  END IF;
END$$;

-- The role a person holds INSIDE their partner organisation. Separate from
-- app_role, which says which portal they reach; this says what they may do
-- once inside it.
--
-- `decision` is one value, not four. The document lists Credit Officer,
-- Underwriter, Procurement Officer and Sales/Quotes as the decision role for
-- each partner type — the same authority wearing the name of its trade. The
-- label is derived from org_type for display; storing four values would let a
-- lender hold "Underwriter", which means nothing.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'partner_org_role') THEN
    CREATE TYPE public.partner_org_role AS ENUM (
      'org_admin',
      'decision',
      'analyst',
      'finance_officer'
    );
  END IF;
END$$;

ALTER TABLE public.partners
  -- Nullable on purpose. Existing partner organisations predate this column
  -- and nothing can honestly guess their type; an admin sets it, and the
  -- backend treats NULL as "financial_institution" for behaviour only, never
  -- writing that guess back as though it were a decision. See
  -- services/partners/orgType.js.
  ADD COLUMN IF NOT EXISTS org_type           public.partner_org_type,
  -- Sequential number used in the public ID (HB-FI-0003-U02 -> org 3).
  -- Allocated once, never reused, never changed.
  ADD COLUMN IF NOT EXISTS org_number         INTEGER,
  ADD COLUMN IF NOT EXISTS legal_name         TEXT,
  ADD COLUMN IF NOT EXISTS display_name       TEXT,
  ADD COLUMN IF NOT EXISTS cac_number         TEXT,
  ADD COLUMN IF NOT EXISTS regulator_licence  TEXT,
  ADD COLUMN IF NOT EXISTS licence_expires_on DATE,
  ADD COLUMN IF NOT EXISTS agreement_starts_on DATE,
  ADD COLUMN IF NOT EXISTS agreement_ends_on   DATE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_partners_org_number
  ON public.partners(org_number)
  WHERE org_number IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_partners_org_type
  ON public.partners(org_type);

-- ---------------------------------------------------------------------------
-- 2. The organisation role on a partner user
-- ---------------------------------------------------------------------------

ALTER TABLE public.user_roles
  ADD COLUMN IF NOT EXISTS org_role public.partner_org_role,
  -- Position of this person within their organisation, for the "U02" half of
  -- the public ID. Unique per organisation.
  ADD COLUMN IF NOT EXISTS org_user_number INTEGER;

CREATE UNIQUE INDEX IF NOT EXISTS uq_user_roles_org_user_number
  ON public.user_roles(partner_id, org_user_number)
  WHERE partner_id IS NOT NULL AND org_user_number IS NOT NULL;

-- Every existing partner user becomes their organisation's Org Admin. They
-- are the only account their organisation has, and leaving org_role NULL
-- would lock them out of their own team page the moment the gate goes live.
UPDATE public.user_roles
   SET org_role = 'org_admin'
 WHERE partner_id IS NOT NULL
   AND org_role IS NULL
   AND role IN ('partner_admin', 'partner_analyst');

-- ---------------------------------------------------------------------------
-- 3. Admin permission sets
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'admin_permission_set') THEN
    CREATE TYPE public.admin_permission_set AS ENUM (
      'operations',    -- farmers, cooperatives, agents, applications, change requests, yield
      'finance',       -- financing, disbursements, repayments, settlements, commissions
      'partnerships',  -- partner onboarding (prepare only), referrals, agreements (view)
      'data_quality',  -- duplicate flags, corrections, verification queues
      'reporting'      -- read-only dashboards and exports
    );
  END IF;
END$$;

CREATE TABLE IF NOT EXISTS public.admin_permission_sets (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  permission_set public.admin_permission_set NOT NULL,
  -- Who granted it. The document forbids a sub-admin granting permissions, so
  -- this should always be a super admin; it is recorded rather than assumed.
  granted_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  granted_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, permission_set)
);

CREATE INDEX IF NOT EXISTS idx_admin_permission_sets_user
  ON public.admin_permission_sets(user_id);

-- Backfill from the roles they already hold, so nobody loses access the
-- moment the permission gate is enforced.
--
-- ops_admin     -> operations + data_quality  (they run the verification queues today)
-- finance_admin -> finance
-- Reporting goes to both: every admin can already see the dashboards, and
-- taking that away is not what this change is for.
INSERT INTO public.admin_permission_sets (user_id, permission_set)
SELECT ur.user_id, s.permission_set
  FROM public.user_roles ur
 CROSS JOIN LATERAL (
   SELECT unnest(
     CASE ur.role
       WHEN 'ops_admin'     THEN ARRAY['operations','data_quality','reporting']
       WHEN 'finance_admin' THEN ARRAY['finance','reporting']
       ELSE ARRAY[]::TEXT[]
     END
   )::public.admin_permission_set
 ) AS s(permission_set)
 WHERE ur.role IN ('ops_admin', 'finance_admin')
ON CONFLICT (user_id, permission_set) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 4. Public IDs
-- ---------------------------------------------------------------------------
--
-- Format: HB-[ROLE]-[SCOPE]-[NUMBER]
--
--   HB-SA-0001          super admin
--   HB-AD-0007          admin (sub-admin)
--   HB-FA-NAS-0042      field agent, registered in Nasarawa
--   HB-FI-0003-U02      user 2 of financial institution 3
--   HB-IN-0002-U01      insurance partner
--   HB-SU-0005-U03      supplier
--   HB-PA-0001-U01      processor / aggregator
--   HB-RS-0014          researcher (phase 6)
--
-- Immutable: never reused, never changed, not even when the account is
-- suspended or deleted, because the ID is what the audit trail points at. A
-- trigger below refuses any update once it is set.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS public_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_public_id
  ON public.profiles(public_id)
  WHERE public_id IS NOT NULL;

-- Counters, one row per scope. Field agents run a single sequence per state
-- ("FA:NAS"), partner users one per organisation ("ORG:3"), everyone else one
-- per role code ("SA", "AD", "RS"), and organisation numbers their own
-- ("ORGNO").
CREATE TABLE IF NOT EXISTS public.public_id_counters (
  scope_key  TEXT PRIMARY KEY,
  next_value INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Allocates the next number for a scope and returns it.
--
-- INSERT ... ON CONFLICT DO UPDATE is a single statement, so two accounts
-- approved at the same instant cannot receive the same number — which matters
-- because the unique index above would otherwise turn a race into a failed
-- approval, and the second admin would see an error they cannot explain.
CREATE OR REPLACE FUNCTION public.next_public_id_seq(p_scope_key TEXT)
RETURNS INTEGER
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO public.public_id_counters AS c (scope_key, next_value, updated_at)
       VALUES (p_scope_key, 2, now())
  ON CONFLICT (scope_key) DO UPDATE
          SET next_value = c.next_value + 1,
              updated_at = now()
    RETURNING c.next_value - 1;
$$;

-- Note on the RETURNING above: on a fresh insert the row holds 2 and the
-- expression yields 1; on a conflict the row has already been incremented and
-- the expression yields the value this caller owns. Both paths return the
-- number allocated to this caller and never hand the same one out twice.

GRANT EXECUTE ON FUNCTION public.next_public_id_seq(TEXT) TO authenticated, service_role;

-- Immutability. The ID is the handle the audit log keeps; letting it change
-- would silently re-point every past entry at a different person.
CREATE OR REPLACE FUNCTION public.profiles_public_id_is_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.public_id IS NOT NULL AND NEW.public_id IS DISTINCT FROM OLD.public_id THEN
    RAISE EXCEPTION
      'public_id is immutable (% cannot become %)', OLD.public_id, NEW.public_id
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END$$;

DROP TRIGGER IF EXISTS trg_profiles_public_id_immutable ON public.profiles;
CREATE TRIGGER trg_profiles_public_id_immutable
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.profiles_public_id_is_immutable();

-- ---------------------------------------------------------------------------
-- 5. Field agent registration state
-- ---------------------------------------------------------------------------
--
-- The state code in a field agent's ID is the state they REGISTERED in, and
-- it never changes. `profiles.state` is the agent's current assignment area
-- and does change when they move, so the two cannot be the same column — read
-- the ID from the live state and an agent who transfers appears to have been
-- renumbered.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS registration_state TEXT;

UPDATE public.profiles p
   SET registration_state = p.state
  FROM public.user_roles ur
 WHERE ur.user_id = p.user_id
   AND ur.role = 'field_agent'
   AND p.registration_state IS NULL
   AND p.state IS NOT NULL;

COMMENT ON COLUMN public.profiles.registration_state IS
  'The state an agent registered in. Frozen at approval and used for the public ID; profiles.state is their current assignment area and may change.';

COMMENT ON COLUMN public.profiles.public_id IS
  'HB-[ROLE]-[SCOPE]-[NUMBER]. Allocated at account approval, unique, immutable, never reused.';
