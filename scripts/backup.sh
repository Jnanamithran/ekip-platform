#!/usr/bin/env bash
set -euo pipefail

# Scheduled full backup wrapper delegating to ops/backup_restore.py.
# Covers PostgreSQL, uploaded files, and Qdrant snapshots.
# Usage: PROJECT_NAME=ekip BACKUP_DIR=./backups ./scripts/backup.sh

PROJECT_NAME="${PROJECT_NAME:-ekip}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TARGET="${BACKUP_DIR}/ekip-${TIMESTAMP}"

mkdir -p "$BACKUP_DIR"
python3 ops/backup_restore.py --project "$PROJECT_NAME" backup "$TARGET"
echo "Full backup written to ${TARGET}"
