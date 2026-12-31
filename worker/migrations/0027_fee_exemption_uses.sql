-- Atomic fee-exemption reservation at order completion.
-- One row per order proves which counter/grant paid the fee relief; the
-- Worker inserts it inside the completion D1 batch with active/window and
-- orders_remaining guards, so concurrent completions cannot spend one
-- remaining exempt order twice and expiry/revocation before the batch wins.
CREATE TABLE IF NOT EXISTS fee_exemption_uses (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL CHECK(source IN ('grant','counter')),
  exemption_id TEXT REFERENCES fee_exemptions(id),
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,
  standard_fee REAL NOT NULL,
  charged_fee REAL NOT NULL,
  debited_at TEXT,
  created_at TEXT NOT NULL,
  CHECK((source='grant' AND exemption_id IS NOT NULL)
     OR (source='counter' AND exemption_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_fee_exemption_uses_exemption
  ON fee_exemption_uses(exemption_id, created_at);
CREATE INDEX IF NOT EXISTS idx_fee_exemption_uses_user
  ON fee_exemption_uses(user_id, created_at DESC);
