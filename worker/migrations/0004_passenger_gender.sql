-- Actual passenger (not account holder) + saved passengers + recipient facilitation.
ALTER TABLE orders ADD COLUMN passenger_gender TEXT CHECK(passenger_gender IS NULL OR passenger_gender IN ('male','female'));
ALTER TABLE orders ADD COLUMN passenger_relationship TEXT CHECK(passenger_relationship IS NULL OR passenger_relationship IN ('self','son','daughter','husband','wife','relative','other'));
ALTER TABLE orders ADD COLUMN passenger_name TEXT;
ALTER TABLE orders ADD COLUMN passenger_phone TEXT;
ALTER TABLE orders ADD COLUMN recipient_name TEXT;
ALTER TABLE orders ADD COLUMN recipient_phone TEXT;
CREATE TABLE IF NOT EXISTS saved_passengers (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  relationship TEXT NOT NULL CHECK(relationship IN ('self','son','daughter','husband','wife','relative','other')),
  gender TEXT NOT NULL CHECK(gender IN ('male','female')),
  phone TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_saved_passengers_owner ON saved_passengers(owner_id, created_at DESC);
