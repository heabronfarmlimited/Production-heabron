-- 016_loan_limit_v2.sql
--
-- The loan limit stops being a function of what a farmer said about their
-- land, and becomes a function of what they have repaid.
--
-- THE OLD FORMULA
--
--   Acres x N35,000 x Tier Multiplier x Cycle Multiplier
--
-- Acreage was self-reported and unverified, and it was the only real driver.
-- A brand-new farmer with six acres and no record of anything got about
-- N73,500 recommended to a lender. Tier D — which the platform's own rule
-- calls "high risk, review required" — still carried a 35% multiplier. And
-- the cycle multiplier counted loans that had been DISBURSED, so a loan that
-- was never repaid still raised the next limit.
--
-- WHAT THIS MIGRATION ADDS
--
-- The arithmetic lives in the engine (services/credit-score). What the
-- database has to hold is the two numbers the engine cannot invent:
--
--   * the input cost per acre, which differs by crop and by state — maize in
--     Benue is not rice in Kebbi — and which the loan document leaves as a
--     N150,000 placeholder;
--   * the starter limit an admin chooses to extend to a farmer with no
--     repayment history, which the document explicitly makes a decision
--     rather than a formula.
--
-- and the STATUS of a limit, so a zero can explain itself.

-- ---------------------------------------------------------------------------
-- 1. Input cost per acre
-- ---------------------------------------------------------------------------
--
-- Shaped like regional_benchmarks on purpose: same (crop, state) lookup with
-- the same 'default' catch-all convention, so the two tables are maintained
-- the same way and the resolution code reads alike.

CREATE TABLE IF NOT EXISTS public.input_cost_benchmarks (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  crop                 TEXT NOT NULL,
  -- The literal string 'default' is the catch-all, matching the convention
  -- regional_benchmarks already uses. NOT NULL so the unique key below
  -- behaves: a NULL state would let the same crop be inserted repeatedly.
  state                TEXT NOT NULL DEFAULT 'default',
  cost_per_acre_ngn    NUMERIC(12,2) NOT NULL CHECK (cost_per_acre_ngn > 0),
  source               TEXT,
  season               TEXT,
  updated_by           UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ DEFAULT now(),
  updated_at           TIMESTAMPTZ DEFAULT now(),
  UNIQUE (crop, state, season)
);

CREATE INDEX IF NOT EXISTS idx_input_cost_crop_state
  ON public.input_cost_benchmarks(crop, state);

-- ---------------------------------------------------------------------------
-- 2. Platform settings
-- ---------------------------------------------------------------------------
--
-- A small keyed store rather than a column per setting. Two settings today,
-- and a table that needs a migration for each new one is a table that
-- collects hard-coded constants instead.
--
-- JSONB rather than TEXT so a number stays a number — a setting read back as
-- the string "100000" and multiplied would produce a limit in the billions
-- before anyone noticed.

CREATE TABLE IF NOT EXISTS public.platform_settings (
  key         TEXT PRIMARY KEY,
  value       JSONB NOT NULL,
  description TEXT,
  updated_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.platform_settings (key, value, description) VALUES
  (
    'loan.starter_limit_ngn',
    '0'::jsonb,
    'Limit offered to a farmer with no fully repaid loan yet. Zero means no starter limit: the farmer shows as Unscored until they repay something. The loan document makes this an admin decision, not a formula, so it starts at the conservative end.'
  ),
  (
    'loan.land_ceiling_pct',
    '70'::jsonb,
    'Share of the full input cost of a farmer''s verified land that the ceiling allows. 70 per the loan document.'
  ),
  (
    'loan.default_input_cost_per_acre_ngn',
    '150000'::jsonb,
    'Fallback when no input_cost_benchmarks row matches the crop and state. The loan document''s placeholder. A limit computed from this is still marked Earned, but the figure is only as good as this number.'
  )
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 3. Why a limit is what it is
-- ---------------------------------------------------------------------------
--
-- Today a zero limit is indistinguishable from a missing one, so the partner
-- report hides the card — and a lender cannot tell "we decline this farmer"
-- from "this page is broken". The document asks for the opposite: show the
-- status instead of hiding the card.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'loan_limit_status') THEN
    CREATE TYPE public.loan_limit_status AS ENUM (
      'earned',    -- built on repayment history
      'starter',   -- the admin-set starting amount for a new farmer
      'unscored',  -- not enough verified data yet
      'review',    -- Tier D: manual review
      'frozen'     -- active default
    );
  END IF;
END$$;

ALTER TABLE public.credit_scores
  ADD COLUMN IF NOT EXISTS recommended_loan_status public.loan_limit_status,
  -- The ceiling the farmer's verified land supports, kept beside the limit so
  -- a lender can see how much headroom repayment history still has to earn.
  ADD COLUMN IF NOT EXISTS land_ceiling_ngn NUMERIC(14,2),
  -- The verified acreage the ceiling was computed from. Stored rather than
  -- recomputed on read: a farm re-measured next season must not silently
  -- change the explanation of a limit that was issued on the old figure.
  ADD COLUMN IF NOT EXISTS verified_acres NUMERIC(10,2),
  -- The last fully repaid loan at the time of calculation, which is the other
  -- half of the step-up.
  ADD COLUMN IF NOT EXISTS last_repaid_loan_ngn NUMERIC(14,2);

COMMENT ON COLUMN public.credit_scores.recommended_loan_status IS
  'Why the limit is what it is. A zero with a status is an answer; a zero without one looks like a broken page.';

COMMENT ON TABLE public.input_cost_benchmarks IS
  'Cost of inputs per acre, by crop and state. Drives the land ceiling in the loan limit. Same (crop, state, ''default'') lookup convention as regional_benchmarks.';
