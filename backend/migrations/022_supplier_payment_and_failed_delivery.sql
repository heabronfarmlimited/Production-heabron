-- 022_supplier_payment_and_failed_delivery.sql
--
-- RUN THIS FILE AS A SCRIPT. DO NOT WRAP IT IN ONE TRANSACTION.
--
-- Part 2 adds a label to an enum and Part 3 uses it. PostgreSQL will not
-- let a new enum label be USED in the transaction that added it. Wrapped,
-- this fails with 'unsafe use of new value "failed_delivery"'.
--
-- TWO THINGS AN INPUT SUPPLIER ASKED FOR THAT THE ORDER COULD NOT RECORD
--
-- 1. WHETHER THE ORDER HAS BEEN PAID FOR
--
-- The dashboard was asked for "orders paid but not yet delivered". There was
-- no payment anywhere on `supplier_orders` — no flag, no date, no amount — so
-- the card could only count accepted orders still to reach the farm, and said
-- so. Heabron's answer was to keep the card as it is and add the simplest
-- possible payment: unpaid or paid.
--
-- Deliberately a two-value enum and not an amount. A partial payment, a
-- deposit, a refund and a reconciliation against a bank statement are a
-- different feature; inventing a `amount_paid` column now would create a
-- figure nobody writes to and which would quietly disagree with
-- `total_amount` forever. When part payment is needed it gets its own table
-- of payments, and this column becomes derived from it.
--
-- 2. A DELIVERY THAT WENT OUT AND DID NOT ARRIVE
--
-- The flow ran draft -> placed -> confirmed -> dispatched -> delivered, with
-- cancelled off to the side. A van that reaches the village and comes back
-- full had nowhere to go: the order either stayed `dispatched` for ever, or
-- was marked `cancelled`, which says the order was called off and loses the
-- fact that the goods travelled and the money may already have changed hands.
--
-- `failed_delivery` is that state, and it carries WHY. The four reasons are
-- the ones Heabron named, and they are an enum rather than free text because
-- the whole point is to count them: "bad road" eleven times in one LGA is an
-- operational decision, and it cannot be read out of a notes field.
--
-- A failed delivery is not an end state. The van goes again, so
-- `failed_delivery` must be able to return to `dispatched`, and only if the
-- farmer finally refuses does it become `cancelled`. The flow table in
-- `partner.supplier.controller.js` is what enforces that; this migration only
-- makes the states available.

BEGIN;

-- ---------------------------------------------------------------- payment

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'supplier_payment_status') THEN
    CREATE TYPE public.supplier_payment_status AS ENUM ('unpaid', 'paid');
  END IF;
END $$;

ALTER TABLE public.supplier_orders
  ADD COLUMN IF NOT EXISTS payment_status public.supplier_payment_status
    NOT NULL DEFAULT 'unpaid',
  ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;

-- `paid_at` and `payment_status` are one fact written two ways, and two ways
-- of writing one fact drift. A row that says paid with no date, or a date on
-- an unpaid row, is a bug in whatever wrote it and is refused here rather
-- than discovered six months later in a reconciliation.
ALTER TABLE public.supplier_orders
  DROP CONSTRAINT IF EXISTS supplier_order_paid_at_matches_status;
ALTER TABLE public.supplier_orders
  ADD CONSTRAINT supplier_order_paid_at_matches_status CHECK (
    (payment_status = 'paid' AND paid_at IS NOT NULL)
    OR (payment_status = 'unpaid' AND paid_at IS NULL)
  );

-- The supplier's own question — "what have I not been paid for" — scoped to
-- their orders, over the rows that are actually unpaid.
CREATE INDEX IF NOT EXISTS idx_supplier_orders_unpaid
  ON public.supplier_orders(partner_id, placed_at DESC)
  WHERE payment_status = 'unpaid';

COMMIT;

-- ===========================================================================
-- PART 2 — the new status, on its own so that it commits
-- ===========================================================================

-- Guarded because ALTER TYPE ... ADD VALUE cannot be undone and must not run
-- twice. Outside any BEGIN/COMMIT: see the note at the top of this file.
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'supplier_order_status' AND e.enumlabel = 'failed_delivery'
  ) THEN
    ALTER TYPE public.supplier_order_status ADD VALUE 'failed_delivery' AFTER 'dispatched';
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'supplier_delivery_failure_reason') THEN
    CREATE TYPE public.supplier_delivery_failure_reason AS ENUM (
      'farmer_not_available',
      'bad_road',
      'rejected',
      'phone_off'
    );
  END IF;
END $$;

-- ===========================================================================
-- PART 3 — the columns and rules that USE the new status
-- ===========================================================================

BEGIN;

ALTER TABLE public.supplier_orders
  ADD COLUMN IF NOT EXISTS failure_reason public.supplier_delivery_failure_reason,
  ADD COLUMN IF NOT EXISTS failure_note TEXT,
  ADD COLUMN IF NOT EXISTS failed_at TIMESTAMPTZ,
  -- How many times the van has been out. A second failure on the same order
  -- is a different conversation from a first one.
  ADD COLUMN IF NOT EXISTS delivery_attempts INTEGER NOT NULL DEFAULT 0;

-- A reason without a failure, or a failure without a reason, makes the count
-- that justifies this column wrong. Note this permits a reason to REMAIN on
-- an order that later succeeds — the history of the failed attempt is worth
-- keeping — so the check is one-directional: being in failed_delivery
-- requires a reason, not the reverse.
ALTER TABLE public.supplier_orders
  DROP CONSTRAINT IF EXISTS supplier_order_failure_has_reason;
ALTER TABLE public.supplier_orders
  ADD CONSTRAINT supplier_order_failure_has_reason CHECK (
    status <> 'failed_delivery' OR failure_reason IS NOT NULL
  );

CREATE INDEX IF NOT EXISTS idx_supplier_orders_failed
  ON public.supplier_orders(partner_id, failed_at DESC)
  WHERE status = 'failed_delivery';

COMMENT ON COLUMN public.supplier_orders.payment_status IS
  'unpaid | paid. Deliberately not an amount: part payment needs its own table.';
COMMENT ON COLUMN public.supplier_orders.failure_reason IS
  'Why a dispatched order did not arrive. An enum so failures can be counted by cause.';

COMMIT;
