#!/usr/bin/env bash
set -euo pipefail

# Full restore wrapper delegating to ops/backup_restore.py.
# Stops writers before restoring and restarts them only if restore succeeds.
# Covers PostgreSQL, uploaded files, and Qdrant snapshots.
# Usage: PROJECT_NAME=ekip ./scripts/restore.sh backups/ekip-YYYYMMDDTHHMMSSZ

PROJECT_NAME="${PROJECT_NAME:-ekip}"
BACKUP_TARGET="${1:-}"
if [[ -z "$BACKUP_TARGET" || ! -d "$BACKUP_TARGET" ]]; then
  echo "ERROR: Provide an existing backup directory created by scripts/backup.sh." >&2
  exit 1
fi

COMPOSE=(docker compose --project-name "$PROJECT_NAME" --profile ai)
WRITERS=(backend ai-service ai-service-visual)

echo "Stopping writer services before restore..."
"${COMPOSE[@]}" stop "${WRITERS[@]}"
python3 ops/backup_restore.py --project "$PROJECT_NAME" restore "$BACKUP_TARGET"
echo "Restore succeeded; restarting writer services..."
"${COMPOSE[@]}" start "${WRITERS[@]}"
echo "Full restore completed from ${BACKUP_TARGET}"
