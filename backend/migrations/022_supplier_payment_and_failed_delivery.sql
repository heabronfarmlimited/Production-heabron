-- 022_supplier_payment_and_failed_delivery.sql
--
-- RUN THIS FILE FIRST, THEN 026. TWO SEPARATE RUNS.
--
-- This file adds the 'failed_delivery' status. Migration 026 adds the
-- constraint and the index that USE it, and they cannot be in here:
-- PostgreSQL will not let a new enum label be used in the same transaction
-- that added it, and it has to be a separate transaction, not merely a
-- separate statement. The Supabase SQL editor runs a pasted file as one
-- transaction, so splitting a file into parts does not create that
-- boundary — only running two files does.
--
-- So: paste this file, Run, then paste 026 and Run. Both are idempotent.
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
-- The new status, and the reasons a delivery can fail
-- ===========================================================================

-- Guarded because ALTER TYPE ... ADD VALUE cannot be undone and must not run
-- twice. Nothing in this file uses the label; 026 does.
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

-- Nothing below this line may reference 'failed_delivery'. Continue in 026.
