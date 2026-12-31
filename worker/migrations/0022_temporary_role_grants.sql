-- Temporary role grants: JSON map of granted role -> ISO expiry, e.g.
-- {"support":"2027-01-15T00:00:00.000Z"}. NULL/absent entry = permanent
-- grant (existing rows keep their current meaning). Expiry applies to
-- granted roles other than the account base role (users.role); on expiry
-- the role stops being granted, users.active_role and device sessions in
-- that role fall back to the base role without signing the account out.
ALTER TABLE users ADD COLUMN granted_role_expiries TEXT;
