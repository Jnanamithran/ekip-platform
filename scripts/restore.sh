#!/usr/bin/env bash
set -euo pipefail

# Full restore wrapper delegating to ops/backup_restore.py.
# Restores PostgreSQL, uploaded files, and Qdrant snapshots.
# Usage: PROJECT_NAME=ekip ./scripts/restore.sh backups/ekip-YYYYMMDDTHHMMSSZ

PROJECT_NAME="${PROJECT_NAME:-ekip}"
BACKUP_TARGET="${1:-}"
if [[ -z "$BACKUP_TARGET" || ! -d "$BACKUP_TARGET" ]]; then
  echo "ERROR: Provide an existing backup directory created by scripts/backup.sh." >&2
  exit 1
fi

python3 ops/backup_restore.py --project "$PROJECT_NAME" restore "$BACKUP_TARGET"
echo "Full restore completed from ${BACKUP_TARGET}"
