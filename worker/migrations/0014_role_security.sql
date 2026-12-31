ALTER TABLE complaints ADD COLUMN assigned_to TEXT;
ALTER TABLE complaints ADD COLUMN assigned_at TEXT;
CREATE INDEX IF NOT EXISTS idx_complaints_assigned ON complaints(assigned_to,status);
