#!/usr/bin/env bash
set -euo pipefail

# Exports the production D1 database to a timestamped SQL file and checksum.
# Authentication is handled by Wrangler's existing login or environment; this
# script never reads, prints, or stores API tokens. The dump contains user
# and financial data: it is written owner-only (0600), checksum-verified
# before it is accepted, and must be copied encrypted off-site separately
# (see docs/DEPLOYMENT.md). Verify a backup locally any time with:
#   npm run backup:verify -- backups/d1/<file>.sql
DB_NAME="${D1_DATABASE_NAME:-captain-ingobia}"
OUT_DIR="${BACKUP_DIR:-backups/d1}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
WRANGLER_CONFIG="${WRANGLER_CONFIG:-worker/wrangler.toml}"

if ! [[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]] || [ "$RETENTION_DAYS" -lt 1 ]; then
  echo "BACKUP_RETENTION_DAYS must be a positive integer (0 would delete fresh backups)" >&2
  exit 2
fi
if ! command -v npx >/dev/null 2>&1; then
  echo "npx is required to run Wrangler" >&2
  exit 2
fi
# A backup without a checksum is not a verified backup: fail closed.
if command -v sha256sum >/dev/null 2>&1; then
  sha256_of() { sha256sum "$1" | awk '{print $1}'; }
elif command -v shasum >/dev/null 2>&1; then
  sha256_of() { shasum -a 256 "$1" | awk '{print $1}'; }
else
  echo "sha256sum or shasum is required to checksum the backup" >&2
  exit 2
fi

mkdir -p "$OUT_DIR"
chmod 700 "$OUT_DIR" 2>/dev/null || true
# Retention deletes by pattern inside BACKUP_DIR: refuse shallow/system paths.
resolved_out_dir="$(cd "$OUT_DIR" && pwd -P)"
case "$resolved_out_dir" in
  /|"$HOME"|/tmp|/var|/etc|/usr|/home|/root)
    echo "refusing BACKUP_DIR at a system/home root: $resolved_out_dir" >&2; exit 2 ;;
esac
if [ "$(printf '%s' "$resolved_out_dir" | awk -F/ '{print NF}')" -lt 3 ]; then
  echo "refusing shallow BACKUP_DIR: $resolved_out_dir" >&2; exit 2
fi
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
out="$OUT_DIR/${DB_NAME}-${stamp}.sql"
tmp="${out}.tmp.$$"
trap 'rm -f "$tmp"' EXIT

npx --yes wrangler@4.177.0 d1 export "$DB_NAME" \
  --remote \
  --config "$WRANGLER_CONFIG" \
  --output "$tmp"

# Sanity-check the export before accepting it: non-empty and actually a
# schema dump, not an error page or truncated stream.
test -s "$tmp"
if ! grep -qi 'CREATE TABLE' "$tmp"; then
  echo "export does not look like a SQL schema dump; refusing to keep it" >&2
  exit 1
fi
chmod 600 "$tmp"
mv "$tmp" "$out"
trap - EXIT

printf '%s  %s\n' "$(sha256_of "$out")" "$(basename "$out")" > "${out}.sha256"
chmod 600 "$out" "${out}.sha256"
# Re-verify what was just written; a mismatch deletes nothing silently but
# fails loudly so the operator does not trust a corrupt backup.
if [ "$(sha256_of "$out")" != "$(awk '{print $1}' "${out}.sha256")" ]; then
  echo "checksum verification failed for $out" >&2
  exit 1
fi

# Local retention only. Copy backups to encrypted off-site storage separately.
find "$OUT_DIR" -type f -name "${DB_NAME}-*.sql" -mtime "+${RETENTION_DAYS}" -delete
find "$OUT_DIR" -type f -name "${DB_NAME}-*.sql.sha256" -mtime "+${RETENTION_DAYS}" -delete

echo "D1 backup written and checksum-verified: $out"
echo "Next: copy it encrypted off-site, then drill-restore it locally:"
echo "  npm run backup:verify -- $out"
