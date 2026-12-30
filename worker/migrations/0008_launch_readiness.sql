-- Launch readiness: consent versions, complaint SLA, captain documents, account deletion marker.
ALTER TABLE users ADD COLUMN deleted_at TEXT;
ALTER TABLE complaints ADD COLUMN sla_due_at TEXT;
ALTER TABLE complaints ADD COLUMN first_response_at TEXT;
CREATE TABLE IF NOT EXISTS consent_records (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), document TEXT NOT NULL,
  version TEXT NOT NULL, source TEXT NOT NULL, accepted_at TEXT NOT NULL,
  UNIQUE(user_id,document,version)
);
CREATE TABLE IF NOT EXISTS captain_documents (
  id TEXT PRIMARY KEY, captain_id TEXT NOT NULL REFERENCES users(id),
  document_type TEXT NOT NULL CHECK(document_type IN ('national_id','driving_license','vehicle_license','vehicle_photo')),
  file_name TEXT, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, sha256 TEXT NOT NULL,
  data_url TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  review_note TEXT, reviewed_by TEXT, reviewed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_consent_user ON consent_records(user_id,document,accepted_at DESC);
CREATE INDEX IF NOT EXISTS idx_captain_documents_captain ON captain_documents(captain_id,status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_complaints_sla ON complaints(status,sla_due_at);
UPDATE complaints SET sla_due_at=datetime(created_at,'+72 hours') WHERE sla_due_at IS NULL;
