#!/usr/bin/env bash
set -euo pipefail

# One-command full deployment script for CCN-CPD on Ubuntu 24.04 VPS
# Usage:
#   sudo bash /opt/ccn-cpd/docker/vps/deploy-vps.sh [APP_DOMAIN] [API_DOMAIN] [full|api-only]
# Example:
#   sudo bash /opt/ccn-cpd/docker/vps/deploy-vps.sh ccncpd.mykh.cc ccncpd-api.mykh.cc full

APP_DOMAIN="${1:-ccncpd.mykh.cc}"
API_DOMAIN="${2:-ccncpd-api.mykh.cc}"
MODE="${3:-full}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DOCKER_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ROOT_DIR="$(cd "${DOCKER_DIR}/.." && pwd)"

echo "=== 1. Server prerequisites (Docker, UFW, Fail2ban) ==="
bash "${SCRIPT_DIR}/setup-vps.sh"

echo "=== 2. Preparing production docker/.env ==="
if [ ! -f "${DOCKER_DIR}/.env" ]; then
  bash "${SCRIPT_DIR}/init-prod-env.sh" "$APP_DOMAIN" "$API_DOMAIN" "$MODE"
else
  echo "Existing ${DOCKER_DIR}/.env found; keeping current secrets."
fi

echo "=== 3. Building & starting containers ==="
cd "$DOCKER_DIR"
docker compose up -d --build

echo "=== 4. Waiting for Supabase services to become healthy ==="
for i in $(seq 1 60); do
  all_ok="true"
  for c in supabase-db supabase-auth supabase-storage supabase-rest supabase-envoy; do
    st="$(docker inspect -f '{{.State.Health.Status}}' "$c" 2>/dev/null || echo 'starting')"
    if [ "$st" != "healthy" ]; then
      all_ok="false"
      break
    fi
  done
  if [ "$all_ok" = "true" ]; then
    break
  fi
  echo "  Waiting for healthy containers... ($i/60)"
  sleep 3
done

echo "=== 5. Restoring database & storage (if fresh) ==="
has_users="$(docker exec supabase-db psql -U supabase_admin -d postgres -tAc "SELECT to_regclass('public.users') IS NOT NULL;" 2>/dev/null | tr -d '[:space:]' || echo 'f')"
if [ "$has_users" = "t" ]; then
  existing="$(docker exec supabase-db psql -U supabase_admin -d postgres -tAc "SELECT COUNT(*) FROM public.users;" 2>/dev/null | tr -d '[:space:]' || echo '0')"
  echo "Database already initialized (${existing} users); skipping restore."
else
  bash "${SCRIPT_DIR}/restore-vps.sh" "${ROOT_DIR}/backups/extracted"
fi

echo "=== 6. Ensuring daily backup & 5-minute health monitor cronjobs ==="
CURRENT_CRON="$(crontab -l 2>/dev/null || true)"
UPDATED_CRON="$CURRENT_CRON"
if ! echo "$UPDATED_CRON" | grep -q "backup-db.sh"; then
  UPDATED_CRON="${UPDATED_CRON}"$'\n'"0 2 * * * /bin/bash ${SCRIPT_DIR}/backup-db.sh >> /var/log/ccn-backup.log 2>&1"
fi
if ! echo "$UPDATED_CRON" | grep -q "health-monitor.sh"; then
  UPDATED_CRON="${UPDATED_CRON}"$'\n'"*/5 * * * * /bin/bash ${SCRIPT_DIR}/health-monitor.sh >> /var/log/ccn-health.log 2>&1"
fi
printf '%s\n' "$UPDATED_CRON" | sed '/^$/d' | crontab -

echo "=== 7. Deployment summary ==="
docker compose ps
if [ "$MODE" = "full" ]; then
  echo ""
  echo "Local app health check:"
  curl -fsS http://127.0.0.1:3000/api/health || echo "App still warming up..."
  echo ""
  echo "🎉 Ready! Open https://${APP_DOMAIN} in your browser."
else
  echo "🎉 Supabase API Ready at https://${API_DOMAIN}"
fi
