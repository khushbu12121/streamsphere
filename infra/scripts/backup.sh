#!/usr/bin/env bash
# Logical PostgreSQL backup + MinIO bucket mirror. Keep 14 days locally; ship ./backups off-host (e.g. S3/rclone).
set -euo pipefail
cd "$(dirname "$0")/../.."
STAMP=$(date -u +%Y%m%dT%H%M%SZ); mkdir -p backups
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "backups/db-$STAMP.dump"
docker compose run --rm --entrypoint sh -v "$PWD/backups:/backups" minio -c \
  'mc alias set local http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null && mc mirror --overwrite local/'"${MINIO_BUCKET:-streamsphere-media}"' /backups/media-'"$STAMP"'' || echo "media mirror skipped"
find backups -maxdepth 1 -mtime +14 -exec rm -rf {} + || true
echo "backup written: backups/db-$STAMP.dump"
