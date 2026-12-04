# StreamSphere architecture

## 1. Services and boundaries

| Service | Tech | Responsibility | Owns data? |
|---|---|---|---|
| `web` | Next.js 15 App Router | UI only. Proxies `/api/*` to the API (same origin → httpOnly refresh cookie and `<video src>` work without CORS) | No |
| `api` | Express 4 + TypeScript | All business rules: auth/RBAC, catalog, media lifecycle, jobs, subscriptions, entitlements, playback sessions, library, analytics KPIs, audit | **Yes — PostgreSQL** |
| `worker` | Same codebase as `api`, separate process | BullMQ consumer for media processing; schedulers for subscription sweep and stuck-job recovery | Writes via the same domain code |
| `analytics` | FastAPI + Pydantic | Media validation, metadata (ffprobe), thumbnails, sample transcoding (FFmpeg); recommendation ranking; viewing analytics aggregation | **No** — stateless w.r.t. business data |
| PostgreSQL | 16 | System of record | — |
| Redis | 7 | Read-through cache (catalog/home/recommendations/analytics) + BullMQ queues | Derived/ephemeral only |
| MinIO | S3 API | Source uploads, renditions, thumbnails, artwork | Binary objects |

**Why a modular monolith + one Python service?** The domain is transactional (entitlements, sessions, payments, jobs must
change together), so a single API with clear modules and one database avoids distributed transactions. Python is used where
it adds real value (FFmpeg tooling, data ranking) behind a narrow, internal, token-protected HTTP contract.

### Data ownership
| Entity | Owner | Notes |
|---|---|---|
| users, refresh_tokens, devices | api | |
| content, genres, categories | api | editors via `/admin/catalog` |
| media_assets, renditions, processing_jobs | api/worker | FastAPI returns results; the worker persists them |
| plans, subscriptions, subscription_events, payments, webhook events | api | payment *provider* is a sandbox module |
| playback_sessions, watch_progress, watch_history | api | |
| favorites, playlists | api | |
| audit_logs, email_outbox | api | |
| Recommendation scores, analytics aggregates | computed by analytics on request | never stored as authoritative data (cached ≤ 2 min in Redis) |

## 2. ORM / query layer decision
Plain SQL through `pg` with small typed helpers (`query`, `one`, `tx`) and hand-written, forward-only SQL migrations.
Reasons: the critical paths depend on PostgreSQL features (row locks `FOR UPDATE`, `SKIP LOCKED`, partial unique indexes,
`ON CONFLICT … WHERE` for last-writer-wins, generated `tsvector`, advisory locks) that are clearest in SQL; no ORM engine
binaries are needed in containers; every query is visible for review. Trade-off: less compile-time typing of rows — mitigated
by mapping functions per module and the integration test suite running against a real PostgreSQL.

## 3. Key flows

### 3.1 Upload → processing → publish
```mermaid
sequenceDiagram
  participant UI as Admin UI
  participant API
  participant S3 as MinIO
  participant Q as Redis/BullMQ
  participant W as Worker
  participant F as FastAPI
  UI->>API: POST /media/uploads {contentId, filename, mime, size}
  API-->>UI: 201 asset UPLOADING + PUT url (expires in 30 min)
  UI->>API: PUT /media/uploads/:id/file (stream)
  Note over API: size cap, SHA-256, magic-byte sniff
  API->>S3: put source object
  UI->>API: POST /media/uploads/:id/complete
  API->>API: tx: asset UPLOADED + insert job (unique active job per asset)
  API->>Q: enqueue {jobId} (jobId-generation = BullMQ job id)
  W->>API: (shared DB) claim job FOR UPDATE → RUNNING
  W->>S3: download source to shared work volume
  W->>F: POST /v1/media/process (validate, probe, transcode 720p/360p, thumbnail)
  F-->>W: metadata + rendition paths (cached result if already done)
  W->>S3: upload renditions + thumbnail
  W->>API: tx: upsert renditions, asset READY, content.asset_id, job SUCCEEDED
  UI->>API: POST /admin/catalog/content/:id/publish (requires READY media)
```
Retry safety: the job row is the source of truth; a duplicate delivery of a SUCCEEDED job is a no-op; renditions are
upserted on `(asset_id, label)`; FastAPI caches results per job directory keyed by source checksum and holds a per-job
file lock (`409 JOB_IN_PROGRESS`); invalid media (`422`) fails permanently without retries; transient failures retry with
exponential backoff up to `max_attempts`, then `FAILED` with a recorded error and an operator *Retry* path. Jobs stuck in
RUNNING after a worker crash are re-queued by the recovery schedule.

### 3.2 Playback authorisation (the capstone path)
```mermaid
sequenceDiagram
  participant P as Player
  participant API
  participant DB as PostgreSQL
  P->>API: POST /playback/sessions {contentId, deviceId}
  API->>DB: content published? asset READY? entitlement (subscription ACTIVE|CANCELLED and period_end > now())
  API->>DB: tx: lock user row → upsert device (ownership) → end old session on same device → count active sessions < plan.max_streams → insert session
  API-->>P: session + 5-min token {sid, sub, did, aid} + rendition URLs (≤ plan max quality)
  loop every Range request
    P->>API: GET /playback/stream/:sid/:label?token=…
    API->>API: verify HMAC + exp + sid match
    API->>DB: session ACTIVE & not expired, user/device/asset binding, device not revoked
    API->>DB: re-check CURRENT entitlement + content still published
    alt not entitled anymore
      API->>DB: revoke session (SUBSCRIPTION_EXPIRED) + SECURITY audit
      API-->>P: 403 ENTITLEMENT_REQUIRED
    else ok
      API-->>P: 206 bytes (Cache-Control: private, no-store)
    end
  end
  loop every 30 s
    P->>API: POST /playback/sessions/:id/heartbeat {position, clientTs, deviceId}
    API->>DB: device match, entitlement, progress upsert (last-writer-wins), watched seconds
    API-->>P: fresh token
  end
```
Because the entitlement is evaluated from the database clock on **every** request, a token or URL captured while the user
was subscribed is useless after the period ends — even before the token's own 5-minute expiry and even if the expiry sweep
has not run yet. The sweep (every 60 s) additionally revokes sessions, auto-renews where a sandbox method exists, and emails.

### 3.3 Concurrency decisions
| Concern | Mechanism |
|---|---|
| Parallel session creation exceeding stream limit | `SELECT … FROM users … FOR UPDATE` serialises per user (tested with 6 parallel requests) |
| Duplicate upload completion / duplicate jobs | asset row lock + partial unique index `uq_active_job_per_asset` |
| Double payment on client retry | `Idempotency-Key` → unique `(user_id, idempotency_key)`; sandbox provider also idempotent |
| Duplicate webhooks | `payment_webhook_events.event_id` primary key; payment state only changes from PENDING |
| Concurrent editors | `content.version` optimistic concurrency → `409 VERSION_CONFLICT` |
| Progress from two devices | `ON CONFLICT … WHERE watch_progress.client_ts <= EXCLUDED.client_ts` |
| Refresh token theft | rotation; reuse of a rotated token revokes the whole token family |
| Subscription sweep on several workers | `FOR UPDATE SKIP LOCKED` |
| Migrations from concurrent deploys | `pg_advisory_lock` + checksums |

## 4. Security model
* **AuthN:** 15-min HS256 access JWT (in memory in the browser) + 14-day opaque refresh token (SHA-256 hashed in DB, httpOnly
  `SameSite=Lax` cookie scoped to `/api/v1/auth`, rotated on use). `token_version` on the user invalidates all access tokens
  on logout-all, password change, role change or disable.
* **AuthZ:** permission map per role (`apps/api/src/lib/permissions.ts`) enforced by `requirePermission`; resource-level checks
  (own playlists, own sessions/devices → 404 for others). Denials are audited as `authz.denied`.
* **Input validation:** Zod on every body/query/param; uploads validated by declared type, size cap, in-stream byte counting
  and magic bytes; FastAPI validates paths (no traversal), labels and payloads with Pydantic.
* **Errors:** uniform envelope, no stack traces; 5xx logged with request ID.
* **Secrets:** env only; production start-up refuses `dev-*` secrets; `.env.example` holds placeholders.
* **Headers:** Helmet on the API, security headers on Next.js, HSTS/TLS at Nginx; `/metrics` blocked at the proxy.
* **Audit:** logins, failures, refresh reuse, content/media/subscription/user changes, playback denials, replay blocks,
  revocations, webhook signature failures (severity INFO/WARN/SECURITY).

## 5. Observability
* Structured JSON logs (pino / Python logging) with `X-Request-Id` propagated web → API → logs; sensitive fields redacted.
* `GET /health` (liveness), `GET /ready` (DB, Redis, storage, media service with latencies), `GET /metrics` (Prometheus text:
  request counts and latency histograms per route, memory, uptime), `GET /api/v1/admin/system/status` for operators.
* Graceful shutdown: API stops accepting connections and drains (15 s cap); worker finishes in-flight jobs; uvicorn graceful timeout.

## 6. Caching
Redis read-through cache with short TTLs: home rails & catalog lists (60 s), genres/categories (300 s), recommendations (120 s per user),
analytics overview (60 s). Writes to the catalog invalidate `catalog:*`. Redis failures degrade to cache misses. **Entitlement and
playback checks are never cached** — correctness beats a few milliseconds here.

## 7. Recommendation & analytics algorithm
See [apps/analytics/README.md](../apps/analytics/README.md). Score = 0.55·genre affinity (recency-weighted genre profile) +
0.25·popularity + 0.20·freshness, excluding watched titles; new users get popularity + freshness; the API falls back to SQL
popularity if the service is slow/down (2.5 s timeout).
