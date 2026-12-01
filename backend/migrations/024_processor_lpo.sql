-- 024 — the LPO, and the two things that hang off it
--
-- An aggregator's year runs on a Local Purchase Order: we will take this
-- much of this crop at this price. Everything else is a fact about that
-- order — what was actually delivered against it, and what was actually
-- paid against it. The platform had the middle piece (processor_intake)
-- and neither of the other two, so a collection floated free of any
-- commitment and a payment was not recorded at all.
--
-- THE ORDER THE REVIEW ASKED FOR
--
--   1. LPO
--   2. Collection against LPO
--   3. Payment / Advance against LPO
--
-- Both of the latter hang off the LPO, so both carry lpo_id, and the LPO
-- carries running totals of each maintained by trigger. A header that can
-- drift from its lines is a header nobody can quote.
--
-- WHY ADVANCES ARE THEIR OWN THING
--
-- An advance is money paid before the crop is in hand. It is how a farmer
-- gets inputs at planting, and it is also how an aggregator loses a
-- harvest: take the advance, sell the crop to whoever turns up with cash.
-- The only defence is knowing, at the moment of the next LPO, that this
-- farmer is already holding an advance against a crop that never arrived.
-- That query needs the advance on the record, keyed to the order it was
-- against.
--
-- ONE CROP PER LPO
--
-- No line-items table. An aggregator orders maize, or orders soya; an
-- order for both is two orders, two deliveries and two prices. Modelling
-- lines would add a join to every read for a case that does not arise.
--
-- Safe to re-run.

BEGIN;

-- ---------------------------------------------------------------------------
-- Status
-- ---------------------------------------------------------------------------
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'processor_lpo_status') THEN
    CREATE TYPE public.processor_lpo_status AS ENUM (
      'draft',            -- written, not yet put to the farmer
      'sent',             -- the farmer has been asked
      'accepted',         -- the farmer agreed to supply
      'ready_for_pickup', -- the farmer says the crop is ready
      'collected',        -- it is in the aggregator's hands
      'paid',
      'cancelled'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'processor_payment_kind') THEN
    CREATE TYPE public.processor_payment_kind AS ENUM (
      'advance',  -- before collection; the exposure that needs watching
      'balance'   -- on or after collection
    );
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- The order
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.processor_lpos (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id     UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  lpo_no         TEXT,

  cooperative_id UUID REFERENCES public.cooperatives(id) ON DELETE RESTRICT,
  farmer_id      UUID REFERENCES public.farmers(id) ON DELETE RESTRICT,

  crop           TEXT NOT NULL,
  season         TEXT,
  quantity_kg    NUMERIC(14,2) NOT NULL CHECK (quantity_kg > 0),
  price_per_kg   NUMERIC(14,2) NOT NULL CHECK (price_per_kg >= 0),
  -- Derived by trigger from quantity x price. Stored because every list and
  -- every total reads it, and computed in one place because a header whose
  -- arithmetic disagrees with its own columns is worse than no header.
  total_amount   NUMERIC(14,2) NOT NULL DEFAULT 0,

  status         public.processor_lpo_status NOT NULL DEFAULT 'draft',
  expected_date  DATE,

  -- Running totals, maintained from processor_intake and
  -- processor_payments. Never written by the application.
  collected_kg    NUMERIC(14,2) NOT NULL DEFAULT 0,
  collected_value NUMERIC(14,2) NOT NULL DEFAULT 0,
  amount_paid     NUMERIC(14,2) NOT NULL DEFAULT 0,
  advance_paid    NUMERIC(14,2) NOT NULL DEFAULT 0,

  sent_at        TIMESTAMPTZ,
  accepted_at    TIMESTAMPTZ,
  ready_at       TIMESTAMPTZ,
  collected_at   TIMESTAMPTZ,
  paid_at        TIMESTAMPTZ,
  cancelled_at   TIMESTAMPTZ,
  cancel_reason  TEXT,

  notes          TEXT,
  created_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- The same rule every other partner record keeps: an order is to one
  -- farmer or to one cooperative, never both and never neither.
  CONSTRAINT processor_lpos_one_subject CHECK (
    (farmer_id IS NOT NULL)::int + (cooperative_id IS NOT NULL)::int = 1
  ),
  -- A timestamp that contradicts the status is the thing a dispute turns
  -- on, so the two cannot disagree.
  CONSTRAINT processor_lpos_collected_at_matches CHECK (
    (status IN ('collected', 'paid')) = (collected_at IS NOT NULL)
  ),
  CONSTRAINT processor_lpos_paid_at_matches CHECK (
    (status = 'paid') = (paid_at IS NOT NULL)
  ),
  CONSTRAINT processor_lpos_cancelled_at_matches CHECK (
    (status = 'cancelled') = (cancelled_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_processor_lpos_partner
  ON public.processor_lpos(partner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_processor_lpos_status
  ON public.processor_lpos(partner_id, status);
CREATE INDEX IF NOT EXISTS idx_processor_lpos_farmer
  ON public.processor_lpos(farmer_id) WHERE farmer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_processor_lpos_cooperative
  ON public.processor_lpos(cooperative_id) WHERE cooperative_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_processor_lpo_no
  ON public.processor_lpos(partner_id, lpo_no) WHERE lpo_no IS NOT NULL;
-- "Which farmers are holding an advance against crop that has not come
-- in?" — the question this subsystem exists to answer. Partial, because a
-- settled or cancelled order is never the answer.
CREATE INDEX IF NOT EXISTS idx_processor_lpos_open_advance
  ON public.processor_lpos(farmer_id, advance_paid)
  WHERE advance_paid > 0 AND status NOT IN ('paid', 'cancelled');

-- ---------------------------------------------------------------------------
-- 2. Collection against the LPO
-- ---------------------------------------------------------------------------
ALTER TABLE public.processor_intake
  ADD COLUMN IF NOT EXISTS lpo_id UUID REFERENCES public.processor_lpos(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_processor_intake_lpo
  ON public.processor_intake(lpo_id) WHERE lpo_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 3. Payment / advance against the LPO
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.processor_payments (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id   UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  lpo_id       UUID NOT NULL REFERENCES public.processor_lpos(id) ON DELETE CASCADE,
  payment_no   TEXT,

  kind         public.processor_payment_kind NOT NULL,
  amount       NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  paid_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Free text on purpose: cash, transfer, a named wallet, a cheque number.
  -- An enum here would be wrong within a season.
  method       TEXT,
  reference    TEXT,
  note         TEXT,

  created_by   UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_processor_payments_lpo
  ON public.processor_payments(lpo_id, paid_at DESC);
CREATE INDEX IF NOT EXISTS idx_processor_payments_partner
  ON public.processor_payments(partner_id, paid_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_processor_payment_no
  ON public.processor_payments(partner_id, payment_no) WHERE payment_no IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Document numbers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_lpo_no()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.lpo_no IS NULL THEN
    NEW.lpo_no := public.next_partner_doc_no('LPO', NEW.partner_id);
  END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.assign_processor_payment_no()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.payment_no IS NULL THEN
    NEW.payment_no := public.next_partner_doc_no('PAY', NEW.partner_id);
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_assign_lpo_no ON public.processor_lpos;
CREATE TRIGGER trg_assign_lpo_no
  BEFORE INSERT ON public.processor_lpos
  FOR EACH ROW EXECUTE FUNCTION public.assign_lpo_no();

DROP TRIGGER IF EXISTS trg_assign_processor_payment_no ON public.processor_payments;
CREATE TRIGGER trg_assign_processor_payment_no
  BEFORE INSERT ON public.processor_payments
  FOR EACH ROW EXECUTE FUNCTION public.assign_processor_payment_no();

-- ---------------------------------------------------------------------------
-- The order's own arithmetic
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.processor_lpo_total()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.total_amount := ROUND(NEW.quantity_kg * NEW.price_per_kg, 2);
  NEW.updated_at := now();
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_processor_lpo_total ON public.processor_lpos;
CREATE TRIGGER trg_processor_lpo_total
  BEFORE INSERT OR UPDATE OF quantity_kg, price_per_kg ON public.processor_lpos
  FOR EACH ROW EXECUTE FUNCTION public.processor_lpo_total();

-- ---------------------------------------------------------------------------
-- Running totals, from the lines to the header
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.refresh_lpo_collected(p_lpo UUID)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_lpo IS NULL THEN RETURN; END IF;
  UPDATE public.processor_lpos l
     SET collected_kg = COALESCE(t.kg, 0),
         collected_value = COALESCE(t.value, 0),
         updated_at = now()
    FROM (
      SELECT SUM(net_weight_kg) AS kg, SUM(amount) AS value
        FROM public.processor_intake WHERE lpo_id = p_lpo
    ) t
   WHERE l.id = p_lpo;
END; $$;

CREATE OR REPLACE FUNCTION public.refresh_lpo_paid(p_lpo UUID)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_lpo IS NULL THEN RETURN; END IF;
  UPDATE public.processor_lpos l
     SET amount_paid = COALESCE(t.total, 0),
         advance_paid = COALESCE(t.advance, 0),
         updated_at = now()
    FROM (
      SELECT SUM(amount) AS total,
             SUM(amount) FILTER (WHERE kind = 'advance') AS advance
        FROM public.processor_payments WHERE lpo_id = p_lpo
    ) t
   WHERE l.id = p_lpo;
END; $$;

CREATE OR REPLACE FUNCTION public.on_processor_intake_change()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  -- Both sides on an update: moving a collection from one order to another
  -- has to take the weight off the first as well as add it to the second.
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    PERFORM public.refresh_lpo_collected(OLD.lpo_id);
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    PERFORM public.refresh_lpo_collected(NEW.lpo_id);
  END IF;
  RETURN NULL;
END; $$;

CREATE OR REPLACE FUNCTION public.on_processor_payment_change()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    PERFORM public.refresh_lpo_paid(OLD.lpo_id);
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    PERFORM public.refresh_lpo_paid(NEW.lpo_id);
  END IF;
  RETURN NULL;
END; $$;

DROP TRIGGER IF EXISTS trg_processor_intake_rollup ON public.processor_intake;
CREATE TRIGGER trg_processor_intake_rollup
  AFTER INSERT OR UPDATE OF lpo_id, net_weight_kg, amount OR DELETE
  ON public.processor_intake
  FOR EACH ROW EXECUTE FUNCTION public.on_processor_intake_change();

DROP TRIGGER IF EXISTS trg_processor_payment_rollup ON public.processor_payments;
CREATE TRIGGER trg_processor_payment_rollup
  AFTER INSERT OR UPDATE OR DELETE ON public.processor_payments
  FOR EACH ROW EXECUTE FUNCTION public.on_processor_payment_change();

-- ---------------------------------------------------------------------------
-- What may not happen
-- ---------------------------------------------------------------------------

/*
 * A collection must belong to the same order's partner and the same
 * subject.
 *
 * Without this, an intake row from one aggregator could be attached to
 * another's LPO — which would move tonnage and money between two
 * businesses' books through a field nobody looks at.
 */
CREATE OR REPLACE FUNCTION public.check_intake_lpo()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  l RECORD;
BEGIN
  IF NEW.lpo_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO l FROM public.processor_lpos WHERE id = NEW.lpo_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'LPO % does not exist', NEW.lpo_id;
  END IF;
  IF l.partner_id <> NEW.partner_id THEN
    RAISE EXCEPTION 'collection belongs to a different partner than LPO %', l.lpo_no;
  END IF;
  IF l.farmer_id IS DISTINCT FROM NEW.farmer_id
     OR l.cooperative_id IS DISTINCT FROM NEW.cooperative_id THEN
    RAISE EXCEPTION 'collection is from a different supplier than LPO %', l.lpo_no;
  END IF;
  IF l.status = 'cancelled' THEN
    RAISE EXCEPTION 'LPO % is cancelled and cannot take a collection', l.lpo_no;
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_check_intake_lpo ON public.processor_intake;
CREATE TRIGGER trg_check_intake_lpo
  BEFORE INSERT OR UPDATE OF lpo_id ON public.processor_intake
  FOR EACH ROW EXECUTE FUNCTION public.check_intake_lpo();

/*
 * A payment may not take the order past what it is worth.
 *
 * The ceiling is the greater of the ordered value and what was actually
 * collected — so an advance can be paid against the commitment before
 * anything arrives, and a farmer who over-delivered into an accepted
 * collection can still be paid for what they brought.
 *
 * Paying beyond that is either a typo with two extra zeroes or money
 * leaving against an order that cannot absorb it. An aggregator who means
 * to pay more raises the price on the LPO first, which leaves a record of
 * the decision.
 */
CREATE OR REPLACE FUNCTION public.check_processor_payment()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  l       RECORD;
  already NUMERIC(14,2);
  ceiling NUMERIC(14,2);
BEGIN
  SELECT * INTO l FROM public.processor_lpos WHERE id = NEW.lpo_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'LPO % does not exist', NEW.lpo_id;
  END IF;
  IF l.partner_id <> NEW.partner_id THEN
    RAISE EXCEPTION 'payment belongs to a different partner than LPO %', l.lpo_no;
  END IF;
  -- 'paid' as well as 'cancelled'. A settled order whose balance happens
  -- to sit below the ordered value would otherwise still accept money —
  -- the ceiling check alone passes it, because the ceiling is the order's
  -- value and not what was agreed to be owed.
  IF l.status IN ('cancelled', 'paid') THEN
    RAISE EXCEPTION 'LPO % is % and cannot take a payment', l.lpo_no, l.status;
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO already
    FROM public.processor_payments
   WHERE lpo_id = NEW.lpo_id
     AND (TG_OP = 'INSERT' OR id <> NEW.id);

  ceiling := GREATEST(l.total_amount, l.collected_value);
  IF already + NEW.amount > ceiling THEN
    RAISE EXCEPTION
      'payment of % would take LPO % to % against a value of %',
      NEW.amount, l.lpo_no, already + NEW.amount, ceiling;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_check_processor_payment ON public.processor_payments;
CREATE TRIGGER trg_check_processor_payment
  BEFORE INSERT OR UPDATE ON public.processor_payments
  FOR EACH ROW EXECUTE FUNCTION public.check_processor_payment();

/*
 * A settled order does not reopen.
 *
 * Reversing out of `paid` or `cancelled` by editing a status field is how
 * a collected, paid order quietly becomes a fresh one that can be paid
 * again. Correcting a mistake means a new order, which leaves the mistake
 * visible.
 */
CREATE OR REPLACE FUNCTION public.check_lpo_status_move()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = NEW.status THEN RETURN NEW; END IF;
  IF OLD.status IN ('paid', 'cancelled') THEN
    RAISE EXCEPTION 'LPO % is % and cannot move to %', OLD.lpo_no, OLD.status, NEW.status;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_check_lpo_status_move ON public.processor_lpos;
CREATE TRIGGER trg_check_lpo_status_move
  BEFORE UPDATE OF status ON public.processor_lpos
  FOR EACH ROW EXECUTE FUNCTION public.check_lpo_status_move();

COMMIT;
