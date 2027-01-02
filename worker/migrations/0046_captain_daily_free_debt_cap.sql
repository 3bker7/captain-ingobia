-- Captain daily-free fee + 50 EGP debt cap (احمد, 2027-01-02 10:51).
-- Expand-only marker: first 3 completed orders per Cairo day carry no
-- captain own fee; customer fee (if any) still enters captain debt.
-- Runtime ensure in Node/Worker adds the same column; do not apply
-- blindly to production without reconciling the D1 migration ledger.
ALTER TABLE orders ADD COLUMN captain_daily_free_applied INTEGER NOT NULL DEFAULT 0;
