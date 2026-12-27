# CCN-CPD — មគ្គុទ្ទេសក៍ដំឡើងលើ Contabo VPS (`ccncpd.mykh.cc`)

កញ្ចប់ឯកសារ `ccn-cpd-vps-bundle.tar.gz` ត្រូវបានរៀបចំសម្រាប់ដំណើរការ **CCN-CPD App + Supabase Self-hosted (Lite Mode) + Caddy Auto-HTTPS + Daily `pg_dump` + Telegram Health Monitor** លើ Ubuntu 24.04 LTS VPS។

---

## ជំហានដាក់ឡើង VPS (ងាយស្រួលបំផុត)

### 1. កំណត់ DNS នៅ Cloudflare (`mykh.cc`)
បង្កើត `A` record ចំនួន ២ ចង្អុលទៅ `<VPS_IP>` របស់អ្នក *(បើបើក Proxy ពពកទឹកក្រូច ត្រូវដាក់ **SSL/TLS → Full (strict)**)*៖
```text
A   ccncpd       <VPS_IP>
A   ccncpd-api   <VPS_IP>
```

### 2. Upload ពី Windows PowerShell ទៅ VPS
```powershell
scp D:\CODE\ccn-cpd\ccn-cpd-vps-bundle.tar.gz root@<VPS_IP>:/tmp/
```

### 3. SSH ចូល VPS ហើយរត់ Command ដំឡើងតែ ១ ជួរ!
```bash
sudo mkdir -p /opt/ccn-cpd && sudo tar -xzf /tmp/ccn-cpd-vps-bundle.tar.gz -C /opt/ccn-cpd && rm -f /tmp/ccn-cpd-vps-bundle.tar.gz
sudo bash /opt/ccn-cpd/docker/vps/deploy-vps.sh ccncpd.mykh.cc ccncpd-api.mykh.cc full
```
Script `deploy-vps.sh` នឹងធ្វើអ្វីៗគ្រប់យ៉ាងដោយស្វ័យប្រវត្តិ៖
1. ដំឡើង Docker, UFW Firewall (`22`, `80`, `443`) និង Fail2ban (`setup-vps.sh`)
2. បង្កើត Production `docker/.env` + Secrets + JWT + Web Push VAPID Keys (`init-prod-env.sh`)
3. Build និង Start `ccn-cpd` + `supabase` + `caddy` Auto-HTTPS
4. Restore ទិន្នន័យ 6,918 users + ឯកសារ `eplynudfieaotifhorjl.storage` + Migrations ថ្មីទាំង ៣ (`restore-vps.sh`)
5. ដំឡើង Cronjob Daily Backup (2:00 AM) និង Health Monitor (រៀងរាល់ 5 នាទី)

### 4. *(ស្រេចចិត្ត)* បើក Telegram Alerts & AI Draft
កែ `/opt/ccn-cpd/docker/.env` បន្ថែម `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `GEMINI_API_KEY` រួច Restart តែ Container App៖
```bash
cd /opt/ccn-cpd/docker && docker compose up -d ccn-cpd
```

### 5. ផ្ទៀងផ្ទាត់
- Web App: `https://ccncpd.mykh.cc`
- Health Check: `https://ccncpd.mykh.cc/api/health`
