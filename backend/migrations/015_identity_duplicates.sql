-- 015_identity_duplicates.sql
--
-- One BVN, one person.
--
-- THE PROBLEM
--
-- `farmers.bvn` and `farmers.nin` are plain TEXT with no constraint of any
-- kind. The same BVN can be entered on ten farmers and nothing anywhere
-- notices. Since BVN is not validated against a live bank registry, the
-- number an agent types is accepted on trust — and the one check that costs
-- nothing, "has this been used before?", was never made.
--
-- That is not a tidiness problem. A duplicated BVN is how one person collects
-- several loans under several identities, and the credit score is computed
-- per farmer row, so each clone starts clean.
--
-- THE APPROACH
--
-- A keyed hash of the number, not the number itself, is what gets compared:
--
--   bvn_hash = HMAC-SHA256(pepper, normalised_bvn)
--
-- The pepper lives in the application environment (IDENTITY_HASH_PEPPER),
-- never in the database. This matters more than it might look: a BVN is 11
-- digits, so the whole space is 10^11 values — a plain SHA-256 column could
-- be brute-forced back to the original numbers in minutes by anyone who got a
-- copy of the table. With a secret pepper they cannot, because the hash
-- cannot be computed without it.
--
-- It also means the duplicate check never needs to read the raw number, which
-- is the direction the Role IDs document points: raw NIN/BVN readable only by
-- the Super Admin, with a reason logged.
--
-- The hash is computed in Node (`src/services/identity/hash.js`) rather than
-- in SQL, precisely so the pepper stays out of the database.
--
-- CHANGING THE PEPPER INVALIDATES EVERY HASH. Rotating it means re-hashing
-- every row from the raw values; `scripts/backfill-identity-hashes.js` does
-- that, and it must be run once after this migration to populate the hashes
-- of farmers who already exist.

ALTER TABLE public.farmers
  ADD COLUMN IF NOT EXISTS bvn_hash TEXT,
  ADD COLUMN IF NOT EXISTS nin_hash TEXT,
  -- Set only by an admin deliberately letting a known duplicate through.
  -- Excluded from the unique index below, so the block is the default and
  -- passing it is an explicit, recorded act rather than a silent exception.
  ADD COLUMN IF NOT EXISTS bvn_duplicate_override BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS nin_duplicate_override BOOLEAN NOT NULL DEFAULT false;

-- The constraint that does the actual preventing.
--
-- Partial on two conditions:
--   * hash IS NOT NULL — a farmer recorded without a BVN is normal, and many
--     such rows must coexist.
--   * NOT overridden   — an admin-approved duplicate stays out of the index
--     so it can exist, while every other attempt is refused.
CREATE UNIQUE INDEX IF NOT EXISTS uq_farmers_bvn_hash
  ON public.farmers(bvn_hash)
  WHERE bvn_hash IS NOT NULL AND bvn_duplicate_override = false;

CREATE UNIQUE INDEX IF NOT EXISTS uq_farmers_nin_hash
  ON public.farmers(nin_hash)
  WHERE nin_hash IS NOT NULL AND nin_duplicate_override = false;

-- ---------------------------------------------------------------------------
-- The duplicate queue
-- ---------------------------------------------------------------------------
--
-- A refused entry is not just an error message to the agent; it is a finding
-- that someone should look at. Two farmers in different cooperatives sharing
-- a BVN is either a typo or a person registering twice, and an admin with the
-- Data quality permission set decides which.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'duplicate_flag_kind') THEN
    CREATE TYPE public.duplicate_flag_kind AS ENUM ('bvn', 'nin');
  END IF;
END$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'duplicate_flag_status') THEN
    CREATE TYPE public.duplicate_flag_status AS ENUM (
      'open',        -- waiting for an admin
      'released',    -- the number was cleared from the older record; the new entry may proceed
      'rejected',    -- the new entry was wrong and was not admitted
      'overridden'   -- deliberately allowed to coexist; the override flag is set
    );
  END IF;
END$$;

CREATE TABLE IF NOT EXISTS public.identity_duplicate_flags (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind          public.duplicate_flag_kind NOT NULL,
  -- The hash that collided. The raw number is deliberately absent: the whole
  -- point of hashing is that this table never holds it either.
  value_hash    TEXT NOT NULL,
  -- The farmer who already holds the number.
  existing_farmer_id UUID REFERENCES public.farmers(id) ON DELETE CASCADE,
  -- The farmer the attempt was for, when one exists. On a blocked CREATE the
  -- row was never written, so this is NULL and the attempt is described by
  -- the fields below instead.
  attempted_farmer_id UUID REFERENCES public.farmers(id) ON DELETE SET NULL,
  attempted_name      TEXT,
  attempted_phone     TEXT,
  attempted_cooperative_id UUID REFERENCES public.cooperatives(id) ON DELETE SET NULL,
  raised_by_agent_id  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  raised_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  status        public.duplicate_flag_status NOT NULL DEFAULT 'open',
  resolution_note TEXT,
  resolved_by   UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  resolved_at   TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_duplicate_flags_status
  ON public.identity_duplicate_flags(status, raised_at DESC);

CREATE INDEX IF NOT EXISTS idx_duplicate_flags_existing_farmer
  ON public.identity_duplicate_flags(existing_farmer_id);

-- One OPEN flag per colliding value. A cooperative meeting where an agent
-- retries the same entry six times should produce one item in the queue, not
-- six identical ones.
CREATE UNIQUE INDEX IF NOT EXISTS uq_duplicate_flags_open
  ON public.identity_duplicate_flags(kind, value_hash)
  WHERE status = 'open';

-- ---------------------------------------------------------------------------
-- Reading a raw identity number is itself an event
-- ---------------------------------------------------------------------------
--
-- The Role IDs document: raw NIN/BVN is unreadable to everyone except the
-- Super Admin, "with reason logged". A reason that is captured but not stored
-- is theatre, so it is stored here, and the read is refused if it is absent.

CREATE TABLE IF NOT EXISTS public.identity_reveal_log (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  farmer_id  UUID NOT NULL REFERENCES public.farmers(id) ON DELETE CASCADE,
  kind       public.duplicate_flag_kind NOT NULL,
  viewed_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reason     TEXT NOT NULL,
  ip_address TEXT,
  viewed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_identity_reveal_farmer
  ON public.identity_reveal_log(farmer_id, viewed_at DESC);

CREATE INDEX IF NOT EXISTS idx_identity_reveal_viewer
  ON public.identity_reveal_log(viewed_by, viewed_at DESC);

COMMENT ON COLUMN public.farmers.bvn_hash IS
  'HMAC-SHA256(IDENTITY_HASH_PEPPER, digits of bvn). Computed in Node so the pepper never reaches the database. Rotating the pepper requires re-running scripts/backfill-identity-hashes.js.';

COMMENT ON COLUMN public.farmers.bvn_duplicate_override IS
  'True only when an admin deliberately admitted a known duplicate. Excluded from uq_farmers_bvn_hash, so the block is the default.';
