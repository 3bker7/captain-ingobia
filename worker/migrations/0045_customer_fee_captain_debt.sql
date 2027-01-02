-- Customer platform fee + captain debt (احمد fee law 2027-01-02).
-- Expand-only: legacy completed orders keep customer_fee NULL and
-- debt_applied_at NULL, so nothing is charged retroactively and old
-- orders never enter the captain debt. Runtime ensure in Node/Worker
-- adds the same columns; do not apply blindly to production without
-- reconciling the D1 migration ledger (docs/DEPLOYMENT.md).
ALTER TABLE orders ADD COLUMN customer_fee REAL;
ALTER TABLE orders ADD COLUMN customer_fee_base REAL;
ALTER TABLE orders ADD COLUMN customer_fee_free_applied INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN debt_applied_at TEXT;
ALTER TABLE users ADD COLUMN captain_debt_balance REAL NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN captain_debt_updated_at TEXT;
