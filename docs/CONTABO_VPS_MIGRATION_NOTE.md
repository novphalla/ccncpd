# CCN-CPD — Note សម្រាប់ផ្លាស់ទៅ Contabo VPS

កាលបរិច្ឆេទ៖ 17 វិច្ឆិកា 2026

## 1. គោលបំណង

- ផ្លាស់ CCN-CPD ពី Supabase Managed និង Cloudflare Pages ទៅ **Contabo VPS** ដើម្បីគ្រប់គ្រងថ្លៃចំណាយដោយខ្លួនឯង។
- បន្តប្រើ **Cloudflare** សម្រាប់ Domain, DNS, CDN, SSL និងការការពារ Web។
- ប្រើ VPS មួយសម្រាប់ CCN-CPD និងអាចដាក់ App/Website ផ្សេងទៀតបាន។
- មិនលុបសេវាចាស់ រហូតដល់ការផ្ទេរ និងការសាកល្បងបានជោគជ័យទាំងស្រុង។

## 2. VPS ដែលណែនាំ

- Contabo Cloud VPS 6 ឬកម្រិតប្រហាក់ប្រហែល៖ **6 vCPU, RAM 12 GB, SSD 200 GB**។
- ប្រព័ន្ធប្រតិបត្តិការ៖ **Ubuntu 24.04 LTS Server**។
- មិនចាំបាច់ទិញ Control Panel ទេ; ប្រើ Docker, Docker Compose និង Nginx/Caddy។
- ចូល Server ដោយ **SSH Key**។ មិនត្រូវផ្ញើ Root Password ឬ Secret ក្នុង Chat/Git ឡើយ។

ទំហំនេះសមស្របសម្រាប់ CCN-CPD ដែលមាន Supabase, PostgreSQL, Realtime, Chat និង Storage។ បើអ្នកប្រើកើនខ្លាំង ត្រូវតាមដាន CPU, RAM និង Disk ដើម្បី Upgrade បន្ថែម។

## 3. រចនាសម្ព័ន្ធប្រព័ន្ធ

```text
អ្នកប្រើប្រាស់
    ↓
Cloudflare DNS / CDN / WAF
    ↓
Contabo VPS (Ubuntu 24.04)
    ↓
Nginx ឬ Caddy + HTTPS
    ├── CCN-CPD (SvelteKit / Node.js)
    ├── Supabase Self-hosted
    │   ├── Auth
    │   ├── PostgreSQL
    │   ├── PostgREST
    │   ├── Realtime
    │   └── Studio
    ├── Supabase Storage ឬ MinIO
    └── App/Website ផ្សេងទៀតក្នុង Docker
```

## 4. Domain និង Cloudflare

អាចបែងចែក Subdomain ដូចខាងក្រោម៖

- `ccncpd.com` — Web App
- `www.ccncpd.com` — Web App
- `api.ccncpd.com` — Supabase API/Auth/Realtime
- `studio.ccncpd.com` — Supabase Studio សម្រាប់ Admin ប៉ុណ្ណោះ
- `files.ccncpd.com` — Storage
- `app2.ccncpd.com` — App ផ្សេងទៀត

DNS record គំរូ៖

```text
A   @       VPS_IP   Proxied
A   www     VPS_IP   Proxied
A   api     VPS_IP   Proxied
A   studio  VPS_IP   Proxied/Cloudflare Access
A   files   VPS_IP   Proxied
```

ការកំណត់សុវត្ថិភាព Cloudflare៖

- SSL/TLS ប្រើ **Full (strict)** មិនប្រើ Flexible។
- ប្រើ Let's Encrypt ឬ Cloudflare Origin Certificate នៅ VPS។
- ការពារ `studio` ដោយ Cloudflare Access, VPN ឬ IP allowlist។
- កំណត់ Nginx WebSocket headers សម្រាប់ Supabase Realtime។
- កំណត់ Upload limit និង Timeout ឱ្យសមស្រប។

## 5. VPS មួយអាចដាក់ App/Website ច្រើនបាន

អាចដាក់ App និង Website ច្រើនលើ VPS មួយ ដោយ៖

- App នីមួយៗមាន Docker Compose, `.env`, Network និង Port ផ្ទាល់ខ្លួន។
- Nginx/Caddy បញ្ជូន Domain/Subdomain ទៅ Container ឬ Port ដូចជា `3001`, `3002`, `3003`។
- Database នីមួយៗគួរមាន Database/Schema/User ដាច់ដោយឡែក។
- Static website អាចដាក់បានច្រើន; Dynamic app ត្រូវគិតតាម CPU, RAM, Disk និងចំនួនអ្នកប្រើ។
- សម្រាប់ RAM 12 GB គួរប្រើ Supabase stack មួយសម្រាប់ CCN-CPD ជាមុនសិន មិនគួរបើក Supabase stack ច្រើនពេក។

## 6. ផែនការផ្ទេរ

1. ទិញ VPS និងដំឡើង Ubuntu 24.04 LTS។
2. បង្កើត User មិនមែន Root, ដាក់ SSH Key, UFW និង Fail2ban។
3. បើកតែ Port `22`, `80`, `443`; មិនបើក PostgreSQL `5432` ជាសាធារណៈ។
4. ដំឡើង Docker, Docker Compose, Nginx/Caddy និង Supabase Self-hosted។
5. ប្តូរ SvelteKit ពី Cloudflare adapter ទៅ Node adapter។
6. ប្តូរ R2 binding `platform.env.BUCKET` ទៅ Storage abstraction ដែលប្រើ Supabase Storage/MinIO/S3។
7. Export Roles, Schema និង Data ពី Supabase Managed ហើយ Restore ទៅ VPS។
8. ផ្ទេរ Object/File ពី R2 ដោយឡែក ព្រោះ Database dump មិនផ្ទុក File ទាំងនោះទេ។
9. សាកល្បង Login, Course, Quiz, Certificate, Comment, Private Chat, Push Notification និង Storage។
10. ផ្អាកការសរសេរទិន្នន័យរយៈពេលខ្លី, Sync ចុងក្រោយ ហើយប្តូរ Cloudflare DNS ទៅ VPS។
11. តាមដាន Error និង Performance; រក្សាសេវាចាស់ពីរបីថ្ងៃសម្រាប់ Rollback។
12. លុប/បោះបង់ Supabase Managed តែបន្ទាប់ពីប្រព័ន្ធថ្មីដំណើរការល្អ និង Backup បានត្រឹមត្រូវ។

## 7. ផលប៉ះពាល់ពេលផ្ទេរ

- Account និង Password hash អាចផ្ទេរបាន ប៉ុន្តែអ្នកប្រើអាចត្រូវ Login ម្តងទៀត ព្រោះ JWT key ផ្លាស់ប្តូរ។
- File/រូបភាពក្នុង R2 ត្រូវផ្ទេរដាច់ដោយឡែកពី Database។
- អាចមាន Downtime ខ្លីពេល Final Sync និង DNS Cutover។
- ការប្រើ Self-hosted កាត់បន្ថយថ្លៃ Supabase Managed ប៉ុន្តែនៅមានថ្លៃ VPS, Domain និង External Backup។
- ម្ចាស់ប្រព័ន្ធត្រូវទទួលខុសត្រូវលើ Security Update, Backup, Monitoring និងការស្តារប្រព័ន្ធ។

## 8. Backup និងការថែទាំ

- Backup PostgreSQL ដោយស្វ័យប្រវត្តិរៀងរាល់ថ្ងៃ និង Encrypt។
- Backup Storage ដាច់ដោយឡែកពី Database។
- ទុក Backup មួយច្បាប់នៅក្រៅ VPS; Snapshot របស់ VPS តែមួយមុខមិនគ្រប់គ្រាន់ទេ។
- សាកល្បង Restore ជាប្រចាំ ដើម្បីប្រាកដថា Backup អាចប្រើបាន។
- តាមដាន CPU, RAM, Disk, Uptime, Error log និង SSL expiry។
- Update Ubuntu, Docker image និង Security patch ជាប្រចាំ។

## 9. Checklist មុនចាប់ផ្តើម

- [ ] ទិញ Contabo VPS និងដំឡើង Ubuntu 24.04 LTS
- [ ] មាន VPS IP និង SSH Public Key access
- [ ] មានសិទ្ធិគ្រប់គ្រង Cloudflare DNS
- [ ] ជ្រើសរើសថា រក្សា R2 ឬផ្ទេរ Storage ទាំងអស់ទៅ VPS
- [ ] Export និងផ្ទៀងផ្ទាត់ Supabase backup
- [ ] បង្កើត External Backup destination
- [ ] កំណត់ពេល Maintenance/Cutover
- [ ] រៀបចំ Rollback plan

## 10. ឯកសារយោង

- Supabase Self-hosting with Docker: https://supabase.com/docs/guides/self-hosting/docker
- Migrate from Supabase Platform to Self-hosted: https://supabase.com/docs/guides/self-hosting/restore-from-platform
- SvelteKit Adapters: https://svelte.dev/docs/kit/adapters
- Cloudflare R2 S3 API: https://developers.cloudflare.com/r2/get-started/s3/
- Contabo Pricing: https://contabo.com/en-us/pricing/

> សេចក្តីសម្រេច៖ អាចប្រើ Contabo VPS ជំនួស Supabase Managed និងអាចដាក់ App/Website ច្រើនបាន។ Cloudflare នៅតែប្រើសម្រាប់ Domain/DNS/CDN/WAF។ ការផ្ទេរត្រូវធ្វើជាដំណាក់កាល មាន Backup និង Rollback មុនបិទសេវាចាស់។
