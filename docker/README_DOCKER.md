# CCN-CPD Docker Setup (Local & VPS)

ឯកសារនេះប្រើសម្រាប់ដំណើរការ **CCN-CPD App (Node.js)** និង **Supabase Self-hosted (PostgreSQL 17.6)** ដោយ Docker Compose។

## ពាក្យបញ្ជាសំខាន់ៗ (រត់ក្នុង folder `docker/`)

### 1. បើកប្រព័ន្ធទាំងអស់
```powershell
cd D:\CODE\ccn-cpd\docker
docker compose up -d --build
```
- **Web App (`ccn-cpd`)**: `http://localhost:3000`
- **Supabase API Gateway**: `http://localhost:8010`
- **Lite Mode (Default)**: `studio`, `meta`, `supavisor`, `functions`, `imgproxy` ត្រូវបានបិទដោយស្វ័យប្រវត្តិ (តាម `docker-compose.lite.yml`) ដើម្បីសន្សំ RAM & CPU។ បើចង់បើក Supabase Studio ម្តងម្កាល៖
  ```powershell
  docker compose --profile full up -d studio meta
  ```
  *(Username/Password មើលក្នុង `docker/.env` ត្រង់ `DASHBOARD_USERNAME` និង `DASHBOARD_PASSWORD`)*

### 2. មើលស្ថានភាព & Logs
```powershell
docker compose ps
docker compose logs -f ccn-cpd
```

### 3. បិទប្រព័ន្ធ (ទិន្នន័យរក្សាទុកក្នុង `docker/volumes/` មិនបាត់ទេ)
```powershell
docker compose down
```

## ចំណាំពេលផ្លាស់ទៅ Contabo VPS
1. Copy code និង `docker/` ទៅ VPS (ឬ pull ពី Git រួចបង្កើត `docker/.env` លើ VPS)។
2. ក្នុង `docker/.env` លើ VPS ត្រូវប្តូរ៖
   - `SUPABASE_PUBLIC_URL=https://api.yourdomain.com`
   - `API_EXTERNAL_URL=https://api.yourdomain.com/auth/v1`
   - `SITE_URL=https://yourdomain.com`
   - និងប្រើ Password / `JWT_SECRET` / `ANON_KEY` / `SERVICE_ROLE_KEY` ថ្មីសម្រាប់ Production។
3. Rebuild image លើ VPS ដោយ `docker compose up -d --build`។
4. Restore database dump ពី `backups/extracted/auth_data.sql`, `public.sql`, `storage_data.sql`។
