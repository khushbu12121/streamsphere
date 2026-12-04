#!/usr/bin/env bash
# Restore a PostgreSQL backup:  ./infra/scripts/restore.sh backups/db-20261203T000000Z.dump
set -euo pipefail
FILE=${1:?usage: restore.sh <dump-file>}
cd "$(dirname "$0")/../.."
docker compose stop api worker
docker compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' < "$FILE"
docker compose start api worker
docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "select count(*) as users from users; select name from schema_migrations order by 1;"'
