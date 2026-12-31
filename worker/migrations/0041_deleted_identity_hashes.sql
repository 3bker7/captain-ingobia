-- C-20: anti-abuse hashes for re-registration after account deletion.
-- When an account under an order/trust suspension or trust restriction is
-- deleted, only salted hashes of its canonical phone, normalized email and
-- Google subject are retained (never plaintext), so deletion cannot be
-- used to launder the restriction into a fresh account. Registration and
-- phone changes matching a live hash are refused pending support review
-- until restricted_until passes (NULL = until staff review clears it).
CREATE TABLE IF NOT EXISTS deleted_identity_hashes (
  identity_hash TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  restricted_until TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
