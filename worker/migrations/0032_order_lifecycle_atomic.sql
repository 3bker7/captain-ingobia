-- Order creation idempotency, atomic assignment/cancellation claim
-- tokens, and the real cancellation reason/category. Runtime ensure
-- adds the same columns/index; do not apply blindly to production
-- before the read-only D1 reconciliation in docs/DEPLOYMENT.md.
ALTER TABLE orders ADD COLUMN idempotency_key TEXT;
ALTER TABLE orders ADD COLUMN creation_fingerprint TEXT;
ALTER TABLE orders ADD COLUMN assignment_token TEXT;
ALTER TABLE orders ADD COLUMN cancellation_token TEXT;
ALTER TABLE orders ADD COLUMN cancellation_reason TEXT;
ALTER TABLE orders ADD COLUMN cancellation_category TEXT;
ALTER TABLE orders ADD COLUMN cancelled_at TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_customer_idempotency
  ON orders(customer_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
