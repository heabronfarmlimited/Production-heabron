-- 025 — a partner's message to a farmer, carried by the field agent
--
-- RUN THIS FILE AS A SCRIPT. DO NOT WRAP IT IN ONE TRANSACTION.
--
-- Part 2 adds a label to an existing enum and Part 3 uses it. PostgreSQL
-- will not let a new enum label be USED in the transaction that added it,
-- which is how migration 022 failed the first time. The ALTER TYPE stands
-- alone between two committed blocks.
--
-- WHY THE MESSAGE DOES NOT GO TO THE FARMER
--
-- A supplier asked to "contact farmer" from an order. Two facts shape the
-- answer. A farmer has no account on this platform — `farmers` carries
-- `created_by_agent_id` and no `user_id`, and the mobile app belongs to
-- the field agent, not the farmer. And a farmer's phone number is
-- deliberately masked from partners, after an earlier endpoint leaked NIN,
-- BVN, phone and address together.
--
-- So an in-app message to a farmer has nowhere to land, and handing over a
-- number would undo a fix. The message goes to the field agent who holds
-- that farmer's record; the agent delivers it. The partner never sees a
-- phone number, and there is a written record of what was asked and when
-- it was passed on — which a phone call does not leave.
--
-- WHEN THERE IS NO AGENT
--
-- A farmer onboarded by an import, or by an agent who has since left, has
-- no agent on the record. That message is 'unrouted', not silently
-- dropped, so Heabron can assign it rather than a supplier waiting for an
-- answer that was never going to come.
--
-- Safe to re-run.

-- ===========================================================================
-- PART 1 — the table and its own enum (transactional)
-- ===========================================================================
BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'partner_message_status') THEN
    CREATE TYPE public.partner_message_status AS ENUM (
      'unrouted',   -- no field agent holds this farmer's record
      'routed',     -- with an agent, not yet passed on
      'delivered',  -- the agent says the farmer has it
      'closed'      -- withdrawn by the partner, or answered elsewhere
    );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.partner_messages (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id     UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,

  cooperative_id UUID REFERENCES public.cooperatives(id) ON DELETE RESTRICT,
  farmer_id      UUID REFERENCES public.farmers(id) ON DELETE RESTRICT,

  -- Who is carrying it. Null while unrouted; SET NULL rather than CASCADE
  -- because an agent leaving must not delete the record of a message a
  -- partner sent.
  agent_id       UUID REFERENCES auth.users(id) ON DELETE SET NULL,

  -- What it is about, when it is about something. Both optional: a
  -- partner may simply need to reach a farmer.
  lpo_id         UUID REFERENCES public.processor_lpos(id) ON DELETE SET NULL,
  order_id       UUID REFERENCES public.supplier_orders(id) ON DELETE SET NULL,

  body           TEXT NOT NULL CHECK (length(btrim(body)) > 0),
  status         public.partner_message_status NOT NULL DEFAULT 'unrouted',

  delivered_at   TIMESTAMPTZ,
  -- What the agent reports back: "spoke to him Tuesday", "phone off, will
  -- try at the market". The answer the partner actually wanted.
  delivery_note  TEXT,
  closed_at      TIMESTAMPTZ,

  created_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT partner_messages_one_subject CHECK (
    (farmer_id IS NOT NULL)::int + (cooperative_id IS NOT NULL)::int = 1
  ),
  -- A message cannot be with an agent and have no agent on it, and it
  -- cannot be unrouted while one is named. The status and the column have
  -- to agree or the agent's queue and the partner's view disagree.
  CONSTRAINT partner_messages_routed_has_agent CHECK (
    (status = 'unrouted') = (agent_id IS NULL)
  ),
  CONSTRAINT partner_messages_delivered_at_matches CHECK (
    (status = 'delivered') = (delivered_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_partner_messages_partner
  ON public.partner_messages(partner_id, created_at DESC);
-- The agent's queue: what is waiting for me to carry.
CREATE INDEX IF NOT EXISTS idx_partner_messages_agent_open
  ON public.partner_messages(agent_id, created_at DESC)
  WHERE status = 'routed';
-- Heabron's queue: what could not be routed to anybody.
CREATE INDEX IF NOT EXISTS idx_partner_messages_unrouted
  ON public.partner_messages(created_at DESC)
  WHERE status = 'unrouted';
CREATE INDEX IF NOT EXISTS idx_partner_messages_farmer
  ON public.partner_messages(farmer_id) WHERE farmer_id IS NOT NULL;

COMMIT;

-- ===========================================================================
-- PART 2 — the notification label, alone and uncommitted-with-nothing-else
-- ===========================================================================
-- A bare DO block auto-commits. Nothing below may use this label.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_enum e
      JOIN pg_type t ON t.oid = e.enumtypid
     WHERE t.typname = 'notification_type' AND e.enumlabel = 'partner_message'
  ) THEN
    ALTER TYPE public.notification_type ADD VALUE 'partner_message';
  END IF;
END$$;

-- ===========================================================================
-- PART 3 — anything that uses the new label (transactional)
-- ===========================================================================
BEGIN;

-- The agent's unread count comes off this. Partial, because a read
-- notification is never the answer to "what is waiting for me".
CREATE INDEX IF NOT EXISTS idx_notifications_partner_message
  ON public.notifications(user_id, created_at DESC)
  WHERE type = 'partner_message' AND is_read = false;

COMMIT;
