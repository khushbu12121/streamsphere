# StreamSphere — Video Content, Playback Entitlements & Subscription Platform

**Project 14 · Media & Entertainment / OTT Streaming.** A complete, locally runnable OTT platform: editors publish
titles, media ops upload and transcode test media, viewers browse, subscribe (sandbox payments) and stream — and
every byte of premium video is authorised **server-side** against the viewer's *current* subscription.

> **Capstone challenge solved:** an expired subscriber who replays an old playback URL or token gets `403` and the
> session is revoked — proven by automated API tests and a Playwright E2E test
> (`apps/api/tests/playback.test.ts`, `apps/web/e2e/streaming.spec.ts`).

| | |
|---|---|
| Frontend | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, TanStack Query, React Hook Form + Zod, Recharts |
| Core API | Node 22, Express 4, TypeScript, Zod, `pg` (SQL), JWT + rotating refresh tokens, RBAC |
| Media/analytics service | Python 3, FastAPI, Pydantic, FFmpeg/ffprobe, pytest |
| Data | PostgreSQL 16 (system of record), Redis 7 (cache + BullMQ), MinIO (S3-compatible object storage) |
| DevOps | Docker, Docker Compose (dev + prod override), Nginx reverse proxy, GitHub Actions (CI + deploy template) |
| Tests | Vitest + Supertest (80), React Testing Library (15), pytest (28), Playwright (5) — **all passing** |

---

## Contents
1. [Features](#features) · 2. [Architecture](#architecture) · 3. [Folder structure](#folder-structure) · 4. [Database design](#database-design)
5. [Quick start (Docker)](#quick-start-docker) · 6. [Local development without Docker](#local-development-without-docker) · 7. [Demo accounts](#demo-accounts)
8. [Testing](#testing) · 9. [API documentation](#api-documentation) · 10. [Deployment (future)](#deployment-future)
11. [Implemented vs mocked](#implemented-vs-mocked-integrations) · 12. [Known limitations](#known-limitations) · 13. [More docs](#more-documentation)

---

## Features

**Viewer experience** — premium dark OTT UI: rotating hero, *Continue watching*, *Recommended for you* (FastAPI),
trending / popular / recently-added / genre rails; movies & series catalog with genre chips, category, tier and sort
filters; debounced search (title, cast, director, synopsis); detail pages with cast, genres, seasons & episodes,
per-episode Free/Premium badges and progress; custom video player (play/pause, ±10 s, seek, volume, quality, full-screen,
keyboard shortcuts, resume position, next episode, automatic token refresh); watch history; *My List* favourites;
playlists (create, rename, reorder, remove, delete); account page (profile, password change, devices, sessions,
sign-out-everywhere); subscription page (plans, sandbox checkout, cancel/resume, early renewal, billing & event history).

**Content administration** (role-aware console) — content CRUD for movies, series and episodes with optimistic
concurrency; genres & categories; poster/backdrop upload; draft → publish → unpublish/archive with business rules;
three-step media upload with progress; asset detail (metadata, renditions, thumbnail, jobs); processing-job board
with live refresh, retry, cancel, stuck-job recovery; subscriber support tools (grant, extend, expire, cancel, history,
manual expiry sweep); live playback sessions with revoke; users & roles; Recharts analytics; audit log and dev email outbox.

**Subscriptions** — Free / Premium / Premium Family plans; ACTIVE, CANCELLED (access until period end), EXPIRED,
PENDING states; sandbox checkout with idempotency keys; HMAC-signed, idempotent webhooks; renewal simulation and
scheduled auto-renew/expiry sweep; subscription event history; payment history; email notifications.

**Streaming security** — entitlement checks; 5-minute signed playback tokens bound to session + user + device + asset;
validation on *every* media request (including each HTTP Range request); session revocation & expiry; configurable
concurrent-stream limits (serialised with row locks — race-tested); device ownership & device revocation; plan-based
quality caps; security events in the audit log.

## Architecture

```mermaid
flowchart LR
  B[Browser<br/>Next.js UI] -- "/api/* (same-origin rewrite)" --> W[Next.js server]
  W --> A[Express API<br/>modular monolith]
  A <--> P[(PostgreSQL<br/>system of record)]
  A <--> R[(Redis<br/>cache + BullMQ)]
  A <--> S[(MinIO<br/>object storage)]
  R --> K[Worker<br/>BullMQ consumer + scheduler]
  K <--> S
  K -- "HTTP + internal token" --> F[FastAPI<br/>media + recommendations]
  A -- "recommendations / analytics<br/>(timeout + fallback)" --> F
  K <-.shared work volume.-> F
  A --> M[Mailpit<br/>dev SMTP]
```

* **Express API** owns all business data and rules (catalog, media, jobs, subscriptions, entitlements, playback, library, audit).
* **Worker** (same codebase, separate process) consumes media jobs and runs maintenance schedules.
* **FastAPI** is stateless with respect to business data: it validates/probes/transcodes files placed in the shared work
  volume, and ranks/aggregates data the API sends it. It never touches PostgreSQL.

Full details, sequence diagrams, data-ownership table and design decisions: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

## Folder structure

```
streamsphere/
├─ apps/
│  ├─ api/                    Express API + worker (TypeScript)
│  │  ├─ src/modules/         auth, catalog, media, playback, subscriptions, library, users, insights
│  │  ├─ src/lib/             config, db, storage (MinIO/local), queue, redis cache, entitlements, payment sandbox, email, audit, metrics
│  │  ├─ src/worker/          BullMQ worker + idempotent media processor
│  │  ├─ src/db/              SQL migrations, migration runner, seed
│  │  ├─ tests/               Vitest + Supertest integration tests
│  │  └─ openapi.yaml         OpenAPI 3 spec (served at /api/docs)
│  ├─ web/                    Next.js frontend (src/app, src/components, src/lib, e2e/ Playwright)
│  └─ analytics/              FastAPI media + recommendation service (app/, tests/, benchmarks/)
├─ sample-media/              Synthetic test clips (generated with FFmpeg) + pre-built renditions + an invalid file
├─ infra/                     nginx config, deploy/backup/restore scripts
├─ postman/                   Postman collection (generated from OpenAPI)
├─ docs/                      architecture, assessment mapping, deployment, runbooks, git workflow, evidence, screenshots
├─ .github/                   CI workflow, deploy template, PR template, CODEOWNERS
├─ docker-compose.yml         local stack     ·  docker-compose.prod.yml  production override
└─ .env.example
```

## Database design

23 tables in PostgreSQL with enums for every state machine, foreign keys, CHECK constraints, partial unique indexes
and a generated full-text `tsvector`. Highlights:

* `uq_active_job_per_asset` — **at most one QUEUED/RUNNING processing job per asset** (duplicate job protection in the DB).
* `uq_live_subscription` — at most one live subscription per user.
* `uq_episode_number` — unique (series, season, episode).
* `watch_progress.client_ts` — last-writer-wins progress sync; stale device updates are ignored.
* `content.version` — optimistic concurrency for editors.

```mermaid
erDiagram
  users ||--o{ refresh_tokens : has
  users ||--o{ subscriptions : holds
  plans ||--o{ subscriptions : defines
  subscriptions ||--o{ subscription_events : logs
  users ||--o{ payments : makes
  users ||--o{ devices : owns
  users ||--o{ playback_sessions : starts
  devices ||--o{ playback_sessions : runs
  content ||--o{ content : "series has episodes"
  categories ||--o{ content : groups
  content }o--o{ genres : "content_genres"
  content ||--o{ media_assets : has
  media_assets ||--o{ renditions : produces
  media_assets ||--o{ processing_jobs : processed_by
  media_assets ||--o{ playback_sessions : streamed_as
  users ||--o{ watch_progress : tracks
  users ||--o{ watch_history : records
  users ||--o{ favorites : saves
  users ||--o{ playlists : curates
  playlists ||--o{ playlist_items : contains
  users ||--o{ audit_logs : acts
```

Schema: [`apps/api/src/db/migrations/001_init.sql`](apps/api/src/db/migrations/001_init.sql). Migrations are forward-only,
checksummed and applied under an advisory lock ([`migrate.ts`](apps/api/src/db/migrate.ts)); editing an applied migration fails
loudly and CI blocks it.

## Quick start (Docker)

Prerequisites: Docker 24+ with Compose v2.

```bash
cp .env.example .env          # optional for local use – compose has safe local defaults
docker compose up -d --build  # postgres, redis, minio, mailpit, analytics, api (+migrations), worker, web
docker compose exec api node dist/db/seed.js   # demo data, accounts and sample media
```

| URL | What |
|---|---|
| http://localhost:3000 | StreamSphere web app |
| http://localhost:4000/api/docs | Swagger UI (OpenAPI) |
| http://localhost:4000/ready · /metrics | readiness (dependency checks) · Prometheus metrics |
| http://localhost:8000/docs | FastAPI service docs (internal token required for /v1) |
| http://localhost:9001 | MinIO console (minioadmin / minioadmin) |
| http://localhost:8025 | Mailpit (development emails) |

Stop: `docker compose down` (add `-v` to wipe volumes).

## Local development without Docker

Prerequisites: Node 22, Python 3.11+, PostgreSQL 16, Redis 7, FFmpeg (optional — a documented fallback exists).

```bash
npm install
pip install -r apps/analytics/requirements-dev.txt

# databases
createuser -s streamsphere; createdb -O streamsphere streamsphere; createdb -O streamsphere streamsphere_test
psql -c "alter user streamsphere password 'streamsphere'"

# apps/api/.env (local filesystem storage instead of MinIO)
cat > apps/api/.env <<'ENV'
DATABASE_URL=postgres://streamsphere:streamsphere@localhost:5432/streamsphere
STORAGE_DRIVER=local
STORAGE_LOCAL_ROOT=../../.data/storage
WORK_DIR=../../.data/work
CACHE_ENABLED=true
ENV

npm run db:migrate && npm run db:seed
(cd apps/analytics && MEDIA_WORK_DIR=../../.data/work uvicorn app.main:app --port 8000)   # terminal 1
npm run dev:api                                                                           # terminal 2
npm run dev:worker                                                                        # terminal 3
npm run dev:web                                                                           # terminal 4 -> http://localhost:3000
```

`WORK_DIR` (API/worker) and `MEDIA_WORK_DIR` (FastAPI) must point to the **same directory** — it is the shared scratch
volume where the worker stages files for processing.

## Demo accounts

| Role | Email | Password | Try this |
|---|---|---|---|
| Viewer — **Premium** (2 screens, 720p) | viewer@streamsphere.dev | `Viewer@123` | Continue watching, play premium, playlists |
| Viewer — Premium Family (4 screens) | family@streamsphere.dev | `Viewer@123` | Multi-device limits |
| Viewer — **Free** (1 screen, 360p) | free@streamsphere.dev | `Viewer@123` | Premium gate → sandbox upgrade |
| Viewer — **Expired** subscription | expired@streamsphere.dev | `Viewer@123` | Premium playback refused |
| Content Editor | editor@streamsphere.dev | `Editor@123` | Create/edit/publish titles |
| Media Operations Engineer | mediaops@streamsphere.dev | `MediaOps@123` | Upload media, jobs, retry |
| Subscription Support | support@streamsphere.dev | `Support@123` | Grant/extend/expire, revoke sessions |
| Administrator | admin@streamsphere.dev | `Admin@123` | Everything + users/roles, audit |

The login page has one-click buttons for each. 40 `syntheticN@streamsphere.dev` viewers exist only to generate synthetic watch history.

**5-minute demo of the capstone scenario:** sign in as *viewer* → play *Orbit of Ashes* → in another browser sign in as
*support* → Subscriptions → *Expire now* on viewer@ → the playing video stops within one request/heartbeat, and the old
URL (copy it from DevTools) returns `403 ENTITLEMENT_REQUIRED` / `PLAYBACK_SESSION_REVOKED`. Audit & system shows the
`playback.replay_blocked` SECURITY events.

## Testing

```bash
npm run test:api     # 80 Vitest + Supertest integration tests (needs PostgreSQL; uses database streamsphere_test)
npm run test:web     # 15 React Testing Library / unit tests
npm run test:py      # 28 pytest tests (FFmpeg tests auto-skip if FFmpeg is absent)
npm run test:e2e     # 5 Playwright journeys against a running stack (set CHROME_PATH to use a local Chrome)
python -m benchmarks.bench   # (in apps/analytics) recommendation latency + precision benchmark
```

Captured runs from this build are in [`docs/evidence/`](docs/evidence) (API coverage: 85.6 % statements; Python: 92 %).
What is covered — expired subscription, token replay, token expiry/tampering/cross-session use, concurrent device limits
(including a parallel race), device ownership, progress sync conflicts, failed uploads, invalid media, duplicate jobs,
retries, content permissions, RBAC matrix, refresh-token reuse detection, sandbox payment idempotency & webhooks,
recommendation fallback, OpenAPI ↔ routes consistency — is mapped in [docs/ASSESSMENT_MAPPING.md](docs/ASSESSMENT_MAPPING.md).

## API documentation

* **Swagger UI:** `http://localhost:4000/api/docs` · raw spec `GET /api/v1/openapi.json` · source [`apps/api/openapi.yaml`](apps/api/openapi.yaml)
* **Postman:** [`postman/StreamSphere.postman_collection.json`](postman/StreamSphere.postman_collection.json) — regenerate with `node scripts/generate-postman.mjs`.
  Run *Auth → POST /auth/login* first; it stores `{{accessToken}}`.
* The test `OpenAPI spec matches implemented routes` fails if any Express route is undocumented or any documented path does not exist.
* Response envelope `{data, meta?}`; errors `{error:{code,message,details?,requestId}}`; `X-Request-Id` on every response.

## Deployment (future)

Nothing has been deployed. Everything needed is prepared: production Dockerfiles (multi-stage, non-root, health checks),
`docker-compose.prod.yml` (only Nginx published, resource limits, log rotation), Nginx TLS reverse-proxy config,
`.env.example`, deploy/backup/restore scripts and a GitHub Actions deploy template with staging → production promotion.
Step-by-step guide incl. HTTPS, CDN/storage, secrets, monitoring and backup/restore: **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**.

## Implemented vs mocked integrations

| Integration | Status |
|---|---|
| PostgreSQL, Redis cache, BullMQ queue & schedules | **Real** |
| MinIO object storage | **Real** (S3 API). A `local` filesystem driver with the same interface is used by tests and Docker-less dev |
| FFmpeg transcoding, ffprobe metadata, thumbnails | **Real** when FFmpeg is installed (always in the Docker image). Fallback without FFmpeg: pure-Python MP4 metadata parser + **passthrough** renditions flagged `isPassthrough` / `transcoder: passthrough-fallback` in the API and UI — it is *not* presented as transcoding |
| Signed media URLs / CDN | **Real** HMAC-signed short-lived playback tokens validated by the API on every request. No third-party CDN; Nginx config marks protected media `no-store` and public artwork cacheable (CDN placeholder documented) |
| Payments | **Sandbox only** — deterministic sandbox methods (`success`, `decline`, `timeout`), idempotency keys, HMAC-signed webhooks. No real processor, no card data |
| Email | **Development only** — every email is written to `email_outbox` (visible in Admin → Audit) and delivered to Mailpit via SMTP when configured |
| Video content | Synthetic test clips generated with FFmpeg (`sample-media/`); all titles, people and artwork are fictional/procedural |

## Known limitations

* Streaming uses progressive MP4 renditions with HTTP Range requests (not HLS/DASH segments) and a manual quality selector; DRM is out of scope.
* Signed playback validation hits PostgreSQL on every Range request (deliberately, for instant revocation). At scale this would move to a short Redis-cached entitlement snapshot invalidated on subscription/session change.
* The auth rate limiter is in-memory (per instance); multi-instance deployments should use Nginx `limit_req` (configured) or Redis.
* Uploads are proxied through the API (validated & hashed in-stream). Direct-to-MinIO presigned uploads would reduce API load for very large files.
* Recommendations are a transparent heuristic (genre affinity + popularity + freshness), not a learned model.
* Client-side route guards are UX only; all authorisation is enforced by the API.
* Docker images could not be built inside the authoring sandbox (Docker Hub blocked); compose files were validated with `docker compose config`, and the production builds (API `dist`, Next.js standalone) were built and run locally. CI builds all three images.
* Git history: per instructions, no commits were made; the Git workflow is documented in [docs/GIT_WORKFLOW.md](docs/GIT_WORKFLOW.md).

## More documentation

* [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — services, data ownership, sequence diagrams, security model, design decisions
* [docs/ASSESSMENT_MAPPING.md](docs/ASSESSMENT_MAPPING.md) — how each of the 15 assessments is satisfied (code + tests + evidence)
* [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — production deployment, HTTPS, CDN, secrets, monitoring, backups
* [docs/INCIDENT_RUNBOOKS.md](docs/INCIDENT_RUNBOOKS.md) — failed transcoding, playback interruption, entitlement mismatch, latency, storage outage
* [docs/GIT_WORKFLOW.md](docs/GIT_WORKFLOW.md) — branching, protection rules, review checklist, migration discipline
* [apps/analytics/README.md](apps/analytics/README.md) — FastAPI service, algorithm, sample requests/responses, benchmark
* [CHANGELOG.md](CHANGELOG.md) — release notes
