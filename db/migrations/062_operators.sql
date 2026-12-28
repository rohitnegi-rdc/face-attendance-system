-- Pump operators, step 1 of "attendance straight from one link" (2026-12-21). A list of who the
-- operators are, with their face and their pump. Nothing on the pump side reads it yet: pump IDs,
-- passwords, links and the shift flow work exactly as before.
CREATE TABLE IF NOT EXISTS operators (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pump_id UUID NOT NULL REFERENCES pumps(id) ON DELETE CASCADE,
    -- NULL until someone types it; the page then shows the name the worker already has.
    name TEXT,
    -- The face people see, as a data URL (like person_face_vectors.source_photo_crop_url).
    photo TEXT,
    photo_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
    -- 'auto': registered from the operator photos the pump already sent.
    source TEXT NOT NULL CHECK (source IN ('auto', 'admin', 'plant-manager')),
    -- When the present pump was set; an operator photo sent elsewhere after this is asked about.
    pump_since TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    removed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS operators_pump_idx ON operators (pump_id) WHERE status = 'active';

-- What an operator is recognised by. A removed operator keeps theirs, so the system does not
-- register the same person again by itself.
CREATE TABLE IF NOT EXISTS operator_faces (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id UUID NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
    embedding VECTOR(512) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS operator_faces_operator_idx ON operator_faces (operator_id);

-- Every change of pump: from where, to where, when and by whom. The first row has no "from".
CREATE TABLE IF NOT EXISTS operator_moves (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id UUID NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
    from_pump_id UUID REFERENCES pumps(id) ON DELETE SET NULL,
    to_pump_id UUID REFERENCES pumps(id) ON DELETE SET NULL,
    by_role TEXT NOT NULL,
    by_name TEXT,
    moved_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS operator_moves_operator_idx ON operator_moves (operator_id, moved_at DESC);

-- A worker is one row per pump; this says which operator those rows are.
ALTER TABLE persons ADD COLUMN IF NOT EXISTS operator_id UUID REFERENCES operators(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS persons_operator_idx ON persons (operator_id) WHERE operator_id IS NOT NULL;
