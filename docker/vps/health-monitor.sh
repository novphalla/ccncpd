#!/usr/bin/env bash
set -euo pipefail

# CCN-CPD Server & Database Health Monitor with Telegram Alert
# Recommended cron (every 5 minutes):
#   */5 * * * * /bin/bash /opt/ccn-cpd/docker/vps/health-monitor.sh >> /var/log/ccn-health.log 2>&1

ENV_FILE="${ENV_FILE:-/opt/ccn-cpd/docker/.env}"
APP_HEALTH_URL="${APP_HEALTH_URL:-http://127.0.0.1:3000/api/health}"
DISK_WARN_PERCENT="${DISK_WARN_PERCENT:-85}"
BACKUP_MAX_AGE_HOURS="${BACKUP_MAX_AGE_HOURS:-30}"
BACKUP_ROOT="${BACKUP_ROOT:-/opt/ccn-backups/daily}"
STATE_FILE="${STATE_FILE:-/tmp/ccn-health-state.txt}"

if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

TELEGRAM_BOT_TOKEN="${TELEGRAM_BOT_TOKEN:-}"
TELEGRAM_CHAT_ID="${TELEGRAM_CHAT_ID:-}"
HOST_NAME="$(hostname)"

send_telegram() {
  local text="$1"
  if [ -z "$TELEGRAM_BOT_TOKEN" ] || [ -z "$TELEGRAM_CHAT_ID" ]; then
    echo "[$(date -Iseconds)] Telegram not configured; alert skipped: ${text}"
    return 0
  fi
  curl -fsS -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage" \
    -H "Content-Type: application/json" \
    -d "{\"chat_id\":\"${TELEGRAM_CHAT_ID}\",\"text\":\"${text}\",\"parse_mode\":\"HTML\"}" >/dev/null || true
}

ISSUES=()

# 1. Check critical Docker containers
for container in supabase-db supabase-envoy ccn-cpd-app; do
  if ! docker ps --format '{{.Names}}' | grep -qx "$container"; then
    ISSUES+=("Container <b>${container}</b> is DOWN")
  fi
done

# 2. Check SvelteKit app + DB health endpoint
if ! curl -fsS --max-time 8 "$APP_HEALTH_URL" | grep -q '"ok":true'; then
  ISSUES+=("App health endpoint failed (<code>${APP_HEALTH_URL}</code>)")
fi

# 3. Check root disk usage
DISK_USED=$(df -P / | awk 'NR==2 {gsub("%",""); print $5}')
if [ -n "$DISK_USED" ] && [ "$DISK_USED" -ge "$DISK_WARN_PERCENT" ]; then
  ISSUES+=("Disk usage is critical: <b>${DISK_USED}%</b>")
fi

# 4. Check latest backup freshness (only if backup directory exists)
if [ -d "$BACKUP_ROOT" ]; then
  LATEST_DUMP=$(find "$BACKUP_ROOT" -name "ccn-cpd_full.dump" -type f -printf '%T@ %p\n' 2>/dev/null | sort -nr | head -n1 | cut -d' ' -f1 || true)
  if [ -n "$LATEST_DUMP" ]; then
    AGE_HOURS=$(( ( $(date +%s) - ${LATEST_DUMP%.*} ) / 3600 ))
    if [ "$AGE_HOURS" -gt "$BACKUP_MAX_AGE_HOURS" ]; then
      ISSUES+=("Last DB backup is <b>${AGE_HOURS}h</b> old")
    fi
  fi
fi

PREV_STATE="OK"
if [ -f "$STATE_FILE" ]; then
  PREV_STATE="$(cat "$STATE_FILE" 2>/dev/null || echo "OK")"
fi

if [ "${#ISSUES[@]}" -gt 0 ]; then
  BODY=$(printf '• %s\n' "${ISSUES[@]}")
  SUMMARY="${BODY//$'\n'/ | }"
  echo "[$(date -Iseconds)] UNHEALTHY: ${SUMMARY}"
  if [ "$PREV_STATE" != "ALERT:${SUMMARY}" ]; then
    JSON_BODY="${BODY//$'\n'/\\n}"
    MSG="🚨 <b>CCN-CPD Server Alert (${HOST_NAME})</b>\n${JSON_BODY}Time: $(date -Iseconds)"
    send_telegram "$MSG"
    echo "ALERT:${SUMMARY}" > "$STATE_FILE"
  fi
  exit 1
else
  if [ "$PREV_STATE" != "OK" ]; then
    echo "[$(date -Iseconds)] RECOVERED: All services healthy."
    send_telegram "✅ <b>CCN-CPD Recovered (${HOST_NAME})</b>\nAll containers, database, and disk are healthy."
  fi
  echo "OK" > "$STATE_FILE"
fi
