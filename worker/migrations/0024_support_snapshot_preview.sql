-- Support inbox stable snapshot pagination + public-preview lookups.
-- Snapshot keyset filters created_at/updated_at <= snapshotAt and orders
-- by (status priority, updated_at, id); branch indexes from 0023 cover
-- assigned/user/priority, this covers the snapshot bound. Preview reads
-- latest public message via idx_support_messages_thread_visible_page.
CREATE INDEX IF NOT EXISTS idx_support_threads_snapshot_page
  ON support_threads(updated_at DESC, id DESC);
