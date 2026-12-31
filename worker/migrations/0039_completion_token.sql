-- DB-04: per-attempt completion token. Dependent completion statements are
-- guarded by this token, never by completed_at (two concurrent verifies can
-- share the same millisecond). Local migration only; do not apply to
-- production without the read-only D1 reconciliation in docs/DEPLOYMENT.md.
ALTER TABLE orders ADD COLUMN completion_token TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_completion_token
  ON orders(completion_token) WHERE completion_token IS NOT NULL;
