ALTER TABLE users ADD COLUMN trust_probation_until TEXT;
ALTER TABLE users ADD COLUMN trust_restriction TEXT NOT NULL DEFAULT 'none';
ALTER TABLE users ADD COLUMN trust_restriction_reason TEXT;

CREATE TABLE IF NOT EXISTS trust_incidents (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  reporter_id TEXT REFERENCES users(id),
  order_id TEXT REFERENCES orders(id),
  complaint_id TEXT UNIQUE REFERENCES complaints(id),
  type TEXT NOT NULL CHECK(type IN ('theft','fraud','safety','damage','delay','no_show','abuse','payment','quality','other')),
  severity TEXT NOT NULL DEFAULT 'minor' CHECK(severity IN ('minor','medium','serious')),
  status TEXT NOT NULL DEFAULT 'reported' CHECK(status IN ('reported','under_review','proven','rejected','resolved')),
  details TEXT NOT NULL,
  evidence_note TEXT,
  review_note TEXT,
  reviewed_by TEXT REFERENCES users(id),
  reviewed_at TEXT,
  probation_until TEXT,
  restriction TEXT NOT NULL DEFAULT 'none' CHECK(restriction IN ('none','monitoring','limited_value','orders_paused')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trust_incidents_user_status ON trust_incidents(user_id,status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_trust_incidents_status_created ON trust_incidents(status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_trust_incidents_order ON trust_incidents(order_id);
CREATE INDEX IF NOT EXISTS idx_ratings_ratee_rater ON ratings(ratee_id,rater_id);
CREATE INDEX IF NOT EXISTS idx_orders_cancelled_by ON orders(cancelled_by,status);
