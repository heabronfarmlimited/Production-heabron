-- 019_record_public_ids.sql
--
-- READABLE IDS FOR COOPERATIVES AND FARMERS
--
-- Migration 014 gave every *person* a public ID (HB-FA-NAS-0042). The
-- records themselves never got one. A farmer was a UUID, and the admin
-- portal printed the first few characters of that UUID under the name —
-- which is what the review meant by "a shortened system hash: not readable,
-- not structured, and not tied to a cooperative ID".
--
-- This adds the two formats the review asked for:
--
--     Cooperative   CP-OY-0007
--     Farmer        FM-OY-000317-4
--
-- CP / FM, the state code, a zero-padded sequence, and for a farmer a check
-- digit. The cooperative is deliberately NOT part of the farmer's ID: a
-- farmer can leave one cooperative and join another, and an ID that encodes
-- the old one would either go stale or have to change, and it must never
-- change.
--
-- WHY THE ID IS ASSIGNED BY A TRIGGER AND NOT BY THE API
--
-- Five code paths create farmers: the mobile onboarding flow, the CSV
-- import, the admin portal, the duplicate-merge path and the backfill
-- script. An allocator called from the controller would have to be added to
-- each of them, and the one that was missed would write a row with a null
-- ID that nothing would notice until a lender asked for it.
--
-- A BEFORE INSERT trigger cannot be bypassed. It also makes allocation
-- atomic with the insert, so there is no window in which a farmer exists
-- without an ID, and it composes correctly with the idempotency key added
-- in migration 013: a retried create returns the row that already exists,
-- with the ID it was already given, so a lost response cannot produce two
-- IDs for one person.
--
-- SCOPE OF THE SEQUENCE
--
-- Per state, like the field agent sequence in 014. A state-scoped number
-- stays short enough to read over the phone for the lifetime of the
-- platform, and it is the number a regional coordinator can hold in their
-- head. It uses the same `public_id_counters` table and the same
-- `next_public_id_seq()` allocator, so there is one mechanism in the
-- database for this, not two.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. The state code
-- ---------------------------------------------------------------------------
--
-- ISO 3166-2:NG, which is where the review's "OY" for Oyo comes from.
--
-- The obvious shortcut — take the first two letters of the name — is wrong
-- here and silently so: Kano, Kaduna and Katsina all give "KA", so three
-- states would share one counter and, worse, three different states would
-- produce IDs that look like they come from the same place. The agent IDs in
-- 014 use three letters and do not have this problem; record IDs follow the
-- review's two-letter examples, so they need the real table.

CREATE OR REPLACE FUNCTION public.ng_state_code(p_state TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT COALESCE(
    (SELECT c FROM (VALUES
      ('ABIA','AB'), ('ADAMAWA','AD'), ('AKWA IBOM','AK'), ('ANAMBRA','AN'),
      ('BAUCHI','BA'), ('BAYELSA','BY'), ('BENUE','BE'), ('BORNO','BO'),
      ('CROSS RIVER','CR'), ('DELTA','DE'), ('EBONYI','EB'), ('EDO','ED'),
      ('EKITI','EK'), ('ENUGU','EN'), ('GOMBE','GO'), ('IMO','IM'),
      ('JIGAWA','JI'), ('KADUNA','KD'), ('KANO','KN'), ('KATSINA','KT'),
      ('KEBBI','KE'), ('KOGI','KO'), ('KWARA','KW'), ('LAGOS','LA'),
      ('NASARAWA','NA'), ('NASSARAWA','NA'), ('NIGER','NI'), ('OGUN','OG'),
      ('ONDO','ON'), ('OSUN','OS'), ('OYO','OY'), ('PLATEAU','PL'),
      ('RIVERS','RI'), ('SOKOTO','SO'), ('TARABA','TA'), ('YOBE','YO'),
      ('ZAMFARA','ZA'),
      ('FCT','FC'), ('ABUJA','FC'), ('FEDERAL CAPITAL TERRITORY','FC'),
      ('FCT ABUJA','FC'), ('FCT, ABUJA','FC')
    ) AS t(name, c)
    WHERE t.name = UPPER(BTRIM(REGEXP_REPLACE(COALESCE(p_state, ''), '\s+', ' ', 'g')))),
    -- A record whose state was never captured still needs an ID, and it
    -- still needs to be unique. "XX" is its own counter, and the admin
    -- duplicate/data-quality queue is where those get corrected.
    'XX'
  );
$$;

COMMENT ON FUNCTION public.ng_state_code(TEXT) IS
  'ISO 3166-2:NG two-letter state code; XX when the state is missing or unrecognised.';

-- ---------------------------------------------------------------------------
-- 2. The check digit
-- ---------------------------------------------------------------------------
--
-- Damm, not Luhn.
--
-- The review says the check digit is there to "catch mistakes when agents
-- read an ID over the phone". The two mistakes people actually make reading
-- digits aloud are saying one digit wrong and swapping two adjacent digits.
-- Luhn catches every single-digit error but misses the transposition 09 <-> 90.
-- Damm catches every single-digit error AND every adjacent transposition,
-- with no exceptions, for one extra digit. For this job it is strictly
-- better and no more expensive.
--
-- The digit covers the state code as well as the sequence, so reading
-- FM-OY-000317-4 as FM-OS-000317-4 fails the check instead of pointing at a
-- real farmer in another state. Letters are folded into digits the way
-- ISO 7064 does it: A=10 ... Z=35, then each of those digits in turn.

CREATE OR REPLACE FUNCTION public.damm_check_digit(p_body TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  -- The standard order-10 totally anti-symmetric quasigroup.
  m INTEGER[][] := ARRAY[
    [0,3,1,7,5,9,8,6,4,2],
    [7,0,9,2,1,5,4,8,6,3],
    [4,2,0,6,8,7,1,3,5,9],
    [1,7,5,0,9,8,3,4,2,6],
    [6,1,2,3,0,4,5,9,7,8],
    [3,6,7,4,2,0,9,5,8,1],
    [5,8,6,9,7,2,0,1,3,4],
    [8,9,4,5,3,6,2,0,1,7],
    [9,4,3,8,6,1,7,2,0,5],
    [2,5,8,1,4,3,6,7,9,0]
  ];
  interim INTEGER := 0;
  ch      TEXT;
  digits  TEXT := '';
  i       INTEGER;
BEGIN
  FOR i IN 1..LENGTH(COALESCE(p_body, '')) LOOP
    ch := UPPER(SUBSTRING(p_body FROM i FOR 1));
    IF ch ~ '[0-9]' THEN
      digits := digits || ch;
    ELSIF ch ~ '[A-Z]' THEN
      digits := digits || (ASCII(ch) - 55)::TEXT;   -- A -> '10' ... Z -> '35'
    END IF;                                          -- anything else is ignored
  END LOOP;

  FOR i IN 1..LENGTH(digits) LOOP
    -- +1 on both axes: PostgreSQL arrays are 1-based, the algorithm is 0-based.
    interim := m[interim + 1][SUBSTRING(digits FROM i FOR 1)::INTEGER + 1];
  END LOOP;

  RETURN interim;
END;
$$;

COMMENT ON FUNCTION public.damm_check_digit(TEXT) IS
  'Damm check digit over the digits of the argument (letters folded A=10..Z=35).';

-- ---------------------------------------------------------------------------
-- 3. The columns
-- ---------------------------------------------------------------------------

ALTER TABLE public.cooperatives ADD COLUMN IF NOT EXISTS public_id TEXT;
ALTER TABLE public.farmers      ADD COLUMN IF NOT EXISTS public_id TEXT;

-- Unique, and indexed so the portals and the mobile app can search on it.
-- Partial, because the backfill below runs inside this transaction and a
-- NOT NULL constraint would have to wait for it.
CREATE UNIQUE INDEX IF NOT EXISTS uq_cooperatives_public_id
  ON public.cooperatives(public_id)
  WHERE public_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_farmers_public_id
  ON public.farmers(public_id)
  WHERE public_id IS NOT NULL;

COMMENT ON COLUMN public.cooperatives.public_id IS
  'CP-<state>-<0000>. Server-assigned, unique, immutable, never reused.';
COMMENT ON COLUMN public.farmers.public_id IS
  'FM-<state>-<000000>-<check>. Server-assigned, unique, immutable, never reused.';

-- ---------------------------------------------------------------------------
-- 4. Allocation
-- ---------------------------------------------------------------------------
--
-- `next_public_id_seq` (migration 014) is a single INSERT ... ON CONFLICT DO
-- UPDATE RETURNING, so two agents registering at the same instant cannot be
-- handed the same number. The counter only ever goes up, so a number spent
-- on a record that is later deleted stays spent — which is the point: the
-- audit rows that name it do not go away when the record does.

CREATE OR REPLACE FUNCTION public.assign_cooperative_public_id()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  code TEXT;
  seq  BIGINT;
BEGIN
  IF NEW.public_id IS NOT NULL THEN
    RETURN NEW;   -- the backfill and any restore set it explicitly
  END IF;
  code := public.ng_state_code(NEW.state);
  seq  := public.next_public_id_seq('CP:' || code);
  NEW.public_id := 'CP-' || code || '-' || LPAD(seq::TEXT, 4, '0');
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.assign_farmer_public_id()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  code TEXT;
  seq  BIGINT;
  body TEXT;
BEGIN
  IF NEW.public_id IS NOT NULL THEN
    RETURN NEW;
  END IF;
  code := public.ng_state_code(NEW.state);
  seq  := public.next_public_id_seq('FM:' || code);
  body := 'FM-' || code || '-' || LPAD(seq::TEXT, 6, '0');
  NEW.public_id := body || '-' || public.damm_check_digit(body)::TEXT;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cooperatives_public_id ON public.cooperatives;
CREATE TRIGGER trg_cooperatives_public_id
  BEFORE INSERT ON public.cooperatives
  FOR EACH ROW
  EXECUTE FUNCTION public.assign_cooperative_public_id();

DROP TRIGGER IF EXISTS trg_farmers_public_id ON public.farmers;
CREATE TRIGGER trg_farmers_public_id
  BEFORE INSERT ON public.farmers
  FOR EACH ROW
  EXECUTE FUNCTION public.assign_farmer_public_id();

-- ---------------------------------------------------------------------------
-- 5. Immutability
-- ---------------------------------------------------------------------------
--
-- "Unique, immutable, never reused or edited."
--
-- Enforced in the database rather than in the API, because the reason to
-- enforce it is that an ID appears in exports, consent forms and audit rows
-- that were printed months ago. A rule that only one code path respects is
-- not that rule.
--
-- Note what this means for a farmer who moves state: the ID keeps the state
-- they were registered in. That is the same trade the agent IDs make, and
-- the current state is a separate, editable column.

CREATE OR REPLACE FUNCTION public.record_public_id_is_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.public_id IS NOT NULL AND NEW.public_id IS DISTINCT FROM OLD.public_id THEN
    RAISE EXCEPTION
      'public_id is immutable (% cannot become %)', OLD.public_id, NEW.public_id
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cooperatives_public_id_immutable ON public.cooperatives;
CREATE TRIGGER trg_cooperatives_public_id_immutable
  BEFORE UPDATE ON public.cooperatives
  FOR EACH ROW
  EXECUTE FUNCTION public.record_public_id_is_immutable();

DROP TRIGGER IF EXISTS trg_farmers_public_id_immutable ON public.farmers;
CREATE TRIGGER trg_farmers_public_id_immutable
  BEFORE UPDATE ON public.farmers
  FOR EACH ROW
  EXECUTE FUNCTION public.record_public_id_is_immutable();

-- ---------------------------------------------------------------------------
-- 6. Backfill
-- ---------------------------------------------------------------------------
--
-- "Backfill IDs for all existing cooperatives and farmers."
--
-- In creation order, so the sequence within a state reads chronologically
-- and the oldest cooperative in Oyo is CP-OY-0001. Done here rather than in
-- a script so that the column is never partly populated: a deploy cannot
-- leave half the farmers with an ID because someone forgot to run step two.

DO $$
DECLARE
  r      RECORD;
  code   TEXT;
  seq    BIGINT;
  body   TEXT;
BEGIN
  FOR r IN
    SELECT id, state FROM public.cooperatives
    WHERE public_id IS NULL
    ORDER BY created_at NULLS LAST, id
  LOOP
    code := public.ng_state_code(r.state);
    seq  := public.next_public_id_seq('CP:' || code);
    UPDATE public.cooperatives
       SET public_id = 'CP-' || code || '-' || LPAD(seq::TEXT, 4, '0')
     WHERE id = r.id;
  END LOOP;

  FOR r IN
    SELECT id, state FROM public.farmers
    WHERE public_id IS NULL
    ORDER BY created_at NULLS LAST, id
  LOOP
    code := public.ng_state_code(r.state);
    seq  := public.next_public_id_seq('FM:' || code);
    body := 'FM-' || code || '-' || LPAD(seq::TEXT, 6, '0');
    UPDATE public.farmers
       SET public_id = body || '-' || public.damm_check_digit(body)::TEXT
     WHERE id = r.id;
  END LOOP;
END;
$$;

COMMIT;
