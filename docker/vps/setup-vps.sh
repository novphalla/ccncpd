#!/usr/bin/env bash
set -euo pipefail

# Ubuntu 24.04 LTS initial setup script for CCN-CPD Supabase Docker + Caddy
# Run as root or with sudo: sudo bash setup-vps.sh

if [ "$(id -u)" -ne 0 ]; then
  echo "Please run as root (sudo bash setup-vps.sh)"
  exit 1
fi

echo "=== 1. Updating packages & installing prerequisites ==="
apt-get update -y
apt-get install -y ca-certificates curl gnupg ufw fail2ban git

echo "=== 2. Installing Docker Engine & Compose Plugin ==="
if ! command -v docker >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
systemctl enable --now docker

echo "=== 3. Configuring Firewall (UFW: allow 22, 80, 443 only) ==="
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable

echo "=== 4. Enabling Fail2ban for SSH protection ==="
systemctl enable --now fail2ban

echo "=== 5. Creating directories ==="
mkdir -p /opt/ccn-cpd /opt/ccn-backups

echo "=== Done! Next steps ==="
echo "1. Copy project / docker folder to /opt/ccn-cpd"
echo "2. Create /opt/ccn-cpd/docker/.env with strong production secrets & API_DOMAIN"
echo "3. Start stack (lite): cd /opt/ccn-cpd/docker && docker compose -f docker-compose.yml -f docker-compose.lite.yml -f vps/docker-compose.vps.yml up -d"
echo "4. Restore database: bash /opt/ccn-cpd/docker/vps/restore-vps.sh /opt/ccn-backups/extracted"
echo "5. Add daily cron backup: 0 2 * * * /bin/bash /opt/ccn-cpd/docker/vps/backup-db.sh >> /var/log/ccn-backup.log 2>&1"
