-- Auth/session hardening: per-session active role + idle tracking.
-- expires_at becomes the 7-day idle deadline; created_at + 30 days is the
-- absolute cap enforced in code. Runtime ensureSeedDataOnce applies the
-- same columns/backfill idempotently; this file is the D1 record.
ALTER TABLE sessions ADD COLUMN active_role TEXT;
ALTER TABLE sessions ADD COLUMN last_seen_at TEXT;
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
