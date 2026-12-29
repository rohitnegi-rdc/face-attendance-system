-- Operator join requests sent on by a plant manager to the right plant ("Not our plant",
-- src/lib/server/operatorRequests.ts). near_plant_ids keeps the one plant that decides now; these
-- record where it came from and who sent it on, shown on the receiving plant manager's card.
ALTER TABLE operator_requests ADD COLUMN IF NOT EXISTS forwarded_from_plant_id UUID REFERENCES plants(id);
ALTER TABLE operator_requests ADD COLUMN IF NOT EXISTS forwarded_by_name TEXT;
ALTER TABLE operator_requests ADD COLUMN IF NOT EXISTS forwarded_at TIMESTAMPTZ;
