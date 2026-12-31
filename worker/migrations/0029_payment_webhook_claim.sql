-- Payment webhook claim/reclaim: a Worker that dies after recording an
-- event but before finishing it must not strand the event as a permanent
-- "duplicate". Processing claims the row with an expiry; a provider retry
-- reclaims received/processing rows once the claim expires (legacy rows
-- have no claim and reclaim immediately), and a reused event id with a
-- different payload_hash is a 409 payload conflict, not a duplicate.
ALTER TABLE provider_events ADD COLUMN claim_token TEXT;
ALTER TABLE provider_events ADD COLUMN claim_expires_at TEXT;
ALTER TABLE provider_events ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE provider_events ADD COLUMN last_error TEXT;
