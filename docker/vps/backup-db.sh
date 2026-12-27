#!/usr/bin/env bash
set -euo pipefail

# Daily PostgreSQL backup script for CCN-CPD Supabase Docker
# Recommended cron (2:00 AM daily):
#   0 2 * * * /bin/bash /opt/ccn-cpd/docker/vps/backup-db.sh >> /var/log/ccn-backup.log 2>&1

BACKUP_ROOT="${BACKUP_ROOT:-/opt/ccn-backups/daily}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
DB_CONTAINER="${DB_CONTAINER:-supabase-db}"
ENV_FILE="${ENV_FILE:-/opt/ccn-cpd/docker/.env}"
TIMESTAMP="$(date +%Y-%m-%d_%H-%M-%S)"
TARGET_DIR="${BACKUP_ROOT}/${TIMESTAMP}"

if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

notify_backup_failure() {
  local line_no="$1"
  if [ -n "${TELEGRAM_BOT_TOKEN:-}" ] && [ -n "${TELEGRAM_CHAT_ID:-}" ]; then
    curl -fsS -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage" \
      -H "Content-Type: application/json" \
      -d "{\"chat_id\":\"${TELEGRAM_CHAT_ID}\",\"text\":\"🚨 <b>CCN-CPD Daily Backup FAILED</b> on $(hostname) (line ${line_no}) at $(date -Iseconds)\",\"parse_mode\":\"HTML\"}" >/dev/null || true
  fi
}
trap 'notify_backup_failure $LINENO' ERR

mkdir -p "$TARGET_DIR"

echo "[$(date -Iseconds)] Starting PostgreSQL backup -> ${TARGET_DIR}"

if ! docker ps --format '{{.Names}}' | grep -qx "$DB_CONTAINER"; then
  echo "ERROR: Container '${DB_CONTAINER}' is not running!"
  exit 1
fi

# 1. Full cluster custom-format dump (best for fast pg_restore)
docker exec "$DB_CONTAINER" pg_dump -U supabase_admin -d postgres -Fc \
  > "${TARGET_DIR}/ccn-cpd_full.dump"

# 2. Separate plain SQL dumps (compressed) matching migration format
docker exec "$DB_CONTAINER" pg_dump -U supabase_admin -d postgres --schema=public --no-owner \
  | gzip -c > "${TARGET_DIR}/public.sql.gz"

docker exec "$DB_CONTAINER" pg_dump -U supabase_admin -d postgres --schema=auth --data-only --exclude-table=auth.schema_migrations --disable-triggers \
  | gzip -c > "${TARGET_DIR}/auth_data.sql.gz"

docker exec "$DB_CONTAINER" pg_dump -U supabase_admin -d postgres --schema=storage --data-only --exclude-table=storage.migrations --disable-triggers \
  | gzip -c > "${TARGET_DIR}/storage_data.sql.gz"

# Verify dumps are non-empty
for f in ccn-cpd_full.dump public.sql.gz auth_data.sql.gz storage_data.sql.gz; do
  if [ ! -s "${TARGET_DIR}/${f}" ]; then
    echo "ERROR: Backup file ${TARGET_DIR}/${f} is empty!"
    exit 1
  fi
done

echo "[$(date -Iseconds)] Backup files created successfully:"
ls -lh "$TARGET_DIR"

# Optional: Off-site sync with rclone (recommended! Configure `rclone config` first)
# if command -v rclone >/dev/null 2>&1; then
#   echo "[$(date -Iseconds)] Syncing backup off-site via rclone..."
#   rclone copy "$TARGET_DIR" "r2:ccn-cpd-db-backups/${TIMESTAMP}"
# fi

# Clean up local backups older than RETENTION_DAYS
find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -mtime +"$RETENTION_DAYS" -exec rm -rf {} +
echo "[$(date -Iseconds)] Pruned local backups older than ${RETENTION_DAYS} days. Done."
