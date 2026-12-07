-- ===========================================================================
-- 030 — Record which model produced a stored credit score
-- ===========================================================================
--
-- RUN THIS AFTER 029. Safe in a single execution: no enum values are added.
--
-- THE PROBLEM THIS SOLVES
-- -----------------------
-- The scoring model moved from v2.1 (Production 60 / Repayment 40, tiers
-- A80/B65/C50) to v3.0 ((Production + Repayment) / 2, tiers A95/B85/C75).
-- The CODE changed. The stored numbers did not.
--
-- `recalculateFarmerScore` only ever runs for one farmer at a time, on a
-- delivery, a loan event or an administrator pressing the button. A farmer
-- with no activity since v3.0 shipped still shows the score v2.1 gave them
-- — which is why the platform still looked like it was using the old
-- formula even though no 60/40 arithmetic remains anywhere in the code.
--
-- `credit_score_history.model_version` already recorded this, but
-- `farmers.credit_score` — the number every screen actually reads — did
-- not. So there was no way to ask "which of these scores are stale?",
-- and no way to see that the answer was "all of them".
--
-- ---------------------------------------------------------------------------
BEGIN;

-- ---------------------------------------------------------------------------
-- 1. The version that produced the score now sits beside the score
-- ---------------------------------------------------------------------------
-- Nullable, and left NULL for every existing row on purpose. NULL means
-- "produced by a model that did not record itself", which is exactly true
-- of everything scored before this migration, and it makes the stale set
-- findable with a plain IS DISTINCT FROM.
--
-- Defaulting it to 'v3.0' would have been the quiet, wrong thing: every
-- stale v2.1 score would have been relabelled as current without a single
-- number being recomputed.
ALTER TABLE public.farmers
  ADD COLUMN IF NOT EXISTS credit_model_version TEXT;

ALTER TABLE public.cooperatives
  ADD COLUMN IF NOT EXISTS credit_model_version TEXT;

COMMENT ON COLUMN public.farmers.credit_model_version IS
  'Scoring model that produced credit_score. NULL means pre-v3.0 and stale.';
COMMENT ON COLUMN public.cooperatives.credit_model_version IS
  'Scoring model that produced average_credit_score. NULL means pre-v3.0 and stale.';

-- ---------------------------------------------------------------------------
-- 2. Finding what still needs recomputing
-- ---------------------------------------------------------------------------
-- The bulk recalculation pages through farmers whose version is not the
-- current one, oldest first. Without this it is a sequential scan of the
-- whole farmer table on every batch.
CREATE INDEX IF NOT EXISTS idx_farmers_credit_model_version
  ON public.farmers(credit_model_version, created_at);

CREATE INDEX IF NOT EXISTS idx_cooperatives_credit_model_version
  ON public.cooperatives(credit_model_version);

COMMIT;
