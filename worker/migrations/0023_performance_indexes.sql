-- Performance indexes chosen from EXPLAIN QUERY PLAN on seeded
-- Node-runtime and Worker-schema databases (5k orders/offers/threads):
-- mine (customer) used a temp B-tree for the id tie-breaker, captain
-- earnings scanned by captain only, support inbox sorted with a temp
-- B-tree (status-priority CASE), and owner messages filtered
-- is_internal after the thread lookup. Runtime ensure in Node+Worker
-- creates the same indexes, so this migration is belt-and-braces.
CREATE INDEX IF NOT EXISTS idx_orders_customer_created_id
  ON orders(customer_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_orders_captain_created_id
  ON orders(captain_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_orders_captain_earnings
  ON orders(captain_id, final_fare, platform_fee) WHERE status = 'completed';
CREATE INDEX IF NOT EXISTS idx_support_threads_priority_page
  ON support_threads((CASE status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END), updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_support_threads_user_priority_page
  ON support_threads(user_id, (CASE status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END), updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_support_threads_assigned_priority_page
  ON support_threads(assigned_to, (CASE status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END), updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_support_messages_thread_visible_page
  ON support_messages(thread_id, is_internal, created_at, id);
