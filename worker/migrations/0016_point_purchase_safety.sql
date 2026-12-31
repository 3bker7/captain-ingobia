-- Point purchase safety: manual transfer reference, lifecycle states, atomic claim token.
-- States: pending, confirmed, rejected, expired, failed, refunded, disputed.
-- No provider is activated by this migration.
ALTER TABLE point_purchases ADD COLUMN transfer_reference TEXT;
ALTER TABLE point_purchases ADD COLUMN status_reason TEXT;
ALTER TABLE point_purchases ADD COLUMN refunded_at TEXT;
ALTER TABLE point_purchases ADD COLUMN disputed_at TEXT;
ALTER TABLE point_purchases ADD COLUMN fulfillment_token TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_point_purchases_transfer_reference
  ON point_purchases(transfer_reference) WHERE transfer_reference IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_point_purchases_provider_checkout
  ON point_purchases(provider, provider_checkout_id)
  WHERE provider IS NOT NULL AND provider_checkout_id IS NOT NULL;
