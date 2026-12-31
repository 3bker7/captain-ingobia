-- ChatGPT review fixes: coupon redemption idempotency.
-- D1/SQLite has no ADD COLUMN IF NOT EXISTS; run once. Worker runtime also
-- adds the column conditionally for databases that have not run migrations.
ALTER TABLE coupon_redemptions ADD COLUMN idempotency_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_coupon_redemptions_idempotency
  ON coupon_redemptions(user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
