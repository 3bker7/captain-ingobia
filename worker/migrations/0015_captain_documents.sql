-- Captain document lifecycle: superseded/expired states, expiry and image
-- dimensions. Rebuild because databases created from the old schema have a
-- CHECK constraint limited to pending/approved/rejected. Run once; Worker
-- runtime also adds the new columns conditionally, but cannot alter CHECKs.
PRAGMA foreign_keys=OFF;
CREATE TABLE captain_documents_new (
  id TEXT PRIMARY KEY, captain_id TEXT NOT NULL REFERENCES users(id),
  document_type TEXT NOT NULL CHECK(document_type IN ('national_id','driving_license','vehicle_license','vehicle_photo')),
  file_name TEXT, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, sha256 TEXT NOT NULL,
  data_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','superseded','expired')),
  review_note TEXT, reviewed_by TEXT, reviewed_at TEXT, expires_at TEXT, superseded_at TEXT,
  image_width INTEGER, image_height INTEGER,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
INSERT INTO captain_documents_new
  (id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,data_url,status,review_note,reviewed_by,reviewed_at,created_at,updated_at)
SELECT id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,data_url,status,review_note,reviewed_by,reviewed_at,created_at,updated_at
FROM captain_documents;
DROP TABLE captain_documents;
ALTER TABLE captain_documents_new RENAME TO captain_documents;
CREATE INDEX IF NOT EXISTS idx_captain_documents_captain ON captain_documents(captain_id,status,created_at DESC);
PRAGMA foreign_keys=ON;
