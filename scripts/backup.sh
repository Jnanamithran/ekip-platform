#!/usr/bin/env bash
set -euo pipefail

# Scheduled PostgreSQL backup script for EKIP.
# Requires DATABASE_URL and optionally BACKUP_DIR (defaults to ./backups).

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "ERROR: DATABASE_URL is required." >&2
  exit 1
fi

BACKUP_DIR="${BACKUP_DIR:-./backups}"
mkdir -p "$BACKUP_DIR"

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/ekip-${TIMESTAMP}.dump"

pg_dump --format=custom --no-owner --no-acl --file="$OUT_FILE" "$DATABASE_URL"
echo "Backup written to ${OUT_FILE}"
