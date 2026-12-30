-- Captain Ingobia passenger rides for existing D1 databases.
-- Rebuilds orders so the type CHECK allows 'ride' and adds ride columns.
-- Run once against production D1 before accepting ride orders. The Worker
-- also adds the three columns automatically, but it cannot alter the old
-- CHECK constraint, so this rebuild is required on pre-ride databases.
PRAGMA foreign_keys = OFF;
CREATE TABLE orders_new (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES users(id),
  captain_id TEXT REFERENCES users(id),
  type TEXT NOT NULL CHECK(type IN ('purchase','pickup_delivery','ride')),
  place_name TEXT NOT NULL,
  pickup_address TEXT NOT NULL,
  dropoff_address TEXT NOT NULL,
  pickup_lat REAL, pickup_lng REAL, dropoff_lat REAL, dropoff_lng REAL,
  details TEXT NOT NULL, quantity TEXT, notes TEXT,
  purchase_estimate REAL NOT NULL, proposed_fare REAL NOT NULL, final_fare REAL,
  passenger_count INTEGER, vehicle_preference TEXT, stops TEXT,
  actual_purchase_amount REAL, invoice_data TEXT, substitute_text TEXT,
  price_approval_status TEXT NOT NULL DEFAULT 'not_needed',
  status TEXT NOT NULL DEFAULT 'published', promised_minutes INTEGER,
  platform_fee REAL, standard_platform_fee REAL,
  fee_exempt_applied INTEGER NOT NULL DEFAULT 0,
  cancelled_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT
);
INSERT INTO orders_new(
  id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,
  pickup_lat,pickup_lng,dropoff_lat,dropoff_lng,details,quantity,notes,
  purchase_estimate,proposed_fare,final_fare,actual_purchase_amount,invoice_data,
  substitute_text,price_approval_status,status,promised_minutes,platform_fee,
  standard_platform_fee,fee_exempt_applied,cancelled_by,created_at,updated_at,completed_at
)
SELECT
  id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,
  pickup_lat,pickup_lng,dropoff_lat,dropoff_lng,details,quantity,notes,
  purchase_estimate,proposed_fare,final_fare,actual_purchase_amount,invoice_data,
  substitute_text,price_approval_status,status,promised_minutes,platform_fee,
  standard_platform_fee,fee_exempt_applied,cancelled_by,created_at,updated_at,completed_at
FROM orders;
DROP TABLE orders;
ALTER TABLE orders_new RENAME TO orders;
CREATE INDEX IF NOT EXISTS idx_orders_customer_created ON orders(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_captain_created ON orders(captain_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at DESC);
PRAGMA foreign_keys = ON;
