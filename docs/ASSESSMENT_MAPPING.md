# Assessment mapping — Project 14 StreamSphere

Each row lists where the implementation lives, the automated tests that prove it, and the evidence produced.
Test counts from this build: **API 80 · Web unit 15 · Python 28 · Playwright 5 — all passing** (`docs/evidence/`).

| # | Assessment | Implementation | Tests | Evidence |
|---|---|---|---|---|
| 01 | Streaming frontend | `apps/web/src/app/*` — home rails & hero, browse/search with filters, title & episode pages, custom player (`watch/[id]`) with resume/heartbeat/token refresh/quality, My List & playlists, history, account & devices, subscription, full admin console (content, taxonomy, media, jobs, subscriptions, sessions, users, analytics, audit). Loading/empty/error states, toasts, RHF+Zod forms, keyboard & ARIA, responsive | `src/test/components.test.tsx`, `src/test/lib.test.ts` (15); Playwright `e2e/streaming.spec.ts` (5) | `docs/evidence/web-unit-tests.txt`, `e2e-tests.txt`, `docs/screenshots/*.png` |
| 02 | Streaming backend APIs | `apps/api/src/modules/*` — catalog, admin catalog, media uploads/assets/jobs, playback authorisation/stream/heartbeat/progress/history/devices, subscriptions & webhook, library, users, insights. Zod validation, pagination, filtering, request IDs, `/api/v1` versioning, central error handler | `auth`, `catalog`, `media`, `playback`, `subscriptions`, `library`, `insights` test files (80) | `docs/evidence/api-tests.txt` (85.6 % stmt coverage) |
| 03 | Media database | `001_init.sql`: content (movie/series/episode), assets, renditions, processing_jobs, plans, subscriptions(+events), payments, devices, playback_sessions, watch_progress/history, playlists, audit. FKs, CHECKs, enums, partial unique indexes, GIN search index, transactions with row locks | duplicate job (`media.test`), parallel stream race & progress conflicts (`playback.test`), version conflict & episode uniqueness (`catalog.test`), idempotent payments/webhooks (`subscriptions.test`) | ER diagram in README; concurrency table in `ARCHITECTURE.md §3.3` |
| 04 | Streaming security | `lib/entitlements.ts`, `modules/playback.ts` (5-min HMAC playback tokens bound to session/user/device/asset; per-request validation; device policy; quality caps), RBAC `lib/permissions.ts` + `requirePermission`, refresh rotation & reuse detection, token_version revocation, audit | `playback.test.ts` (17 incl. expired/tampered/cross-session tokens, revoked sessions, device revocation), RBAC matrix + revocation tests in `auth.test.ts` | Audit log page; `ARCHITECTURE.md §4` |
| 05 | Python media processing | `apps/analytics/app/media.py`: path-safe validation, magic-byte sniffing, ffprobe metadata (pure-Python MP4 fallback), thumbnails, FFmpeg H.264/AAC renditions (never upscales), explicit passthrough fallback, per-job lock, cached idempotent results, job status files; orchestrated by `apps/api/src/worker` | `tests/test_media.py` (17 incl. invalid media, traversal, fallback, idempotency, concurrent duplicate) | `docs/evidence/python-tests.txt`; sample I/O in `apps/analytics/README.md` |
| 06 | FastAPI recommendations | `app/recommend.py` (recency-weighted genre profile + popularity + freshness, explainable reasons, popularity fallback), `app/analytics.py` (most-watched, genres, watch time, active viewers, completion); API fallback in `modules/insights.ts`; 40 synthetic viewers seeded | `tests/test_recommend.py`, `tests/test_analytics.py`, `tests/test_benchmark.py`; API fallback tests in `insights.test.ts` | `recommendation-benchmark.txt` (p50 ≈ 28 ms for 5 000 candidates, precision@10 = 1.0) |
| 07 | Playback session engine | Session creation with entitlement + device + concurrency (row lock), heartbeat (progress sync, live entitlement re-check, token refresh), end, idle timeout, max session age, expiry sweep, revoke by support/device/unpublish/logout-all | `playback.test.ts`: limits, idle timeout, race, heartbeat revoke, progress last-writer-wins, unpublish revoke, sweep | Admin → Playback sessions |
| 08 | Media integrations | MinIO (`lib/storage.ts`, S3 API + local driver), signed URL equivalent (playback tokens), FFmpeg via FastAPI, Redis cache (`lib/redis.ts`) + BullMQ (`lib/queue.ts`, `worker/`), payment sandbox with idempotency + HMAC webhooks (`lib/paymentSandbox.ts`), dev email outbox + Mailpit (`lib/email.ts`); timeouts on all outbound calls | `subscriptions.test.ts` (timeout→webhook recovery, signature rejection, duplicate events), `media.test.ts` (retries), `insights.test.ts` (service down) | Mocked vs real table in README |
| 09 | Docker media infrastructure | `apps/*/Dockerfile` (multi-stage, non-root, health checks, FFmpeg in analytics image), `docker-compose.yml` (postgres, redis, minio, mailpit, analytics, api, worker, web; named volumes incl. shared `mediawork`; health-gated startup), `docker-compose.prod.yml` (no internal ports, limits, log rotation, nginx) | CI `docker` job builds all images and validates both compose files | `docker compose config` validated; see README limitation note |
| 10 | Git media workflow | `docs/GIT_WORKFLOW.md` (branching, protected `main`/`develop`, required checks, CODEOWNERS for playback/entitlement/migrations, media-security review checklist), `.github/pull_request_template.md`, `.github/CODEOWNERS`, forward-only checksummed migrations + CI guard, `CHANGELOG.md` release notes | migration runner refuses edited migrations; CI job blocks modified migrations | No commits/pushes made (per instructions) |
| 11 | Streaming CI/CD | `.github/workflows/ci.yml`: frontend (typecheck, unit, build), backend (Postgres+Redis services, coverage, JUnit), python (FFmpeg, pytest+cov, benchmark), e2e (compose stack + Playwright), docker builds, security (npm audit, pip-audit, gitleaks, Trivy). `deploy.yml`: GHCR images → staging → approved production, smoke tests | the suites above | Workflow files; local runs captured in `docs/evidence` |
| 12 | Streaming testing | Expired subscription, token replay, token expiry, concurrent devices, failed upload, duplicate processing job, progress sync, content permissions, invalid media, recommendation fallback, validation & error envelope | `playback.test.ts`, `media.test.ts`, `catalog.test.ts`, `auth.test.ts`, `subscriptions.test.ts`, pytest suite, Playwright | `docs/evidence/*` |
| 13 | Streaming API documentation | `apps/api/openapi.yaml` (auth requirements, permissions, request/response & error examples) served at `/api/docs`; Postman collection generated from it | `insights.test.ts` → “OpenAPI spec matches implemented routes” (fails on drift in either direction) | `postman/StreamSphere.postman_collection.json` (92 requests) |
| 14 | Streaming deployment | Prepared, not executed: `docs/DEPLOYMENT.md` (VM sizing, DNS, HTTPS via certbot, Nginx, S3/CDN placeholders, secret management, monitoring, backups/restore drill, worker resource limits), `infra/nginx/nginx.conf`, `infra/scripts/{deploy,backup,restore}.sh`, production env guard | `config.ts` refuses dev secrets in production | — |
| 15 | Streaming incident simulation | `docs/INCIDENT_RUNBOOKS.md`: failed transcoding, playback interruption, entitlement mismatch, high CDN/API latency, storage outage — each with reproduction steps, signals (logs/metrics/audit/status endpoint), root-cause queries, fix, regression test and prevention; tooling: `/admin/system/status`, `/ready`, `/metrics`, recover-jobs, sweep, audit filters | failure-path tests referenced per runbook | — |

## Capstone challenge
* *Expired subscribers must not access protected content by replaying old playback links* — `playback.test.ts`:
  “an expired subscriber cannot reuse a previously issued playback token or URL”, “the expiry sweep revokes live sessions…”,
  “heartbeat revokes playback the moment the subscription is no longer valid”; Playwright: “expired subscriber cannot replay a
  previously issued playback URL”.
* *Playback authorization must be checked server-side* — every stream request re-validates in `streamRouter`.
* *Media processing jobs must be retry-safe* — `media.test.ts`: duplicate completion → one job; re-running a succeeded job is a no-op;
  transient failures retry then fail with an operator retry path; invalid media fails permanently; FastAPI idempotency/lock tests.


## Final Assessment Close-out — December 5, 2026

### Assessment 10 — Git Workflow

**Status: Complete**

Evidence:
- Protected main branch and pull request workflow.
- Git workflow documentation updated.
- Changes reviewed through PR #1 and merged into main.
- Required CI checks were used in the pull request workflow.

### Assessment 15 — Incident Management

| No. | Incident | Status | Evidence / remaining work |
|---|---|---|---|
| 1 | Failed transcoding | Complete | Retry handling, failure handling and worker recovery verified |
| 2 | Playback interruption | Partial | Playback token expiry and interruption observed. Automatic recovery proof not captured |
| 3 | Entitlement mismatch | Partial | Subscription expiry, entitlement state, session revocation and UI response verified. Fresh HTTP 403 proof not captured |
| 4 | High CDN/API latency (API/Redis path) | Complete | API latency degradation and Redis cache fallback verified; CDN-specific load simulation was not performed |
| 5 | Media storage outage | Complete | RustFS paused; API readiness returned HTTP 503; storage restored and API returned ready |

### Incident 4 — Redis Cache Resilience

Implementation:
- Added `commandTimeout: 1000` to the API cache Redis client.
- Cache read failures continue to degrade to cache misses and normal data loading.

Verification:
- API TypeScript check passed.
- API Docker image rebuilt.
- Catalog endpoint returned HTTP 200 during Redis interruption.
- Response time: 1.19 seconds.
- Redis restored successfully.
- API tests: 80/80 passed.
- PR #2 merged into main.

Evidence: `docs/evidence/INCIDENT_4_REDIS_CACHE_FALLBACK.md`

### Incident 5 — Object Storage Readiness

Implementation:
- Updated `MinioStorage.ping()` to perform a fresh `bucketExists()` check.
- Prevented readiness from relying on a previously cached successful bucket initialization.

Verification:
- API TypeScript check passed.
- API Docker image rebuilt.
- RustFS outage caused API readiness HTTP 503.
- RustFS restored and container returned to healthy.
- API readiness returned to ready.
- API tests: 80/80 passed.
- PR #3 merged into main.

Evidence: `docs/evidence/INCIDENT_5_STORAGE_OUTAGE.md`

### Remaining Assessment 15 Evidence

1. Capture automatic playback recovery following playback interruption.
2. Capture a fresh HTTP 403 response for an expired or invalid entitlement scenario.

These two items remain partial and are not represented as completed.
