-- Saved customer addresses and explicit pickup/dropoff pin confirmation.
-- Additive only; existing orders keep pin confirmation = 0 until a new order confirms its pins.
CREATE TABLE IF NOT EXISTS saved_addresses (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id),
  label TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'other' CHECK(kind IN ('home','work','other')),
  address TEXT NOT NULL,
  lat REAL CHECK(lat IS NULL OR (lat BETWEEN -90 AND 90)),
  lng REAL CHECK(lng IS NULL OR (lng BETWEEN -180 AND 180)),
  pin_confirmed INTEGER NOT NULL DEFAULT 0 CHECK(pin_confirmed IN (0,1)),
  notes TEXT,
  is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK((lat IS NULL AND lng IS NULL) OR (lat IS NOT NULL AND lng IS NOT NULL)),
  CHECK(pin_confirmed = 0 OR (lat IS NOT NULL AND lng IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_saved_addresses_owner ON saved_addresses(owner_id, is_default DESC, updated_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_saved_addresses_one_default ON saved_addresses(owner_id) WHERE is_default = 1;

ALTER TABLE orders ADD COLUMN pickup_pin_confirmed INTEGER NOT NULL DEFAULT 0 CHECK(pickup_pin_confirmed IN (0,1));
ALTER TABLE orders ADD COLUMN dropoff_pin_confirmed INTEGER NOT NULL DEFAULT 0 CHECK(dropoff_pin_confirmed IN (0,1));
