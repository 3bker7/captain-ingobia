-- Atomic negotiation-point consumption and referral granting.
-- negotiation_point_uses is the durable consumption record for one
-- negotiation offer: Worker inserts it in the same D1 batch as the
-- free/paid debit, the offer, the order status, audit and notification;
-- Node writes it in the same immediate transaction. A failed batch or
-- transaction therefore leaves neither a debit nor an offer behind.
CREATE TABLE IF NOT EXISTS negotiation_point_uses (
  id TEXT PRIMARY KEY,
  offer_id TEXT NOT NULL UNIQUE REFERENCES offers(id),
  captain_id TEXT NOT NULL REFERENCES users(id),
  order_id TEXT NOT NULL REFERENCES orders(id),
  date_key TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('free','paid')),
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_negotiation_point_uses_captain_date
  ON negotiation_point_uses(captain_id, date_key, created_at DESC);

-- Referral rewards are first recorded as pending once the invited captain
-- is verified and has completed an order. The pending -> granted
-- transition, both 15-order balance credits, audit and notifications land
-- in one transaction/batch, guarded by a per-attempt grant_token so a
-- retry after a failure can complete the grant exactly once and a
-- concurrent retry cannot credit twice. Legacy granted rows are backfilled
-- as already granted; they are never re-credited.
ALTER TABLE referral_rewards ADD COLUMN granted_at TEXT;
ALTER TABLE referral_rewards ADD COLUMN grant_token TEXT;
ALTER TABLE referral_rewards ADD COLUMN updated_at TEXT;
UPDATE referral_rewards
   SET granted_at=COALESCE(granted_at, created_at),
       updated_at=COALESCE(updated_at, created_at)
 WHERE status='granted';
UPDATE referral_rewards SET updated_at=COALESCE(updated_at, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_referral_rewards_grant_token
  ON referral_rewards(grant_token) WHERE grant_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_referral_rewards_status_referrer
  ON referral_rewards(status, referrer_id, created_at DESC);
