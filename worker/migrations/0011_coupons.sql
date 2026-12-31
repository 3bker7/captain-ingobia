-- Free in-app marketing coupons. Creation/editing is admin+developer only
-- in the API; fare credit is platform-funded and never reduces captain fare.
ALTER TABLE users ADD COLUMN fare_credit_balance REAL NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN fare_credit_applied REAL NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS coupons (
  id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
  audience TEXT NOT NULL CHECK(audience IN ('customer','captain','both')),
  reward_type TEXT NOT NULL CHECK(reward_type IN ('fee_exempt_orders','negotiation_points','fare_credit')),
  amount REAL NOT NULL CHECK(amount > 0), max_redemptions INTEGER, per_user_limit INTEGER NOT NULL DEFAULT 1,
  starts_at TEXT, expires_at TEXT, active INTEGER NOT NULL DEFAULT 1,
  redemption_count INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id TEXT PRIMARY KEY, coupon_id TEXT NOT NULL REFERENCES coupons(id), user_id TEXT NOT NULL REFERENCES users(id),
  reward_type TEXT NOT NULL, amount REAL NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_user ON coupon_redemptions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_coupon_user ON coupon_redemptions(coupon_id, user_id);
