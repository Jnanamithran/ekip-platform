#!/usr/bin/env bash
set -euo pipefail

# Scheduled full backup wrapper delegating to ops/backup_restore.py.
# Stops writers before snapshotting and restarts them even if backup fails.
# Covers PostgreSQL, uploaded files, and Qdrant snapshots.
#
# Usage:
#   PROJECT_NAME=ekip BACKUP_DIR=./backups ./scripts/backup.sh
#
# Example cron schedule (daily at 02:00 UTC):
#   0 2 * * * cd /path/to/ekip-platform && PROJECT_NAME=ekip BACKUP_DIR=/backups ./scripts/backup.sh >> /var/log/ekip-backup.log 2>&1

PROJECT_NAME="${PROJECT_NAME:-ekip}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TARGET="${BACKUP_DIR}/ekip-${TIMESTAMP}"
COMPOSE=(docker compose --project-name "$PROJECT_NAME" --profile ai)
WRITERS=(backend ai-service ai-service-visual)

restart_writers() {
  echo "Restarting writer services..."
  "${COMPOSE[@]}" start "${WRITERS[@]}" || true
}
trap restart_writers EXIT

mkdir -p "$BACKUP_DIR"
echo "Stopping writer services for consistent backup..."
"${COMPOSE[@]}" stop "${WRITERS[@]}"
python3 ops/backup_restore.py --project "$PROJECT_NAME" backup "$TARGET"
echo "Full backup written to ${TARGET}"
