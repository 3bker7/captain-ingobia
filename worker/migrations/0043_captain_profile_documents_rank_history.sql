-- release-compat: enum-widening rebuild reviewed (same columns, wider CHECK, every row preserved; old code unaffected)
-- P1 captain profile + verification documents + activity-rank history.
-- 1) users.profile_photo_visibility (default 'hidden': a profile photo is
--    never public until the owner opts in) and users.avatar3d_id.
-- 2) captain_documents document_type CHECK widened for the new required
--    set (national_id_front/back, selfie_front/left/right) and the
--    optional profile_photo. The legacy 'national_id' value stays valid
--    and counts as the front for previously approved captains. Widening a
--    SQLite CHECK requires the same preserve-every-row rebuild as 0034;
--    it is expand-only in substance (same columns, wider enum, old code
--    reads/inserts the old values unchanged) but the release-compat guard
--    flags any rebuild, so this migration needs that reviewed exception
--    recorded before deploy. Do not apply blindly to production:
--    reconcile the D1 migration ledger and actual schema first, as
--    documented in docs/DEPLOYMENT.md.
-- 3) rank_history: activity level recorded when it changes after a
--    completed order. Tracking starts with this migration; the first
--    completion afterwards records the then-current level as baseline and
--    nothing is backfilled, so "times the historical highest level was
--    reached" counts only from here on.
ALTER TABLE users ADD COLUMN profile_photo_visibility TEXT NOT NULL DEFAULT 'hidden' CHECK(profile_photo_visibility IN ('public','hidden'));
ALTER TABLE users ADD COLUMN avatar3d_id TEXT;
PRAGMA foreign_keys=OFF;
CREATE TABLE captain_documents_new (
  id TEXT PRIMARY KEY, captain_id TEXT NOT NULL REFERENCES users(id),
  document_type TEXT NOT NULL CHECK(document_type IN ('national_id_front','national_id_back','selfie_front','selfie_left','selfie_right','driving_license','vehicle_license','vehicle_photo','driver_operation_card','vehicle_operation_permit','profile_photo','national_id')),
  file_name TEXT, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, sha256 TEXT NOT NULL,
  data_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','superseded','expired')),
  review_note TEXT, reviewed_by TEXT, reviewed_at TEXT, expires_at TEXT, superseded_at TEXT,
  image_width INTEGER, image_height INTEGER,
  image_destroyed_at TEXT, image_destroyed_reason TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
INSERT INTO captain_documents_new
  (id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,data_url,status,
   review_note,reviewed_by,reviewed_at,expires_at,superseded_at,image_width,image_height,
   image_destroyed_at,image_destroyed_reason,created_at,updated_at)
SELECT id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,data_url,status,
   review_note,reviewed_by,reviewed_at,expires_at,superseded_at,image_width,image_height,
   image_destroyed_at,image_destroyed_reason,created_at,updated_at
FROM captain_documents;
DROP TABLE captain_documents;
ALTER TABLE captain_documents_new RENAME TO captain_documents;
CREATE INDEX IF NOT EXISTS idx_captain_documents_captain
  ON captain_documents(captain_id,status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_captain_documents_created_id
  ON captain_documents(created_at DESC, id DESC);
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS rank_history (
  id TEXT PRIMARY KEY, captain_id TEXT NOT NULL REFERENCES users(id),
  order_id TEXT UNIQUE REFERENCES orders(id),
  level TEXT NOT NULL, level_index INTEGER NOT NULL CHECK(level_index >= 0),
  weighted_orders REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rank_history_captain_created
  ON rank_history(captain_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_rank_history_captain_level
  ON rank_history(captain_id, level_index DESC);
