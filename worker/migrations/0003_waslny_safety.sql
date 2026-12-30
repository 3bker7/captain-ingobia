-- Captain Ingobia «وصلني» vehicle types and motorcycle safety rule.
-- Additive only: existing users/orders are preserved. Existing users have
-- gender NULL and are prompted before creating/taking passenger rides.
ALTER TABLE users ADD COLUMN gender TEXT CHECK(gender IS NULL OR gender IN ('male','female'));
ALTER TABLE users ADD COLUMN order_suspended_until TEXT;
ALTER TABLE users ADD COLUMN suspension_reason TEXT;
ALTER TABLE orders ADD COLUMN ride_vehicle_type TEXT
  CHECK(ride_vehicle_type IS NULL OR ride_vehicle_type IN ('taxi','private_car','microbus','motorcycle'));
CREATE TABLE IF NOT EXISTS safety_violations (
  id TEXT PRIMARY KEY,
  captain_id TEXT NOT NULL REFERENCES users(id),
  order_id TEXT REFERENCES orders(id),
  type TEXT NOT NULL,
  reason TEXT NOT NULL,
  suspended_until TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_safety_violations_captain_created
  ON safety_violations(captain_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_users_order_suspended_until
  ON users(order_suspended_until);

ALTER TABLE orders ADD COLUMN preferred_captain_gender TEXT NOT NULL DEFAULT 'any' CHECK (preferred_captain_gender IN ('any','male','female'));
