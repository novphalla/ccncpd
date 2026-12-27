#!/usr/bin/env bash
set -euo pipefail

# Restore extracted SQL dumps (auth_data.sql, public.sql, storage_data.sql)
# and apply newer 202612* feature migrations into Supabase Docker on VPS.
# Usage: bash restore-vps.sh /opt/ccn-cpd/backups/extracted

EXTRACTED_DIR="${1:-/opt/ccn-cpd/backups/extracted}"
MIGRATIONS_DIR="${MIGRATIONS_DIR:-/opt/ccn-cpd/supabase/migrations}"
LEGACY_STORAGE_DIR="${LEGACY_STORAGE_DIR:-/opt/ccn-cpd/eplynudfieaotifhorjl.storage}"
DB_CONTAINER="${DB_CONTAINER:-supabase-db}"
DOCKER_DIR="${DOCKER_DIR:-/opt/ccn-cpd/docker}"

for f in auth_data.sql public.sql storage_data.sql; do
  if [ ! -s "${EXTRACTED_DIR}/${f}" ]; then
    echo "ERROR: Missing or empty ${EXTRACTED_DIR}/${f}"
    exit 1
  fi
done

echo "Checking container health..."
for c in supabase-db supabase-auth supabase-storage supabase-rest supabase-envoy; do
  status="$(docker inspect -f '{{.State.Health.Status}}' "$c" 2>/dev/null || echo 'missing')"
  echo "  $c => $status"
  if [ "$status" != "healthy" ]; then
    echo "ERROR: $c is not healthy yet. Wait until 'docker compose ps' shows all healthy."
    exit 1
  fi
done

has_users="$(docker exec "$DB_CONTAINER" psql -U supabase_admin -d postgres -tAc "SELECT to_regclass('public.users') IS NOT NULL;" | tr -d '[:space:]')"
if [ "$has_users" = "t" ]; then
  existing="$(docker exec "$DB_CONTAINER" psql -U supabase_admin -d postgres -tAc "SELECT COUNT(*) FROM public.users;" | tr -d '[:space:]')"
  echo "ABORTING: public.users already exists with ${existing} rows. Refusing to overwrite live data."
  exit 1
fi

echo "Copying SQL files into ${DB_CONTAINER}..."
docker exec "$DB_CONTAINER" mkdir -p /tmp/restore
docker cp "${EXTRACTED_DIR}/auth_data.sql" "${DB_CONTAINER}:/tmp/restore/auth_data.sql"
docker cp "${EXTRACTED_DIR}/public.sql" "${DB_CONTAINER}:/tmp/restore/public.sql"
docker cp "${EXTRACTED_DIR}/storage_data.sql" "${DB_CONTAINER}:/tmp/restore/storage_data.sql"

echo "Preparing extensions & public schema..."
docker exec "$DB_CONTAINER" psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -c "CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;" >/dev/null
docker exec "$DB_CONTAINER" sed -i 's/^CREATE SCHEMA public;/CREATE SCHEMA IF NOT EXISTS public;/' /tmp/restore/public.sql

if [ -f "${DOCKER_DIR}/.env" ]; then
  SUPABASE_PUBLIC_URL="$(grep -E '^SUPABASE_PUBLIC_URL=' "${DOCKER_DIR}/.env" | head -n1 | cut -d= -f2- | tr -d '[:space:]')"
  if [ -n "$SUPABASE_PUBLIC_URL" ]; then
    echo "Rewriting legacy storage URLs -> ${SUPABASE_PUBLIC_URL}..."
    docker exec -e SUPABASE_PUBLIC_URL="$SUPABASE_PUBLIC_URL" "$DB_CONTAINER" \
      sh -c 'sed -i "s|https://eplynudfieaotifhorjl.supabase.co|${SUPABASE_PUBLIC_URL}|g" /tmp/restore/public.sql'
  fi
fi

echo "Restoring auth_data.sql..."
docker exec "$DB_CONTAINER" psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -f /tmp/restore/auth_data.sql >/dev/null

echo "Restoring public.sql..."
docker exec "$DB_CONTAINER" psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -f /tmp/restore/public.sql >/dev/null

echo "Restoring storage_data.sql..."
docker exec "$DB_CONTAINER" psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -f /tmp/restore/storage_data.sql >/dev/null

docker exec "$DB_CONTAINER" rm -rf /tmp/restore

if [ -d "$MIGRATIONS_DIR" ]; then
  echo "Applying newer feature migrations (202612*)..."
  for mig in "$MIGRATIONS_DIR"/202612*.sql; do
    [ -f "$mig" ] || continue
    echo "  -> $(basename "$mig")"
    docker exec -i "$DB_CONTAINER" psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < "$mig" >/dev/null
  done
fi

if [ -d "$LEGACY_STORAGE_DIR" ]; then
  echo "Copying legacy storage files to ${DOCKER_DIR}/volumes/storage/stub/ ..."
  mkdir -p "${DOCKER_DIR}/volumes/storage/stub"
  for base in "${LEGACY_STORAGE_DIR}/eplynudfieaotifhorjl" "${LEGACY_STORAGE_DIR}"; do
    for sub in avatars materials; do
      if [ -d "${base}/${sub}" ]; then
        cp -rn "${base}/${sub}" "${DOCKER_DIR}/volumes/storage/stub/"
      fi
    done
  done
fi

echo "Ensuring Realtime publication includes public.app_settings..."
docker exec "$DB_CONTAINER" psql -U supabase_admin -d postgres -c "ALTER PUBLICATION supabase_realtime ADD TABLE ONLY public.app_settings;" >/dev/null 2>&1 || true

echo "Restarting rest & auth schema caches..."
(cd "$DOCKER_DIR" && docker compose restart rest auth)

echo "Verifying restored row counts:"
docker exec "$DB_CONTAINER" psql -U supabase_admin -d postgres -c "
SELECT 'auth.users' AS tbl, COUNT(*) FROM auth.users
UNION ALL SELECT 'public.users', COUNT(*) FROM public.users
UNION ALL SELECT 'courses', COUNT(*) FROM public.courses
UNION ALL SELECT 'lessons', COUNT(*) FROM public.lessons
UNION ALL SELECT 'quiz_questions', COUNT(*) FROM public.quiz_questions
UNION ALL SELECT 'student_quiz_results', COUNT(*) FROM public.student_quiz_results
UNION ALL SELECT 'course_enrollments', COUNT(*) FROM public.course_enrollments
UNION ALL SELECT 'custom_form_submissions', COUNT(*) FROM public.custom_form_submissions
UNION ALL SELECT 'lesson_comments', COUNT(*) FROM public.lesson_comments
UNION ALL SELECT 'private_messages', COUNT(*) FROM public.private_messages
UNION ALL SELECT 'storage.objects', COUNT(*) FROM storage.objects
ORDER BY tbl;
"
echo "Restore complete!"
