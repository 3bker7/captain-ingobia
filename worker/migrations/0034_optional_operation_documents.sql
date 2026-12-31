-- Optional Egyptian operation documents. They are accepted for review but
-- do not block captain verification until a documented legal determination
-- makes them mandatory for a vehicle/service class. Rebuild only to widen
-- the document_type CHECK; preserve every row and both document indexes.
-- Do not apply blindly to production: reconcile the D1 migration ledger and
-- actual schema first, as documented in docs/DEPLOYMENT.md.
PRAGMA foreign_keys=OFF;
CREATE TABLE captain_documents_new (
  id TEXT PRIMARY KEY, captain_id TEXT NOT NULL REFERENCES users(id),
  document_type TEXT NOT NULL CHECK(document_type IN ('national_id','driving_license','vehicle_license','vehicle_photo','driver_operation_card','vehicle_operation_permit')),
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
