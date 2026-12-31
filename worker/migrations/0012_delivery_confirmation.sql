CREATE TABLE IF NOT EXISTS delivery_confirmation_codes (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  customer_id TEXT NOT NULL REFERENCES users(id),
  captain_id TEXT REFERENCES users(id),
  code_hash TEXT NOT NULL,
  code_salt TEXT NOT NULL,
  hash_algo TEXT NOT NULL,
  code_ciphertext TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','consumed','locked','expired','superseded','frozen')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  locked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_delivery_codes_one_active
  ON delivery_confirmation_codes(order_id) WHERE status='active';
CREATE INDEX IF NOT EXISTS idx_delivery_codes_order_created
  ON delivery_confirmation_codes(order_id, created_at DESC);
