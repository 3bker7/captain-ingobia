-- Notification governance: per-account push switches (support/rewards/
-- marketing/quietHours; marketing opt-in) and the category of every in-app
-- notification. Essential orders/account notifications are never governed
-- by these preferences. Runtime ensure adds the same columns for databases
-- that have not applied this migration; do not apply to production without
-- the read-only D1 ledger/schema reconciliation in docs/DEPLOYMENT.md.
ALTER TABLE users ADD COLUMN notification_preferences TEXT;
ALTER TABLE notifications ADD COLUMN category TEXT NOT NULL DEFAULT 'account';
CREATE INDEX IF NOT EXISTS idx_notifications_user_category_created
  ON notifications(user_id, category, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notification_deliveries_user_created
  ON notification_deliveries(user_id, created_at DESC);
