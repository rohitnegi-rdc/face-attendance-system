-- Operator face sign-in, steps 3 and 4 of "attendance straight from one link" (2026-12-28). One
-- link for the whole company (/operator): the operator takes their photo and their pump opens.
-- Pump IDs, passwords and pump links work exactly as before; this only adds a way in.

-- Switched on per Area at /admin/operators, off by default, so it is tried in one Area first.
ALTER TABLE areas ADD COLUMN IF NOT EXISTS operator_link_enabled BOOLEAN NOT NULL DEFAULT false;

-- signout_version: a face sign-in carries it, so "Sign out phone" (adding 1) ends every phone the
-- operator is signed in on. last_sign_in_at: shown on the operator's card.
ALTER TABLE operators
    ADD COLUMN IF NOT EXISTS signout_version INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS last_sign_in_at TIMESTAMPTZ;

-- The operator who sent the photo, when it came from a face sign-in. An operator moved while their
-- shift start is open stays on the old pump until that shift is closed (hooks.server.ts).
ALTER TABLE attendance_sessions
    ADD COLUMN IF NOT EXISTS operator_id UUID REFERENCES operators(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS attendance_sessions_operator_open_idx ON attendance_sessions (operator_id)
    WHERE operator_id IS NOT NULL AND session_type = 'morning' AND pairing_status = 'open';

-- A phone signed in by face: its shift end reminders follow the operator to a new pump.
ALTER TABLE push_subscriptions
    ADD COLUMN IF NOT EXISTS operator_id UUID REFERENCES operators(id) ON DELETE SET NULL;

-- A new operator's own request: their photo from the link, sent to the plant managers of the
-- nearest plants (by the phone's location), who choose the pump. The phone keeps a secret and
-- asks with it until the request is decided; only its hash is stored.
CREATE TABLE IF NOT EXISTS operator_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    secret_hash TEXT NOT NULL UNIQUE,
    embedding VECTOR(512) NOT NULL,
    photo TEXT,
    name TEXT,
    lat DOUBLE PRECISION,
    lng DOUBLE PRECISION,
    -- Nearest plants first; empty when the phone gave no location or no plant is near: then only
    -- admins see it.
    near_plant_ids UUID[] NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
    operator_id UUID REFERENCES operators(id) ON DELETE SET NULL,
    decided_by_role TEXT,
    decided_by_name TEXT,
    decided_at TIMESTAMPTZ,
    reject_reason TEXT,
    -- The phone signed in once with the approved request; the secret opens nothing after that.
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS operator_requests_pending_idx ON operator_requests (created_at)
    WHERE status = 'pending';

-- "New person acting as operator": a plant manager's Ignore, so the notice does not come back.
CREATE TABLE IF NOT EXISTS operator_standin_dismissed (
    person_id UUID PRIMARY KEY REFERENCES persons(id) ON DELETE CASCADE,
    dismissed_by_role TEXT NOT NULL,
    dismissed_by_id UUID,
    dismissed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
