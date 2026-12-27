#!/usr/bin/env bash
set -euo pipefail

# Initialize a secure production docker/.env on the Contabo VPS.
# Usage:
#   bash init-prod-env.sh [APP_DOMAIN] [API_DOMAIN] [full|api-only]
# Defaults:
#   ccncpd.mykh.cc ccncpd-api.mykh.cc full

APP_DOMAIN="${1:-ccncpd.mykh.cc}"
API_DOMAIN="${2:-ccncpd-api.mykh.cc}"
MODE="${3:-full}"
DOCKER_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${DOCKER_DIR}/.env"
EXAMPLE_FILE="${DOCKER_DIR}/.env.example"

if [ -f "$ENV_FILE" ]; then
  echo "ABORTING: ${ENV_FILE} already exists. Move or remove it before re-generating."
  exit 1
fi

if [ ! -f "$EXAMPLE_FILE" ]; then
  echo "ERROR: Missing ${EXAMPLE_FILE}"
  exit 1
fi

cp "$EXAMPLE_FILE" "$ENV_FILE"

if [ -f "${DOCKER_DIR}/utils/generate-keys.sh" ]; then
  (cd "$DOCKER_DIR" && sh utils/generate-keys.sh --update-env && rm -f .env.old)
fi

if [ "$MODE" = "api-only" ]; then
  COMPOSE_VALUE="docker-compose.yml:docker-compose.lite.yml:vps/docker-compose.vps.yml"
else
  COMPOSE_VALUE="docker-compose.yml:docker-compose.lite.yml:docker-compose.app.yml:vps/docker-compose.vps.yml:vps/docker-compose.vps-app.yml"
fi

set_kv() {
  local key="$1"
  local val="$2"
  if grep -qE "^#?\s*${key}=" "$ENV_FILE"; then
    sed -i -E "s|^#?\s*${key}=.*|${key}=${val}|" "$ENV_FILE"
  else
    printf '\n%s=%s\n' "$key" "$val" >> "$ENV_FILE"
  fi
}

generate_vapid_pair() {
  local node_script='const {generateKeyPairSync}=require("crypto");const {publicKey,privateKey}=generateKeyPairSync("ec",{namedCurve:"prime256v1"});const pub=publicKey.export({format:"jwk"});const priv=privateKey.export({format:"jwk"});console.log(Buffer.concat([Buffer.from([4]),Buffer.from(pub.x,"base64url"),Buffer.from(pub.y,"base64url")]).toString("base64url")+" "+priv.d);'
  if command -v node >/dev/null 2>&1; then
    node -e "$node_script" 2>/dev/null || true
  elif command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    docker run --rm node:22-alpine node -e "$node_script" 2>/dev/null || true
  fi
}

VAPID_PAIR="$(generate_vapid_pair)"
VAPID_PUB="${VAPID_PAIR%% *}"
VAPID_PRIV="${VAPID_PAIR#* }"
if [ -z "$VAPID_PUB" ] || [ "$VAPID_PUB" = "$VAPID_PRIV" ]; then
  VAPID_PUB=""
  VAPID_PRIV=""
fi

HEALTH_SECRET="$(openssl rand -hex 16 2>/dev/null || true)"

set_kv "COMPOSE_FILE" "$COMPOSE_VALUE"
set_kv "APP_DOMAIN" "$APP_DOMAIN"
set_kv "API_DOMAIN" "$API_DOMAIN"
set_kv "APP_ORIGIN" "https://${APP_DOMAIN}"
set_kv "SUPABASE_PUBLIC_URL" "https://${API_DOMAIN}"
set_kv "API_EXTERNAL_URL" "https://${API_DOMAIN}/auth/v1"
set_kv "SITE_URL" "https://${APP_DOMAIN}"
set_kv "ADDITIONAL_REDIRECT_URLS" "https://${APP_DOMAIN}/**,https://ccn-cpd.pages.dev/**"
set_kv "ENABLE_EMAIL_AUTOCONFIRM" "true"
set_kv "POOLER_TENANT_ID" "ccn-cpd"
set_kv "SVELTEKIT_ADAPTER" "node"
set_kv "PUBLIC_R2_PUBLIC_URL" "https://pub-e777109627c14b1cae763475813e7d65.r2.dev"
set_kv "TELEGRAM_BOT_TOKEN" ""
set_kv "TELEGRAM_CHAT_ID" ""
set_kv "HEALTH_ALERT_SECRET" "$HEALTH_SECRET"
set_kv "PUBLIC_VAPID_PUBLIC_KEY" "$VAPID_PUB"
set_kv "VAPID_PRIVATE_KEY" "$VAPID_PRIV"
set_kv "VAPID_SUBJECT" "mailto:novphalla1208@gmail.com"
set_kv "GEMINI_API_KEY" ""

if grep -q "this_password_is_insecure_and_should_be_updated" "$ENV_FILE"; then
  DASH_PASS="$(openssl rand -hex 12)"
  set_kv "DASHBOARD_PASSWORD" "$DASH_PASS"
fi

chmod 600 "$ENV_FILE"

echo ""
echo "✅ Created production ${ENV_FILE} (${MODE} mode)."
if [ -n "$VAPID_PUB" ]; then
  echo "✅ Generated Web Push VAPID keys automatically."
else
  echo "ℹ️  VAPID keys skipped (fill PUBLIC_VAPID_PUBLIC_KEY & VAPID_PRIVATE_KEY if needed)."
fi
echo "Optional integrations you can fill in ${ENV_FILE}:"
echo "  - TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID (for backup & health alerts)"
echo "  - GEMINI_API_KEY (for AI discussion draft helper)"
