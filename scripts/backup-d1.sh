#!/usr/bin/env bash
set -euo pipefail

# Exports the production D1 database to a timestamped SQL file and checksum.
# Authentication is handled by Wrangler's existing login or environment; this
# script never reads, prints, or stores API tokens.
DB_NAME="${D1_DATABASE_NAME:-captain-ingobia}"
OUT_DIR="${BACKUP_DIR:-backups/d1}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
WRANGLER_CONFIG="${WRANGLER_CONFIG:-worker/wrangler.toml}"

if ! [[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]]; then
  echo "BACKUP_RETENTION_DAYS must be a non-negative integer" >&2
  exit 2
fi
if ! command -v npx >/dev/null 2>&1; then
  echo "npx is required to run Wrangler" >&2
  exit 2
fi

mkdir -p "$OUT_DIR"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
out="$OUT_DIR/${DB_NAME}-${stamp}.sql"
tmp="${out}.tmp"
trap 'rm -f "$tmp"' EXIT

npx --yes wrangler d1 export "$DB_NAME" \
  --remote \
  --config "$WRANGLER_CONFIG" \
  --output "$tmp"

test -s "$tmp"
mv "$tmp" "$out"
trap - EXIT

if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$out" > "${out}.sha256"
elif command -v shasum >/dev/null 2>&1; then
  shasum -a 256 "$out" > "${out}.sha256"
fi

# Local retention only. Copy backups to encrypted off-site storage separately.
find "$OUT_DIR" -type f -name "${DB_NAME}-*.sql" -mtime "+${RETENTION_DAYS}" -delete
find "$OUT_DIR" -type f -name "${DB_NAME}-*.sql.sha256" -mtime "+${RETENTION_DAYS}" -delete

echo "D1 backup written: $out"
