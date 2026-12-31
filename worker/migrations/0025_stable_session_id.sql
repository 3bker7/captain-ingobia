-- Stable device-session id: token_hash rotates on refresh/role-switch,
-- session_id does not, so GET/DELETE /api/me/sessions/:id keeps pointing
-- at the same device row after rotation. Legacy rows are backfilled from
-- the current token hash; runtime ensure does the same on Node/Worker.
ALTER TABLE sessions ADD COLUMN session_id TEXT;
UPDATE sessions SET session_id = substr(token_hash, 1, 32)
  WHERE session_id IS NULL OR session_id = '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_session_id
  ON sessions(session_id) WHERE session_id IS NOT NULL;
