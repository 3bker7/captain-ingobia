-- Captain offers expire ten minutes after the server creates them.
-- Legacy rows keep expires_at NULL and are never given an invented
-- deadline; only new offers receive a stored expiry.
ALTER TABLE offers ADD COLUMN expires_at TEXT;
CREATE INDEX IF NOT EXISTS idx_offers_pending_expiry ON offers(status, expires_at);
