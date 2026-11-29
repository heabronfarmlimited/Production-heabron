-- 021_partner_modules.sql
--
-- THE WORK THE NON-LENDING PARTNERS ACTUALLY DO
--
-- The partner portal was built for lenders. Insurers, input suppliers and
-- processors could be onboarded as their own organisation types and given
-- their own navigation, but every item in that navigation led to a page
-- saying the module did not exist. This is the schema behind those six
-- modules:
--
--   insurance   policies, claims
--   supplier    catalogue (products + price lists), orders
--   processor   intake, batches
--
-- ONE RULE RUNS THROUGH ALL OF IT
--
-- A partner may only write a row against a farmer or cooperative that an
-- administrator has disclosed to them. That is the gate migration 017 set
-- up, and nothing here is allowed to be a way around it: you cannot learn
-- that FM-OY-000412-3 exists by writing an insurance policy against the id
-- and seeing whether it is accepted.
--
-- The check is in the API, in `assertWritableSubject`, because it depends on
-- the caller's token. What the database does is make the shape of the data
-- make that check possible and make it obvious when it has been skipped:
-- every table here carries `partner_id`, every subject reference is a real
-- foreign key, and a row can never reference two subjects at once.
--
-- DOCUMENT NUMBERS
--
-- Policies, claims, orders, intake notes and batches all get a readable
-- number for the same reason farmers and cooperatives did in 019: these are
-- quoted down a phone line and written on paper. They run per partner —
-- POL-0001 is this insurer's first policy, not the platform's — because a
-- partner numbering their own documents from 1 is what every one of these
-- organisations already does, and a global sequence would leak how much
-- business other partners are doing.

BEGIN;

-- ---------------------------------------------------------------------------
-- Shared helpers
-- ---------------------------------------------------------------------------

/**
 * Keeps `updated_at` honest.
 *
 * Set by the database rather than the API so a row touched by a script, a
 * migration or psql is still stamped. Several tables below are edited from
 * more than one place.
 */
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

/**
 * The next document number for one partner, as `PREFIX-0001`.
 *
 * Uses `next_public_id_seq` from migration 014 — one INSERT ... ON CONFLICT
 * DO UPDATE RETURNING — so two users in the same organisation saving at the
 * same instant cannot be handed the same number. The counter only ever goes
 * up, so a number spent on a document that is later deleted stays spent.
 */
CREATE OR REPLACE FUNCTION public.next_partner_doc_no(p_prefix TEXT, p_partner UUID)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  seq BIGINT;
BEGIN
  seq := public.next_public_id_seq(p_prefix || ':' || p_partner::TEXT);
  RETURN p_prefix || '-' || LPAD(seq::TEXT, 4, '0');
END;
$$;

-- ===========================================================================
-- INSURANCE
-- ===========================================================================

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'insurance_cover_type') THEN
    CREATE TYPE public.insurance_cover_type AS ENUM (
      'index',        -- pays on a weather/area index, not on an inspection
      'multi_peril',  -- named bundle, assessed per claim
      'named_peril'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'insurance_policy_status') THEN
    CREATE TYPE public.insurance_policy_status AS ENUM (
      'quoted',     -- priced, not yet accepted
      'active',
      'expired',    -- ran to the end of its season
      'cancelled',  -- ended early by the insurer or the insured
      'lapsed'      -- premium unpaid
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'insurance_claim_status') THEN
    CREATE TYPE public.insurance_claim_status AS ENUM (
      'submitted', 'under_review', 'approved', 'rejected', 'paid', 'withdrawn'
    );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.insurance_policies (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id     UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  policy_no      TEXT,

  -- Exactly one subject. A policy covers a farmer or a cooperative, never
  -- both and never neither; the constraint below makes the "neither" case —
  -- a policy covering nobody, which is what a dropped foreign key looks
  -- like — impossible rather than merely unlikely.
  farmer_id      UUID REFERENCES public.farmers(id) ON DELETE RESTRICT,
  cooperative_id UUID REFERENCES public.cooperatives(id) ON DELETE RESTRICT,

  cover_type     public.insurance_cover_type NOT NULL DEFAULT 'multi_peril',
  crop           TEXT,
  season         TEXT,
  insured_acres  NUMERIC(12,2) CHECK (insured_acres IS NULL OR insured_acres >= 0),
  sum_insured    NUMERIC(14,2) NOT NULL CHECK (sum_insured >= 0),
  premium        NUMERIC(14,2) NOT NULL CHECK (premium >= 0),
  status         public.insurance_policy_status NOT NULL DEFAULT 'quoted',
  start_date     DATE,
  end_date       DATE,
  notes          TEXT,

  created_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT insurance_policy_one_subject CHECK (
    (farmer_id IS NOT NULL)::int + (cooperative_id IS NOT NULL)::int = 1
  ),
  -- A cover period that ends before it starts prices and expires wrongly,
  -- and nothing downstream would flag it.
  CONSTRAINT insurance_policy_dates CHECK (
    start_date IS NULL OR end_date IS NULL OR end_date >= start_date
  )
);

CREATE TABLE IF NOT EXISTS public.insurance_claims (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id      UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  claim_no        TEXT,
  -- RESTRICT, not CASCADE: a paid claim is a financial record and must not
  -- disappear because somebody tidied up a policy.
  policy_id       UUID NOT NULL REFERENCES public.insurance_policies(id) ON DELETE RESTRICT,

  peril           TEXT NOT NULL,
  incident_date   DATE,
  claimed_amount  NUMERIC(14,2) NOT NULL CHECK (claimed_amount >= 0),
  assessed_amount NUMERIC(14,2) CHECK (assessed_amount IS NULL OR assessed_amount >= 0),
  status          public.insurance_claim_status NOT NULL DEFAULT 'submitted',
  decision_note   TEXT,
  decided_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_at      TIMESTAMPTZ,
  paid_at         TIMESTAMPTZ,

  created_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_insurance_policies_partner
  ON public.insurance_policies(partner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_insurance_policies_farmer
  ON public.insurance_policies(farmer_id) WHERE farmer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_insurance_policies_coop
  ON public.insurance_policies(cooperative_id) WHERE cooperative_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_insurance_policy_no
  ON public.insurance_policies(partner_id, policy_no) WHERE policy_no IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_insurance_claims_partner
  ON public.insurance_claims(partner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_insurance_claims_policy
  ON public.insurance_claims(policy_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_insurance_claim_no
  ON public.insurance_claims(partner_id, claim_no) WHERE claim_no IS NOT NULL;

-- ===========================================================================
-- SUPPLIER
-- ===========================================================================

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'supplier_product_category') THEN
    CREATE TYPE public.supplier_product_category AS ENUM (
      'seed', 'fertiliser', 'agrochemical', 'equipment', 'service', 'other'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'supplier_order_status') THEN
    CREATE TYPE public.supplier_order_status AS ENUM (
      'draft', 'placed', 'confirmed', 'dispatched', 'delivered', 'cancelled'
    );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.supplier_products (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id  UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  sku         TEXT,
  name        TEXT NOT NULL,
  category    public.supplier_product_category NOT NULL DEFAULT 'other',
  -- Free text rather than an enum: suppliers sell by 50kg bag, by litre, by
  -- hectare of spraying. An enum here would be wrong within a month.
  unit        TEXT NOT NULL DEFAULT 'unit',
  description TEXT,
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

/**
 * What a product costs, where, and when.
 *
 * A separate table rather than a price column on the product, because the
 * placeholder page promised what the business actually needs: "priced per
 * state and season". One product has many prices at once — Kano differs
 * from Oyo, dry season differs from wet — and a price that is edited in
 * place destroys the history that a past order was costed against.
 *
 * A row with `state` NULL is the fallback for every state.
 */
CREATE TABLE IF NOT EXISTS public.supplier_prices (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES public.supplier_products(id) ON DELETE CASCADE,
  state      TEXT,
  season     TEXT,
  unit_price NUMERIC(14,2) NOT NULL CHECK (unit_price >= 0),
  valid_from DATE,
  valid_to   DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT supplier_price_dates CHECK (
    valid_from IS NULL OR valid_to IS NULL OR valid_to >= valid_from
  )
);

CREATE TABLE IF NOT EXISTS public.supplier_orders (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id     UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  order_no       TEXT,

  farmer_id      UUID REFERENCES public.farmers(id) ON DELETE RESTRICT,
  cooperative_id UUID REFERENCES public.cooperatives(id) ON DELETE RESTRICT,

  status         public.supplier_order_status NOT NULL DEFAULT 'draft',
  -- Totalled from the line items by trigger, never by the client: a client
  -- that sends its own total can send one that does not match the lines,
  -- and reconciling that later is somebody's afternoon.
  total_amount   NUMERIC(14,2) NOT NULL DEFAULT 0,
  currency       TEXT NOT NULL DEFAULT 'NGN',
  expected_date  DATE,
  placed_at      TIMESTAMPTZ,
  delivered_at   TIMESTAMPTZ,
  notes          TEXT,

  created_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT supplier_order_one_subject CHECK (
    (farmer_id IS NOT NULL)::int + (cooperative_id IS NOT NULL)::int = 1
  )
);

CREATE TABLE IF NOT EXISTS public.supplier_order_items (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id    UUID NOT NULL REFERENCES public.supplier_orders(id) ON DELETE CASCADE,
  -- RESTRICT so deleting a product cannot silently rewrite the history of
  -- what was ordered. Retiring a product is `active = false`.
  product_id  UUID NOT NULL REFERENCES public.supplier_products(id) ON DELETE RESTRICT,
  -- Copied, not joined. What the item was called and what it cost on the
  -- day are part of the order; the catalogue will move on.
  name_at_order TEXT,
  unit        TEXT,
  quantity    NUMERIC(14,2) NOT NULL CHECK (quantity > 0),
  unit_price  NUMERIC(14,2) NOT NULL CHECK (unit_price >= 0),
  line_total  NUMERIC(14,2) NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_supplier_products_partner
  ON public.supplier_products(partner_id, active, name);
CREATE UNIQUE INDEX IF NOT EXISTS uq_supplier_sku
  ON public.supplier_products(partner_id, sku) WHERE sku IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_supplier_prices_product
  ON public.supplier_prices(product_id);
CREATE INDEX IF NOT EXISTS idx_supplier_orders_partner
  ON public.supplier_orders(partner_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_supplier_order_no
  ON public.supplier_orders(partner_id, order_no) WHERE order_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_supplier_order_items_order
  ON public.supplier_order_items(order_id);

-- ===========================================================================
-- PROCESSOR
-- ===========================================================================

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'processor_batch_status') THEN
    CREATE TYPE public.processor_batch_status AS ENUM ('open', 'closed', 'shipped');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.processor_batches (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id  UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  batch_no    TEXT,
  crop        TEXT,
  season      TEXT,
  status      public.processor_batch_status NOT NULL DEFAULT 'open',
  -- Maintained by trigger from the intake rows assigned to the batch, so the
  -- batch weight and the sum of its intake can never disagree.
  total_net_kg NUMERIC(14,2) NOT NULL DEFAULT 0,
  opened_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at   TIMESTAMPTZ,
  notes       TEXT,
  created_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.processor_intake (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id     UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  intake_no      TEXT,

  cooperative_id UUID REFERENCES public.cooperatives(id) ON DELETE RESTRICT,
  farmer_id      UUID REFERENCES public.farmers(id) ON DELETE RESTRICT,
  -- Set when this intake is the other side of a delivery a field agent
  -- already logged, which is what makes the two records reconcilable.
  delivery_id    UUID REFERENCES public.produce_deliveries(id) ON DELETE SET NULL,
  batch_id       UUID REFERENCES public.processor_batches(id) ON DELETE SET NULL,

  crop           TEXT,
  gross_weight_kg NUMERIC(14,2) NOT NULL CHECK (gross_weight_kg >= 0),
  -- Moisture above the contract threshold is deducted; both the reading and
  -- the deduction are stored because the farmer is paid on the net and will
  -- ask how it was reached.
  moisture_pct   NUMERIC(5,2) CHECK (moisture_pct IS NULL OR (moisture_pct >= 0 AND moisture_pct <= 100)),
  deduction_kg   NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (deduction_kg >= 0),
  net_weight_kg  NUMERIC(14,2) NOT NULL DEFAULT 0,
  grade          TEXT,
  price_per_kg   NUMERIC(14,2) CHECK (price_per_kg IS NULL OR price_per_kg >= 0),
  amount         NUMERIC(14,2) NOT NULL DEFAULT 0,
  received_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  notes          TEXT,

  created_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT processor_intake_one_subject CHECK (
    (farmer_id IS NOT NULL)::int + (cooperative_id IS NOT NULL)::int = 1
  ),
  -- Deducting more than was delivered gives a negative net weight and a
  -- negative payment. Caught here rather than in whichever of the two write
  -- paths forgot to check.
  CONSTRAINT processor_intake_deduction CHECK (deduction_kg <= gross_weight_kg)
);

CREATE INDEX IF NOT EXISTS idx_processor_intake_partner
  ON public.processor_intake(partner_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_processor_intake_batch
  ON public.processor_intake(batch_id) WHERE batch_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_processor_intake_no
  ON public.processor_intake(partner_id, intake_no) WHERE intake_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_processor_batches_partner
  ON public.processor_batches(partner_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_processor_batch_no
  ON public.processor_batches(partner_id, batch_no) WHERE batch_no IS NOT NULL;

-- ===========================================================================
-- Derived values, maintained by the database
-- ===========================================================================

/*
 * Document numbers, on insert, per partner.
 *
 * Five near-identical functions rather than one generic one driven by
 * TG_ARGV. The generic version has to read and write a column whose name it
 * only knows as a string, which in PL/pgSQL means round-tripping NEW
 * through json_populate_record — and that silently drops any value it
 * cannot round-trip. Five four-line functions cannot do that.
 */
CREATE OR REPLACE FUNCTION public.assign_policy_no()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.policy_no IS NULL THEN
    NEW.policy_no := public.next_partner_doc_no('POL', NEW.partner_id);
  END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.assign_claim_no()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.claim_no IS NULL THEN
    NEW.claim_no := public.next_partner_doc_no('CLM', NEW.partner_id);
  END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.assign_order_no()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.order_no IS NULL THEN
    NEW.order_no := public.next_partner_doc_no('ORD', NEW.partner_id);
  END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.assign_intake_no()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.intake_no IS NULL THEN
    NEW.intake_no := public.next_partner_doc_no('INT', NEW.partner_id);
  END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.assign_batch_no()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.batch_no IS NULL THEN
    NEW.batch_no := public.next_partner_doc_no('BAT', NEW.partner_id);
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_policy_no ON public.insurance_policies;
CREATE TRIGGER trg_policy_no BEFORE INSERT ON public.insurance_policies
  FOR EACH ROW EXECUTE FUNCTION public.assign_policy_no();

DROP TRIGGER IF EXISTS trg_claim_no ON public.insurance_claims;
CREATE TRIGGER trg_claim_no BEFORE INSERT ON public.insurance_claims
  FOR EACH ROW EXECUTE FUNCTION public.assign_claim_no();

DROP TRIGGER IF EXISTS trg_order_no ON public.supplier_orders;
CREATE TRIGGER trg_order_no BEFORE INSERT ON public.supplier_orders
  FOR EACH ROW EXECUTE FUNCTION public.assign_order_no();

DROP TRIGGER IF EXISTS trg_intake_no ON public.processor_intake;
CREATE TRIGGER trg_intake_no BEFORE INSERT ON public.processor_intake
  FOR EACH ROW EXECUTE FUNCTION public.assign_intake_no();

DROP TRIGGER IF EXISTS trg_batch_no ON public.processor_batches;
CREATE TRIGGER trg_batch_no BEFORE INSERT ON public.processor_batches
  FOR EACH ROW EXECUTE FUNCTION public.assign_batch_no();

/** `line_total` = quantity x unit_price, always. */
CREATE OR REPLACE FUNCTION public.supplier_item_line_total()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.line_total := ROUND(NEW.quantity * NEW.unit_price, 2);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_supplier_item_total ON public.supplier_order_items;
CREATE TRIGGER trg_supplier_item_total
  BEFORE INSERT OR UPDATE ON public.supplier_order_items
  FOR EACH ROW EXECUTE FUNCTION public.supplier_item_line_total();

/** An order's total is the sum of its lines, recomputed whenever they move. */
CREATE OR REPLACE FUNCTION public.supplier_order_recalc()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  target UUID := COALESCE(NEW.order_id, OLD.order_id);
BEGIN
  UPDATE public.supplier_orders o
     SET total_amount = COALESCE(
           (SELECT SUM(i.line_total) FROM public.supplier_order_items i
             WHERE i.order_id = target), 0)
   WHERE o.id = target;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_supplier_order_recalc ON public.supplier_order_items;
CREATE TRIGGER trg_supplier_order_recalc
  AFTER INSERT OR UPDATE OR DELETE ON public.supplier_order_items
  FOR EACH ROW EXECUTE FUNCTION public.supplier_order_recalc();

/** Net weight and payable amount follow from the weighbridge figures. */
CREATE OR REPLACE FUNCTION public.processor_intake_derive()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.net_weight_kg := ROUND(NEW.gross_weight_kg - COALESCE(NEW.deduction_kg, 0), 2);
  NEW.amount := ROUND(NEW.net_weight_kg * COALESCE(NEW.price_per_kg, 0), 2);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_processor_intake_derive ON public.processor_intake;
CREATE TRIGGER trg_processor_intake_derive
  BEFORE INSERT OR UPDATE ON public.processor_intake
  FOR EACH ROW EXECUTE FUNCTION public.processor_intake_derive();

/** A batch weighs what its intake weighs. */
CREATE OR REPLACE FUNCTION public.processor_batch_recalc()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- Both sides: moving an intake note from one batch to another has to
  -- correct the batch it left as well as the one it joined.
  IF TG_OP <> 'INSERT' AND OLD.batch_id IS NOT NULL THEN
    UPDATE public.processor_batches b
       SET total_net_kg = COALESCE(
             (SELECT SUM(t.net_weight_kg) FROM public.processor_intake t
               WHERE t.batch_id = OLD.batch_id), 0)
     WHERE b.id = OLD.batch_id;
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.batch_id IS NOT NULL THEN
    UPDATE public.processor_batches b
       SET total_net_kg = COALESCE(
             (SELECT SUM(t.net_weight_kg) FROM public.processor_intake t
               WHERE t.batch_id = NEW.batch_id), 0)
     WHERE b.id = NEW.batch_id;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_processor_batch_recalc ON public.processor_intake;
CREATE TRIGGER trg_processor_batch_recalc
  AFTER INSERT OR UPDATE OR DELETE ON public.processor_intake
  FOR EACH ROW EXECUTE FUNCTION public.processor_batch_recalc();

/** updated_at on every table here. */
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'insurance_policies', 'insurance_claims',
    'supplier_products', 'supplier_prices', 'supplier_orders', 'supplier_order_items',
    'processor_batches', 'processor_intake'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_touch ON public.%I', t, t);
    EXECUTE format(
      'CREATE TRIGGER trg_%s_touch BEFORE UPDATE ON public.%I
         FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at()', t, t);
  END LOOP;
END $$;

COMMIT;
