-- Captain document image destruction: when a document is superseded by a
-- replacement or expires, the stored image itself is destroyed immediately
-- (data_url/file_name/sha256 cleared) while the metadata row and an
-- audit_log 'image_destroyed' record (no image content) remain. No
-- day-count retention is invented here; destruction is event-driven.
ALTER TABLE captain_documents ADD COLUMN image_destroyed_at TEXT;
ALTER TABLE captain_documents ADD COLUMN image_destroyed_reason TEXT;
