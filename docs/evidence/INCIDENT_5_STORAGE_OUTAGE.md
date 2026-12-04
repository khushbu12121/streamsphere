# Incident 5 — Media Storage Outage and Recovery

## Issue
The API readiness endpoint incorrectly reported storage as healthy
during a RustFS outage because MinioStorage.ping() reused the cached
bucket initialization check.

## Resolution
Updated apps/api/src/lib/storage.ts so ping() performs a fresh
bucketExists() check against the configured storage service.

## Verification
- API TypeScript typecheck: passed
- API Docker image rebuild: successful
- RustFS service: temporarily paused using docker compose pause minio
- API readiness during outage: HTTP 503
- RustFS restored using docker compose unpause minio
- RustFS container after recovery: healthy
- API readiness after recovery: ready
- Database, Redis and media service: healthy
- API automated tests: 7 test files passed, 80 tests passed

## Safety
Only a temporary pause/unpause was performed.
No database, bucket, object or Docker volume was deleted.
No production deployment was performed.
