-- Account-link risk signals + human review gate for referral rewards.
-- Signals are evidence for a person to review, never an automatic ban:
-- no IP address or device fingerprint is stored here, and a shared
-- network/device alone never creates a signal. signal_hash is a SHA-256
-- of the shared value (document hash, normalized phone/email variant,
-- verification reference), so the raw shared value is not duplicated.
CREATE TABLE IF NOT EXISTS account_risk_signals (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, related_user_id TEXT NOT NULL,
  signal_type TEXT NOT NULL, signal_hash TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'high' CHECK(severity IN ('low','medium','high')),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','dismissed','confirmed')),
  details TEXT, created_at TEXT NOT NULL, reviewed_by TEXT, reviewed_at TEXT, review_note TEXT,
  UNIQUE(user_id, related_user_id, signal_type, signal_hash)
);
CREATE INDEX IF NOT EXISTS idx_account_risk_signals_status_created
  ON account_risk_signals(status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_account_risk_signals_pair
  ON account_risk_signals(user_id, related_user_id, status);

ALTER TABLE referral_rewards ADD COLUMN risk_review_status TEXT NOT NULL DEFAULT 'clear'
  CHECK(risk_review_status IN ('clear','pending_review','approved','rejected'));
ALTER TABLE referral_rewards ADD COLUMN risk_reasons TEXT;
ALTER TABLE referral_rewards ADD COLUMN risk_reviewed_by TEXT;
ALTER TABLE referral_rewards ADD COLUMN risk_reviewed_at TEXT;
ALTER TABLE referral_rewards ADD COLUMN risk_review_note TEXT;
