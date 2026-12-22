#!/usr/bin/env bash
set -euo pipefail

# Restore a PostgreSQL custom-format backup created by scripts/backup.sh.
# Usage: DATABASE_URL=postgresql://... ./scripts/restore.sh backups/ekip-YYYYMMDDTHHMMSSZ.dump

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "ERROR: DATABASE_URL is required." >&2
  exit 1
fi

DUMP_FILE="${1:-}"
if [[ -z "$DUMP_FILE" || ! -f "$DUMP_FILE" ]]; then
  echo "ERROR: Provide an existing backup dump file path." >&2
  exit 1
fi

pg_restore --clean --if-exists --no-owner --no-acl --dbname="$DATABASE_URL" "$DUMP_FILE"
echo "Restored backup from ${DUMP_FILE}"
