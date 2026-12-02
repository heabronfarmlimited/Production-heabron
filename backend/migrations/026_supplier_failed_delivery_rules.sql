-- 026 — the rules that use the 'failed_delivery' status
--
-- The second half of migration 022. RUN 022 FIRST.
--
-- It is a separate file rather than a later section of 022 because
-- PostgreSQL will not let a new enum label be used in the transaction that
-- added it, and the Supabase SQL editor runs a whole pasted file as one
-- transaction — so a `COMMIT` in the middle of 022 does not create the
-- boundary this needs. Two files, two Runs, does.
--
-- If this fails with 'unsafe use of new value "failed_delivery"', then 022
-- has not been run yet, or was run in the same editor tab without being
-- executed first. Run 022 on its own, then come back to this.
--
-- Safe to re-run.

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
