#!/usr/bin/env bash
# Server-side deploy script (template). Runs on the VM from the repository checkout.
set -euo pipefail
cd "$(dirname "$0")/../.."
test -f .env || { echo ".env missing - copy .env.example and fill secrets"; exit 1; }
./infra/scripts/backup.sh                       # always back up before migrating
docker compose -f docker-compose.yml -f docker-compose.prod.yml --env-file .env build
docker compose -f docker-compose.yml -f docker-compose.prod.yml --env-file .env run --rm api node dist/db/migrate.js
docker compose -f docker-compose.yml -f docker-compose.prod.yml --env-file .env up -d --remove-orphans
docker compose -f docker-compose.yml -f docker-compose.prod.yml ps
