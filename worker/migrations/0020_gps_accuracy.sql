-- GPS privacy: device-reported pickup/dropoff accuracy in metres.
-- Nullable: manual/search/saved pins have no device accuracy. Runtime
-- ensure in worker/src/index.js mirrors this for unmigrated D1 databases.
ALTER TABLE orders ADD COLUMN pickup_accuracy REAL
  CHECK(pickup_accuracy IS NULL OR (pickup_accuracy>0 AND pickup_accuracy<=100000));
ALTER TABLE orders ADD COLUMN dropoff_accuracy REAL
  CHECK(dropoff_accuracy IS NULL OR (dropoff_accuracy>0 AND dropoff_accuracy<=100000));
