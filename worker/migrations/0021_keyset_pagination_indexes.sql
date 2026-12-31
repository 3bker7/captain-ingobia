-- Keyset pagination + JOIN eligibility indexes (performance slice).
-- Runtime ensure in worker/src/index.js and Node src/server.js mirrors
-- these for unmigrated databases; apply explicitly on production D1 too.
CREATE INDEX IF NOT EXISTS idx_orders_created_id ON orders(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_users_created_id ON users(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_offers_captain_order ON offers(captain_id, order_id);
CREATE INDEX IF NOT EXISTS idx_support_threads_page ON support_threads(status, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_support_messages_thread_page ON support_messages(thread_id, created_at, id);
