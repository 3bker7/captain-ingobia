-- C-04: individual capability deny. Existing rows are grants; a deny row
-- (effect='deny') removes even a role-default capability for that subject.
ALTER TABLE capability_grants ADD COLUMN effect TEXT NOT NULL DEFAULT 'grant'
  CHECK(effect IN ('grant','deny'));

-- C-06: at most one open ban appeal per account. If production already has
-- duplicate open appeals for an account, resolve/close the extras before
-- applying; this statement will fail rather than silently deleting them.
CREATE UNIQUE INDEX IF NOT EXISTS idx_support_one_open_appeal
  ON support_threads(user_id)
  WHERE category='appeal'
    AND status IN ('open','pending','assigned','waiting_customer','waiting_staff');
