-- 028 — the researcher portal
--
-- RUN 027 FIRST — it adds the 'researcher' label this subsystem needs.
--
-- A researcher registers from the public entry page, is reviewed by an
-- administrator, accepts terms, discovers what data exists, asks for
-- access to a slice of it, is granted some or none of what they asked
-- for, builds a query inside that grant, pays per unique farmer record,
-- and downloads what they paid for. Every step is audited.
--
-- THE TWO APPROVALS ARE SEPARATE, DELIBERATELY
--
-- `researcher_profiles.status` says whether this person may sign in at
-- all. `researcher_access_grants` says what data they may touch. They are
-- different decisions made at different times on different evidence, and
-- the brief is explicit that they must not be collapsed. An approved
-- researcher with no grants can browse the catalogue and nothing else.
--
-- THE GRANT IS THE AUTHORITY, NOT THE REQUEST
--
-- A researcher asks for datasets, fields, geography and a period in a
-- `data_access_request`. What an administrator actually allows is written
-- separately into `researcher_access_grants`, which may be narrower than
-- what was asked and carries its own expiry. Query execution reads the
-- grant and never the request — otherwise asking for something would be
-- most of the way to getting it.
--
-- NOBODY IS BILLED TWICE FOR THE SAME RECORD
--
-- The unit of sale is a unique farmer record. `research_billed_records`
-- is the ledger of which ones a researcher has already paid for, so a
-- repeated query, a retry after a failure, or a second download bills
-- nothing. See the comment on that table for the scope rule.
--
-- Safe to re-run.

BEGIN;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'researcher_status') THEN
    CREATE TYPE public.researcher_status AS ENUM (
      'draft',            -- registered, application not yet submitted
      'submitted',        -- with Heabron, not yet picked up
      'pending_review',   -- a reviewer has it
      'more_info',        -- sent back to the researcher with questions
      'approved',
      'rejected',
      'suspended'         -- was approved; access withdrawn
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'research_access_class') THEN
    CREATE TYPE public.research_access_class AS ENUM (
      'open_aggregate',   -- any approved researcher may query, aggregated only
      'restricted',       -- needs an explicit grant
      'protected'         -- needs a grant AND a separate senior decision
    );
  END IF;

  -- The finest grain an output may be cut to. 'record' is row-level and is
  -- never the default; it exists so a grant can say "no, not that".
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'research_aggregation') THEN
    CREATE TYPE public.research_aggregation AS ENUM (
      'national', 'state', 'lga', 'cooperative', 'record'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'research_request_status') THEN
    CREATE TYPE public.research_request_status AS ENUM (
      'submitted', 'under_review', 'more_info', 'approved',
      'partially_approved', 'rejected', 'withdrawn'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'research_grant_status') THEN
    CREATE TYPE public.research_grant_status AS ENUM ('active', 'suspended', 'expired', 'revoked');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'research_query_status') THEN
    CREATE TYPE public.research_query_status AS ENUM (
      'draft',            -- being built
      'previewed',        -- counted and priced, nothing charged
      'awaiting_payment',
      'paid',
      'executing',
      'completed',
      'failed',
      'cancelled'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'research_invoice_status') THEN
    CREATE TYPE public.research_invoice_status AS ENUM (
      'draft', 'awaiting_payment', 'paid', 'institutional', 'void', 'failed'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'research_project_status') THEN
    CREATE TYPE public.research_project_status AS ENUM ('active', 'completed', 'archived');
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 1. The researcher, and their application
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.researcher_profiles (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  public_id           TEXT UNIQUE,

  -- Who they are and who vouches for them. Institution and discipline are
  -- the whole basis of the review, so they are not optional.
  institution         TEXT NOT NULL,
  department          TEXT,
  designation         TEXT,
  country             TEXT NOT NULL DEFAULT 'Nigeria',
  discipline          TEXT NOT NULL,

  -- What they say they are going to do. Reviewed as written, and kept,
  -- because a grant is only defensible against the purpose it was given for.
  research_title      TEXT NOT NULL,
  research_objective  TEXT NOT NULL,
  intended_use        TEXT NOT NULL,
  supporting_doc_url  TEXT,

  status              public.researcher_status NOT NULL DEFAULT 'draft',
  submitted_at        TIMESTAMPTZ,
  reviewed_by         UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at         TIMESTAMPTZ,
  -- Shown to the researcher. The reason for a rejection or a request for
  -- more information is the next action, so it is not an internal note.
  decision_reason     TEXT,

  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- A decision has to have a decider. Without this a row can sit in
  -- 'approved' with nobody's name against it, which is exactly the record
  -- an audit asks for first.
  CONSTRAINT researcher_profiles_decision_has_reviewer CHECK (
    (status IN ('approved', 'rejected', 'more_info', 'suspended'))
      = (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
  ),
  CONSTRAINT researcher_profiles_rejection_has_reason CHECK (
    status NOT IN ('rejected', 'more_info') OR length(btrim(coalesce(decision_reason, ''))) > 0
  )
);

CREATE INDEX IF NOT EXISTS idx_researcher_profiles_status
  ON public.researcher_profiles(status, submitted_at DESC);
-- The administrator's queue.
CREATE INDEX IF NOT EXISTS idx_researcher_profiles_queue
  ON public.researcher_profiles(submitted_at)
  WHERE status IN ('submitted', 'pending_review', 'more_info');

-- ---------------------------------------------------------------------------
-- 2. Terms, and who accepted which version
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.research_terms (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version        TEXT NOT NULL UNIQUE,
  body           TEXT NOT NULL,
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  is_current     BOOLEAN NOT NULL DEFAULT false,
  created_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Exactly one current version, enforced rather than remembered.
CREATE UNIQUE INDEX IF NOT EXISTS uq_research_terms_current
  ON public.research_terms((is_current)) WHERE is_current;

CREATE TABLE IF NOT EXISTS public.research_terms_acceptances (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  researcher_id UUID NOT NULL REFERENCES public.researcher_profiles(id) ON DELETE CASCADE,
  terms_id      UUID NOT NULL REFERENCES public.research_terms(id) ON DELETE RESTRICT,
  accepted_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  ip_address    TEXT,
  user_agent    TEXT,
  UNIQUE (researcher_id, terms_id)
);

-- ---------------------------------------------------------------------------
-- 3. The catalogue
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.research_datasets (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code               TEXT NOT NULL UNIQUE,
  name               TEXT NOT NULL,
  description        TEXT NOT NULL,
  category           TEXT NOT NULL,

  access_class       public.research_access_class NOT NULL DEFAULT 'restricted',
  -- The finest cut this dataset may ever be served at, whatever a grant
  -- says. A grant can narrow it; nothing can widen it.
  max_granularity    public.research_aggregation NOT NULL DEFAULT 'state',

  -- Which real tables stand behind it. Text, not a foreign key: it is
  -- documentation for whoever maintains the catalogue, and it is what
  -- stops an entry being invented for data that does not exist.
  source_tables      TEXT[] NOT NULL DEFAULT '{}',

  geography_note     TEXT,
  period_start       DATE,
  period_end         DATE,
  update_frequency   TEXT,
  last_refreshed_at  TIMESTAMPTZ,
  -- Provenance, shown on every result. The brief is firm that estimated or
  -- self-reported figures must not be presented as independently verified.
  verification_note  TEXT,
  limitations        TEXT,
  restrictions       TEXT,
  requires_extra_approval BOOLEAN NOT NULL DEFAULT false,

  is_published       BOOLEAN NOT NULL DEFAULT false,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_research_datasets_published
  ON public.research_datasets(category, name) WHERE is_published;

CREATE TABLE IF NOT EXISTS public.research_dataset_fields (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id    UUID NOT NULL REFERENCES public.research_datasets(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  label         TEXT NOT NULL,
  data_type     TEXT NOT NULL,
  description   TEXT,
  -- Never served to a researcher by ordinary access, whatever is granted.
  -- NIN, BVN, phone, exact coordinates. Present in the catalogue so the
  -- documentation is honest about what the platform holds, absent from
  -- every result.
  is_restricted BOOLEAN NOT NULL DEFAULT false,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  UNIQUE (dataset_id, name)
);

-- ---------------------------------------------------------------------------
-- 4. Projects
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.research_projects (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  researcher_id UUID NOT NULL REFERENCES public.researcher_profiles(id) ON DELETE CASCADE,
  title         TEXT NOT NULL,
  objective     TEXT,
  discipline    TEXT,
  period_start  DATE,
  period_end    DATE,
  status        public.research_project_status NOT NULL DEFAULT 'active',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT research_projects_period_ordered CHECK (
    period_start IS NULL OR period_end IS NULL OR period_end >= period_start
  )
);

CREATE INDEX IF NOT EXISTS idx_research_projects_researcher
  ON public.research_projects(researcher_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 5. Asking for access
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.data_access_requests (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  researcher_id   UUID NOT NULL REFERENCES public.researcher_profiles(id) ON DELETE CASCADE,
  project_id      UUID REFERENCES public.research_projects(id) ON DELETE SET NULL,
  request_no      TEXT UNIQUE,

  purpose         TEXT NOT NULL,
  justification   TEXT NOT NULL,
  crops           TEXT[] NOT NULL DEFAULT '{}',
  states          TEXT[] NOT NULL DEFAULT '{}',
  period_start    DATE,
  period_end      DATE,
  aggregation     public.research_aggregation NOT NULL DEFAULT 'state',

  status          public.research_request_status NOT NULL DEFAULT 'submitted',
  decided_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_at      TIMESTAMPTZ,
  decision_reason TEXT,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT data_access_requests_decision_has_decider CHECK (
    (status IN ('approved', 'partially_approved', 'rejected', 'more_info'))
      = (decided_by IS NOT NULL AND decided_at IS NOT NULL)
  ),
  CONSTRAINT data_access_requests_refusal_has_reason CHECK (
    status NOT IN ('rejected', 'more_info', 'partially_approved')
      OR length(btrim(coalesce(decision_reason, ''))) > 0
  )
);

CREATE INDEX IF NOT EXISTS idx_data_access_requests_researcher
  ON public.data_access_requests(researcher_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_data_access_requests_queue
  ON public.data_access_requests(created_at)
  WHERE status IN ('submitted', 'under_review', 'more_info');

CREATE TABLE IF NOT EXISTS public.data_access_request_items (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id  UUID NOT NULL REFERENCES public.data_access_requests(id) ON DELETE CASCADE,
  dataset_id  UUID NOT NULL REFERENCES public.research_datasets(id) ON DELETE RESTRICT,
  fields      TEXT[] NOT NULL DEFAULT '{}',
  UNIQUE (request_id, dataset_id)
);

-- ---------------------------------------------------------------------------
-- 6. What was actually allowed
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.researcher_access_grants (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  researcher_id   UUID NOT NULL REFERENCES public.researcher_profiles(id) ON DELETE CASCADE,
  dataset_id      UUID NOT NULL REFERENCES public.research_datasets(id) ON DELETE CASCADE,
  -- The request it came from, for the audit trail. Nullable because an
  -- administrator may grant access without one having been asked for.
  request_id      UUID REFERENCES public.data_access_requests(id) ON DELETE SET NULL,

  -- Empty means every non-restricted field in the dataset. A list narrows it.
  allowed_fields  TEXT[] NOT NULL DEFAULT '{}',
  -- Empty means no geographic restriction beyond the dataset's own.
  states          TEXT[] NOT NULL DEFAULT '{}',
  crops           TEXT[] NOT NULL DEFAULT '{}',
  period_start    DATE,
  period_end      DATE,
  max_granularity public.research_aggregation NOT NULL DEFAULT 'state',

  purpose         TEXT,
  status          public.research_grant_status NOT NULL DEFAULT 'active',
  expires_at      TIMESTAMPTZ,

  granted_by      UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  granted_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  revoked_at      TIMESTAMPTZ,
  revoke_reason   TEXT,

  UNIQUE (researcher_id, dataset_id),
  CONSTRAINT researcher_access_grants_revoked_has_who CHECK (
    (status = 'revoked') = (revoked_by IS NOT NULL AND revoked_at IS NOT NULL)
  ),
  CONSTRAINT researcher_access_grants_period_ordered CHECK (
    period_start IS NULL OR period_end IS NULL OR period_end >= period_start
  )
);

CREATE INDEX IF NOT EXISTS idx_researcher_grants_live
  ON public.researcher_access_grants(researcher_id, dataset_id)
  WHERE status = 'active';

-- ---------------------------------------------------------------------------
-- 7. Queries
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.research_queries (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  researcher_id     UUID NOT NULL REFERENCES public.researcher_profiles(id) ON DELETE CASCADE,
  project_id        UUID REFERENCES public.research_projects(id) ON DELETE SET NULL,
  dataset_id        UUID NOT NULL REFERENCES public.research_datasets(id) ON DELETE RESTRICT,
  query_no          TEXT UNIQUE,

  -- Fields, filters, geography, period, aggregation. JSON because the shape
  -- differs per dataset; validated in the application against the grant and
  -- the dataset's declared fields before anything is counted or run.
  spec              JSONB NOT NULL DEFAULT '{}'::jsonb,

  -- What the preview found, and what it would cost. Both frozen onto the row
  -- at preview so the price a researcher agreed to cannot drift underneath
  -- them between previewing and paying.
  matched_records   INTEGER,
  billable_records  INTEGER,
  rate_ngn          NUMERIC(12,2),
  amount_ngn        NUMERIC(14,2),
  priced_at         TIMESTAMPTZ,

  status            public.research_query_status NOT NULL DEFAULT 'draft',
  executed_at       TIMESTAMPTZ,
  failure_reason    TEXT,

  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT research_queries_priced_together CHECK (
    (priced_at IS NULL) = (billable_records IS NULL AND rate_ngn IS NULL AND amount_ngn IS NULL)
  ),
  CONSTRAINT research_queries_counts_non_negative CHECK (
    coalesce(matched_records, 0) >= 0 AND coalesce(billable_records, 0) >= 0
  ),
  CONSTRAINT research_queries_executed_when_done CHECK (
    (status IN ('completed', 'failed')) = (executed_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_research_queries_researcher
  ON public.research_queries(researcher_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_research_queries_project
  ON public.research_queries(project_id) WHERE project_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 8. Invoices
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.research_invoices (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  researcher_id   UUID NOT NULL REFERENCES public.researcher_profiles(id) ON DELETE RESTRICT,
  query_id        UUID REFERENCES public.research_queries(id) ON DELETE SET NULL,
  invoice_no      TEXT UNIQUE,

  record_count    INTEGER NOT NULL CHECK (record_count >= 0),
  rate_ngn        NUMERIC(12,2) NOT NULL CHECK (rate_ngn >= 0),
  amount_ngn      NUMERIC(14,2) NOT NULL CHECK (amount_ngn >= 0),

  status          public.research_invoice_status NOT NULL DEFAULT 'draft',
  -- Who took the money and what they called the transaction. Verified
  -- server-side against the provider; a browser saying "success" is not
  -- payment and never sets this.
  provider        TEXT,
  provider_ref    TEXT,
  verified_at     TIMESTAMPTZ,
  verified_amount_ngn NUMERIC(14,2),
  -- Set when an administrator settles it against an institutional account
  -- instead of a card.
  settled_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  settled_note    TEXT,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- Paid means verified. The two cannot come apart, because everything
  -- downstream — execution, results, export — reads nothing but the status.
  CONSTRAINT research_invoices_paid_is_verified CHECK (
    (status = 'paid') = (verified_at IS NOT NULL)
  ),
  CONSTRAINT research_invoices_institutional_has_settler CHECK (
    (status = 'institutional') = (settled_by IS NOT NULL)
  )
);

-- One provider transaction settles one invoice. Without this a replayed
-- callback could mark a second invoice paid off one payment.
CREATE UNIQUE INDEX IF NOT EXISTS uq_research_invoices_provider_ref
  ON public.research_invoices(provider, provider_ref)
  WHERE provider_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_research_invoices_researcher
  ON public.research_invoices(researcher_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 9. The ledger that stops double charging
-- ---------------------------------------------------------------------------
/*
 * One row per farmer record a researcher has paid for, in a dataset.
 *
 * SCOPE: (researcher, dataset, farmer). Having bought a farmer's row in the
 * production dataset, that researcher is never billed for it again there —
 * not on a repeated query, not on a retry after a failure, not on a second
 * download. The same farmer in a different dataset is a different record
 * and is billed once on its own.
 *
 * This is the "charge once per unique farmer record" rule the brief asks
 * for, and the scope is the part that is a commercial decision rather than
 * a technical one. It is written here in one place so it can be changed in
 * one place.
 *
 * The unique constraint is the enforcement. Billing counts rows that are
 * NOT already here; the insert then runs ON CONFLICT DO NOTHING, so two
 * concurrent payments for overlapping queries cannot both bill the overlap.
 */
CREATE TABLE IF NOT EXISTS public.research_billed_records (
  researcher_id UUID NOT NULL REFERENCES public.researcher_profiles(id) ON DELETE CASCADE,
  dataset_id    UUID NOT NULL REFERENCES public.research_datasets(id) ON DELETE CASCADE,
  farmer_id     UUID NOT NULL REFERENCES public.farmers(id) ON DELETE CASCADE,
  invoice_id    UUID REFERENCES public.research_invoices(id) ON DELETE SET NULL,
  billed_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (researcher_id, dataset_id, farmer_id)
);

CREATE INDEX IF NOT EXISTS idx_research_billed_invoice
  ON public.research_billed_records(invoice_id) WHERE invoice_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 10. Exports
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.research_exports (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  researcher_id UUID NOT NULL REFERENCES public.researcher_profiles(id) ON DELETE CASCADE,
  query_id      UUID NOT NULL REFERENCES public.research_queries(id) ON DELETE CASCADE,
  format        TEXT NOT NULL CHECK (format IN ('csv', 'xlsx', 'pdf')),
  row_count     INTEGER NOT NULL CHECK (row_count >= 0),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_research_exports_query
  ON public.research_exports(query_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Document numbers
-- ---------------------------------------------------------------------------
/*
 * One function per table, not one function switching on TG_ARGV.
 *
 * plpgsql resolves the whole IF expression before testing it, so a shared
 * function saying `TG_ARGV[0] = 'request' AND NEW.request_no IS NULL`
 * fails with 'record "new" has no field "request_no"' on every table that
 * has no such column — including the one the branch was never meant to
 * run for. Four small functions have no cleverness to go wrong.
 */
CREATE OR REPLACE FUNCTION public.assign_research_request_no()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.request_no IS NULL THEN
    NEW.request_no := 'RSQ-' || LPAD(public.next_public_id_seq('RSQ')::TEXT, 4, '0');
  END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.assign_research_query_no()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.query_no IS NULL THEN
    NEW.query_no := 'RQY-' || LPAD(public.next_public_id_seq('RQY')::TEXT, 4, '0');
  END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.assign_research_invoice_no()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.invoice_no IS NULL THEN
    NEW.invoice_no := 'RINV-' || LPAD(public.next_public_id_seq('RINV')::TEXT, 4, '0');
  END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.assign_researcher_public_id()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.public_id IS NULL THEN
    NEW.public_id := 'HB-RS-' || LPAD(public.next_public_id_seq('RS')::TEXT, 4, '0');
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_research_request_no ON public.data_access_requests;
CREATE TRIGGER trg_research_request_no BEFORE INSERT ON public.data_access_requests
  FOR EACH ROW EXECUTE FUNCTION public.assign_research_request_no();

DROP TRIGGER IF EXISTS trg_research_query_no ON public.research_queries;
CREATE TRIGGER trg_research_query_no BEFORE INSERT ON public.research_queries
  FOR EACH ROW EXECUTE FUNCTION public.assign_research_query_no();

DROP TRIGGER IF EXISTS trg_research_invoice_no ON public.research_invoices;
CREATE TRIGGER trg_research_invoice_no BEFORE INSERT ON public.research_invoices
  FOR EACH ROW EXECUTE FUNCTION public.assign_research_invoice_no();

DROP TRIGGER IF EXISTS trg_researcher_public_id ON public.researcher_profiles;
CREATE TRIGGER trg_researcher_public_id BEFORE INSERT ON public.researcher_profiles
  FOR EACH ROW EXECUTE FUNCTION public.assign_researcher_public_id();

-- ---------------------------------------------------------------------------
-- A grant that has run out is not an active grant
-- ---------------------------------------------------------------------------
/*
 * Expiry is a date, and a date passes without anybody writing a row. A
 * query that checked only `status = 'active'` would keep serving data on a
 * grant that ran out last month, so execution checks the date as well —
 * this function is what both the application and any report should use so
 * there is one answer to "is this grant live".
 */
CREATE OR REPLACE FUNCTION public.research_grant_is_live(g public.researcher_access_grants)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$
  SELECT g.status = 'active' AND (g.expires_at IS NULL OR g.expires_at > now());
$$;

-- ---------------------------------------------------------------------------
-- Settings this portal reads
-- ---------------------------------------------------------------------------
-- ₦500 per unique farmer record is a proposal pending commercial approval,
-- so it lives in platform_settings where an administrator can change it,
-- not in code. The minimum group size is the small-cell rule: an aggregate
-- covering fewer farmers than this is suppressed, because a "group" of one
-- is that farmer's own record with a label on it.
INSERT INTO public.platform_settings (key, value, description) VALUES
  ('research.price_per_record_ngn', '500'::jsonb,
   'Naira charged per unique farmer record delivered to a researcher.'),
  ('research.min_group_size', '5'::jsonb,
   'Smallest number of farmers an aggregated cell may cover before it is suppressed.')
ON CONFLICT (key) DO NOTHING;

COMMIT;
