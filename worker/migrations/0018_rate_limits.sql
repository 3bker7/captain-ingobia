-- Durable fixed-window rate-limit counters (replaces isolate/process memory).
-- Keys are SHA-256 hashes of bucket+dimension; no raw IP/subject is stored.
CREATE TABLE IF NOT EXISTS rate_limit_counters (
  bucket TEXT NOT NULL, key_hash TEXT NOT NULL,
  window_start INTEGER NOT NULL, count INTEGER NOT NULL DEFAULT 0 CHECK(count >= 0),
  reset_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY(bucket, key_hash, window_start)
);
CREATE INDEX IF NOT EXISTS idx_rate_limit_counters_reset ON rate_limit_counters(reset_at);
