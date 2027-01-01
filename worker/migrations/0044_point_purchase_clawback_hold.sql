-- Disputed/refunded negotiation-point purchases: unused points are clawed
-- back immediately, spent points stay explicitly held on the purchase and
-- settle from the next point credit. Expand-only: two defaulted columns,
-- old code reads/writes the purchase unchanged. Do not apply blindly to
-- production: reconcile the D1 migration ledger and actual schema first,
-- as documented in docs/DEPLOYMENT.md (runtime ensure also adds them).
ALTER TABLE point_purchases ADD COLUMN clawed_points INTEGER NOT NULL DEFAULT 0;
ALTER TABLE point_purchases ADD COLUMN held_points INTEGER NOT NULL DEFAULT 0;
