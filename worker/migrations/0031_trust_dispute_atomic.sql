-- Trust order suspension gets its own columns, separate from the
-- independent safety/admin order suspension, so rejecting/resolving/
-- lifting a trust incident can never clear (or be blocked by) an
-- independent pause. Legacy trust pauses stored in the shared column
-- are moved by reason.
ALTER TABLE users ADD COLUMN trust_order_suspended_until TEXT;
ALTER TABLE users ADD COLUMN trust_order_suspension_reason TEXT;
UPDATE users
SET trust_order_suspended_until = order_suspended_until,
    trust_order_suspension_reason = suspension_reason,
    order_suspended_until = NULL,
    suspension_reason = NULL
WHERE suspension_reason = 'إيقاف مؤقت بعد واقعة ثقة خطيرة مثبتة ومراجعة إدارة'
  AND trust_order_suspended_until IS NULL;
-- One open dispute complaint per order: a concurrent second dispute
-- rolls its whole batch back. If legacy duplicates exist this index
-- creation fails and must be reconciled first (readiness reports it);
-- do not apply blindly to production.
CREATE UNIQUE INDEX IF NOT EXISTS idx_complaints_one_open_dispute
  ON complaints(order_id) WHERE category='dispute' AND status IN ('open','reviewing');
