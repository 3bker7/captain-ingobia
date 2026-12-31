-- Repair indexes created with older shorter definitions (readiness 503 in
-- production). Non-unique indexes only; safe to drop and recreate.
DROP INDEX IF EXISTS idx_sessions_user;
CREATE INDEX idx_sessions_user ON sessions(user_id, last_seen_at DESC);
DROP INDEX IF EXISTS idx_fee_tiers_active_min;
CREATE INDEX idx_fee_tiers_active_min ON fee_tiers(active, min_fare, id);
DROP INDEX IF EXISTS idx_fraud_flags_status_created;
CREATE INDEX idx_fraud_flags_status_created ON fraud_flags(status, created_at DESC, id DESC);
