-- Provider-ready payment / phone verification / FCM architecture.
-- Additive only. Runtime ensures in worker/src/index.js mirror this for
-- databases where migrations have not been applied yet.
ALTER TABLE users ADD COLUMN phone_verified_at TEXT;
ALTER TABLE users ADD COLUMN phone_verification_status TEXT NOT NULL DEFAULT 'unverified';
ALTER TABLE point_purchases ADD COLUMN provider TEXT;
ALTER TABLE point_purchases ADD COLUMN provider_checkout_id TEXT;
ALTER TABLE point_purchases ADD COLUMN provider_status TEXT;
ALTER TABLE point_purchases ADD COLUMN currency TEXT NOT NULL DEFAULT 'EGP';
ALTER TABLE point_purchases ADD COLUMN idempotency_key TEXT;
ALTER TABLE point_purchases ADD COLUMN checkout_url TEXT;
ALTER TABLE point_purchases ADD COLUMN expires_at TEXT;
ALTER TABLE point_purchases ADD COLUMN confirmed_at TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_point_purchases_idempotency
  ON point_purchases(idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS provider_events (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, event_id TEXT NOT NULL,
  event_type TEXT NOT NULL, entity_type TEXT, entity_id TEXT,
  payload_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'received',
  received_at TEXT NOT NULL, processed_at TEXT,
  UNIQUE(provider, event_id)
);
CREATE TABLE IF NOT EXISTS phone_verification_challenges (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  phone_e164 TEXT NOT NULL, phone_hash TEXT NOT NULL, code_hash TEXT,
  provider TEXT, provider_message_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending_provider',
  attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 5,
  expires_at TEXT NOT NULL, verified_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS push_devices (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL DEFAULT 'fcm', platform TEXT NOT NULL,
  token TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active',
  last_seen_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notification_deliveries (
  id TEXT PRIMARY KEY, notification_id TEXT NOT NULL REFERENCES notifications(id),
  user_id TEXT NOT NULL REFERENCES users(id), device_id TEXT REFERENCES push_devices(id),
  channel TEXT NOT NULL DEFAULT 'fcm', status TEXT NOT NULL DEFAULT 'pending_provider',
  provider_message_id TEXT, attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT, last_error TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(notification_id, device_id, channel)
);
CREATE INDEX IF NOT EXISTS idx_provider_events_entity ON provider_events(entity_type, entity_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_phone_challenges_user ON phone_verification_challenges(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_push_devices_user ON push_devices(user_id, status);
CREATE INDEX IF NOT EXISTS idx_notification_deliveries_status ON notification_deliveries(status, next_attempt_at);
