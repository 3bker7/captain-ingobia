-- Operational review, dispute resolution and notification read state.
ALTER TABLE users ADD COLUMN verification_document_reference TEXT;
ALTER TABLE users ADD COLUMN verification_note TEXT;
ALTER TABLE users ADD COLUMN verification_reviewed_at TEXT;
ALTER TABLE users ADD COLUMN verification_reviewed_by TEXT;
ALTER TABLE orders ADD COLUMN pre_dispute_status TEXT;
ALTER TABLE notifications ADD COLUMN read_at TEXT;
ALTER TABLE complaints ADD COLUMN resolution_note TEXT;
ALTER TABLE complaints ADD COLUMN resolution_outcome TEXT;
ALTER TABLE complaints ADD COLUMN resolved_by TEXT;
ALTER TABLE complaints ADD COLUMN resolved_at TEXT;
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications(user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_complaints_status_created ON complaints(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_users_verification_status ON users(role, verification_status);
