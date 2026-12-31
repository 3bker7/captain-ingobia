-- Admin dashboard: overview is summary-only; each operational list is
-- keyset-paginated in its own section. These indexes match those sorts
-- and the aggregated summary counts.
CREATE INDEX IF NOT EXISTS idx_admin_complaints_page
  ON complaints((CASE WHEN status IN ('open','reviewing') THEN 0 ELSE 1 END),
    COALESCE(sla_due_at, created_at), id);
CREATE INDEX IF NOT EXISTS idx_captain_documents_created_id
  ON captain_documents(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_point_purchases_created_id
  ON point_purchases(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_point_purchases_status_created
  ON point_purchases(status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_coupons_created_id
  ON coupons(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_fee_tiers_active_min
  ON fee_tiers(active, min_fare, id);
CREATE INDEX IF NOT EXISTS idx_fraud_flags_created_id
  ON fraud_flags(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_fraud_flags_status_created
  ON fraud_flags(status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_trust_incidents_priority_page
  ON trust_incidents((CASE WHEN status IN ('reported','under_review') THEN 0 ELSE 1 END),
    created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_safety_violations_created_id
  ON safety_violations(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_provider_events_received_id
  ON provider_events(received_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_phone_challenges_created_id
  ON phone_verification_challenges(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_notification_deliveries_created_id
  ON notification_deliveries(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_created_id
  ON audit_log(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_ledger_created_id
  ON ledger(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_ledger_type_amount
  ON ledger(type, amount);
