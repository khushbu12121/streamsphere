# Incident runbooks (Assessment 15)

Common tooling
* **Status:** Admin → Overview / `GET /api/v1/admin/system/status` (DB, Redis, storage, media service latencies + job backlog), `GET /ready`.
* **Logs:** `docker compose logs -f api worker analytics` — JSON with `requestId`; the browser shows the same `requestId` in error toasts/responses.
* **Metrics:** `GET /metrics` (request counts & latency histograms per route).
* **Audit:** Admin → Audit & system (filter `playback.`, `media.`, `payment.`, severity `SECURITY`).
* **Recovery actions:** job *Retry* / *Recover stuck jobs*, *Run expiry sweep*, session *Revoke*, subscription *Extend/Grant*.

For every incident: reproduce → inspect logs/data → identify root cause → fix → add a regression test → document prevention.

---

## 1. Failed transcoding
**Symptoms:** asset stuck in PROCESSING/FAILED; job board shows FAILED with `lastError`; title cannot be published (`NOT_PUBLISHABLE`).
**Reproduce:** upload `sample-media/invalid-not-a-video.mp4` renamed with a valid size declaration → rejected at upload (`INVALID_MEDIA`);
or stop the analytics container (`docker compose stop analytics`) and upload a valid file → job retries (`media.processing_retry_scheduled`) then FAILED.
**Inspect:**
```sql
SELECT j.id, j.status, j.attempts, j.max_attempts, j.last_error, a.status, a.error FROM processing_jobs j JOIN media_assets a ON a.id=j.asset_id ORDER BY j.updated_at DESC LIMIT 10;
```
`docker compose logs analytics | grep job-id` → FFmpeg/validation errors (`INVALID_MEDIA`, `TRANSCODE_TIMEOUT`, `TRANSCODER_UNAVAILABLE`).
**Root causes & fixes:** invalid/corrupt source → ask uploader for a new file (permanent failure, no retries by design); analytics down/timeout →
restore service then *Retry* the job; FFmpeg timeout on long media → raise `FFMPEG_TIMEOUT_SEC` or worker CPU limit; worker crash mid-job →
*Recover stuck jobs* (RUNNING > 30 min re-queued automatically every 10 min).
**Regression tests:** `media.test.ts` “invalid media … fails permanently”, “transient failures are retried … operator can retry”; `test_media.py` invalid media & idempotency.
**Prevention:** magic-byte validation at upload, bounded retries with backoff, alert on FAILED jobs and QUEUED age.

## 2. Playback interruption
**Symptoms:** player shows “Playback unavailable”, video stalls after a few minutes, or spinner on seek.
**Reproduce:** set `PLAYBACK_TOKEN_TTL_SEC=10`, block heartbeats in DevTools (request blocking `*/heartbeat`), seek after 15 s → `401 PLAYBACK_TOKEN_EXPIRED`.
**Inspect:** audit `playback.token_expired` / `playback.replay_blocked` for the session; `SELECT status, revoke_reason, last_heartbeat_at FROM playback_sessions WHERE id=…`.
**Root causes & fixes:** token expired without refresh (client blocked heartbeats/backgrounded tab) → player recovers automatically via
heartbeat + source swap at the same position (`onVideoError`); session revoked (device revoked, unpublished, support action) → expected, message shown;
storage unavailable → see §5; idle-timeout reaped session → heartbeat every 30 s keeps it alive.
**Regression tests:** `playback.test.ts` token expiry/revocation tests; Playwright playback journey.
**Prevention:** heartbeat interval ≪ token TTL; alert on spikes of `playback.token_expired`.

## 3. Entitlement mismatch
**Symptoms:** paying user gets `ENTITLEMENT_REQUIRED`, or an expired user could still watch.
**Reproduce:** as support, *Expire now* on an active subscription while the user is watching → stream returns 403 (correct). For a “paid but denied” case:
payment provider timeout (`pm_sandbox_timeout`) leaves payment PENDING and no subscription.
**Inspect:**
```sql
SELECT s.status, s.current_period_end, s.current_period_end > now() AS live, p.code FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE user_id=(SELECT id FROM users WHERE email='…') ORDER BY created_at DESC;
SELECT status, purpose, failure_reason, created_at FROM payments WHERE user_id=… ORDER BY created_at DESC;
```
`GET /api/v1/admin/users/:id` shows the computed entitlement exactly as playback sees it (single function `getEntitlement`).
**Root causes & fixes:** PENDING payment awaiting webhook → re-deliver the signed webhook or support *Grant*; clock/period error → *Extend*;
sweep not running (worker down) → access still ends on time because entitlement is date-based; restart worker for emails/auto-renew.
**Regression tests:** `subscriptions.test.ts` timeout→webhook, idempotency; `playback.test.ts` capstone tests.
**Prevention:** one entitlement function used by every path; never cache entitlement; audit all support overrides.

## 4. High CDN / API latency
**Symptoms:** slow start-up, buffering; p95 of `/api/v1/playback/stream` rising in `/metrics`.
**Reproduce:** `docker compose pause redis` (cache misses → catalog slower) or run a load test: `npx autocannon -c 50 -d 30 http://localhost:4000/api/v1/catalog/home`.
**Inspect:** `/metrics` histogram per route; `/admin/system/status` latencies; Postgres: `SELECT query, mean_exec_time FROM pg_stat_statements ORDER BY 2 DESC LIMIT 10;`
(enable the extension in production); Nginx JSON logs `rt`/`urt`.
**Root causes & fixes:** Redis down → service degrades to DB (no errors); restore Redis. Slow queries → indexes exist for listing (`idx_content_listing`),
search (GIN), sessions (`idx_sessions_active`); add per measured query. Analytics service slow → recommendations fall back after 2.5 s (`source: api-fallback`).
Bandwidth → put a CDN in front of public artwork/static; scale API replicas behind nginx.
**Regression tests:** `insights.test.ts` analytics-down fallback & degraded analytics.
**Prevention:** timeouts on every outbound call, caching of public catalog data, latency alerts.

## 5. Media storage outage
**Symptoms:** `/ready` → `storage.ok=false`; stream requests return `503 MEDIA_STORAGE_UNAVAILABLE`; uploads fail; jobs retry.
**Reproduce:** `docker compose stop minio`.
**Inspect:** `/admin/system/status`, `docker compose logs api | grep storage`, MinIO console health.
**Fix:** restore MinIO / S3 credentials / disk space (`df -h`, MinIO volume). Jobs that failed during the outage: *Retry* from the job board
(source objects were stored before completion). Restore from `backups/media-*` if objects are lost (`mc mirror` back into the bucket).
**Regression tests:** storage-missing path in stream endpoint; retry tests in `media.test.ts`.
**Prevention:** storage in health/readiness checks, disk alerts, nightly media mirror, versioned bucket in production.

---

### Post-incident template
| Field | |
|---|---|
| Timeline (UTC) | detection → mitigation → resolution |
| Impact | users/sessions/jobs affected (SQL above) |
| Root cause | |
| Fix + PR | |
| Regression test | file / test name |
| Prevention | alert / guardrail / runbook update |


## Executed Incident Evidence — December 5, 2026

### Redis Cache Interruption

**Observed issue:** Redis commands could remain pending while the Redis service was interrupted.

**Implementation:** The API cache Redis client now uses a 1,000 ms command timeout. Cache failures continue through the existing cache-miss fallback.

**Execution record:**
- Redis paused temporarily with `docker compose pause redis`.
- Catalog endpoint `/api/v1/catalog/home` returned HTTP 200.
- Observed response time: 1.19 seconds.
- Response size: 60,157 bytes.
- Redis restored with `docker compose unpause redis`.
- Redis health confirmed with PONG.

**Verification:** API tests passed, 80/80.

Evidence: `docs/evidence/INCIDENT_4_REDIS_CACHE_FALLBACK.md`

### RustFS Object Storage Interruption

The Compose service is named `minio`, but the configured image is `rustfs/rustfs:latest`.

**Observed issue:** Storage readiness initially reused a cached successful bucket initialization check and incorrectly reported storage as healthy during an outage.

**Implementation:** `MinioStorage.ping()` now performs a fresh bucket availability check using `bucketExists()`.

**Execution record:**
- RustFS paused temporarily with `docker compose pause minio`.
- API readiness endpoint returned HTTP 503 during the outage.
- RustFS restored with `docker compose unpause minio`.
- RustFS container returned to healthy.
- API readiness returned to ready after recovery.

**Verification:** API TypeScript check passed and API tests passed, 80/80.

Evidence: `docs/evidence/INCIDENT_5_STORAGE_OUTAGE.md`

### Safety and Recovery Notes

- These tests used temporary pause/unpause operations.
- No Docker volumes were deleted.
- No buckets or stored media objects were deleted.
- The main `streamsphere` database was not reset.
- No production deployment was performed.
