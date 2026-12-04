# StreamSphere

**Project 14 - Video Content, Playback Entitlements & Subscription Platform**  
*A locally runnable OTT streaming platform with editorial workflows, media processing, subscriptions, and server-side playback authorization.*

[![CI](https://github.com/khushbu12121/streamsphere/actions/workflows/ci.yml/badge.svg)](https://github.com/khushbu12121/streamsphere/actions/workflows/ci.yml)

**Repository:** https://github.com/khushbu12121/streamsphere  
**Project type:** Full-stack media and entertainment / OTT platform  
**Status:** Local implementation complete; GitHub Actions CI passed on 4 December 2026; no deployment performed.

---

## 1. Project overview

StreamSphere is a full-stack over-the-top (OTT) video platform. It brings together a viewer-facing streaming experience, a role-aware content administration console, media ingestion and processing, subscription lifecycle management, and server-enforced playback entitlements.

The central security rule is simple: **a viewer must have a currently valid entitlement every time protected media is requested.** Playback authorization is not left to the browser. The API validates the signed playback token and the current session, user, device, content and subscription state when serving media, including HTTP Range requests. Revoked or expired access therefore cannot be recovered simply by reusing an old media URL.

The repository is designed to run locally with Docker Compose. External services such as real payment processing, production email delivery, DRM and a third-party CDN are intentionally outside the implemented scope; their boundaries are documented below.

## 2. Main capabilities

### Viewer experience

- Dark OTT-style home page with a featured hero and content rails.
- Browse movies and series by genre, category, tier and sort order.
- Debounced search across title, cast, director and synopsis.
- Title details with cast, genres, seasons, episodes and Free/Premium labels.
- Video player with play/pause, seeking, volume, quality selection, full-screen mode, keyboard controls and resume position.
- Playback token refresh and next-episode navigation.
- Continue watching, watch history, favourites (My List) and playlists.
- Account controls for profile, password, devices, active sessions and sign-out-everywhere.
- Subscription page with plan selection, sandbox checkout, cancellation/resume and payment/event history.

### Content administration

- Create and edit movies, series and episodes.
- Draft, publish, unpublish and archive lifecycle with business-rule validation.
- Optimistic concurrency using a content version number to prevent stale edits.
- Genre and category management.
- Poster and backdrop upload.
- Media asset inspection, renditions, thumbnails and processing-job history.
- Job board with status refresh, retry, cancellation and stuck-job recovery operations.
- User and role administration, playback-session revocation and subscription support actions.
- Analytics dashboards, audit log and development email outbox.

### Media operations

- Upload initiation, streamed file upload and completion workflow.
- File validation and checksum calculation.
- Background processing through a worker and BullMQ.
- FFmpeg/ffprobe metadata extraction, transcoding and thumbnail generation when FFmpeg is available.
- Retry limits and idempotent processing behavior.
- Local filesystem storage for tests and Docker-less development; S3-compatible object storage through RustFS in the Compose stack.

### Subscription and playback security

- Free, Premium and Premium Family plans.
- Subscription states including pending, active, cancelled-with-access-until-period-end and expired.
- Sandbox checkout with idempotency keys and signed, idempotent webhook handling.
- Renewal simulation, auto-renew/expiry sweep and subscription event history.
- Short-lived signed playback tokens bound to playback session, user, device and media asset.
- Server-side entitlement checks on every protected media request, including Range requests.
- Device ownership, device revocation, session expiry and session revocation.
- Concurrent-stream limits enforced with database locking to prevent parallel-request races.
- Plan-based playback quality limits and security/audit events.

## 3. Technology stack

| Layer | Technologies |
|---|---|
| Web application | Next.js 15.5.29 App Router, React 19, TypeScript, Tailwind CSS, TanStack Query, React Hook Form, Zod, Recharts |
| Core API | Node.js, Express 4, TypeScript, Zod, PostgreSQL client (`pg`), JWT and rotating refresh tokens |
| Media and analytics | Python 3.12, FastAPI, Pydantic, FFmpeg/ffprobe, pytest |
| Database | PostgreSQL 16 |
| Queue and cache | Redis 7, BullMQ |
| Object storage | RustFS (S3-compatible API; MinIO-compatible client integration) |
| Email in development | Mailpit over SMTP |
| Infrastructure | Docker, Docker Compose, Nginx configuration and GitHub Actions |
| Automated tests | Vitest, Supertest, React Testing Library, pytest and Playwright |

## 4. Architecture

```mermaid
flowchart LR
    B[Browser / Next.js UI] --> W[Next.js server and same-origin API rewrite]
    W --> A[Express API]
    A <--> P[(PostgreSQL)]
    A <--> R[(Redis / BullMQ)]
    A <--> S[(RustFS object storage)]
    R --> K[Background worker]
    K <--> S
    K <--> F[FastAPI media and recommendation service]
    A <--> F
    A --> M[Mailpit development SMTP]
```

**Service responsibilities**

- **Next.js web:** viewer experience, administration console and same-origin API routing.
- **Express API:** system of record for users, roles, catalog, subscriptions, entitlements, playback sessions, media metadata, jobs, playlists and audit events.
- **PostgreSQL:** durable business data, constraints, state transitions and transactional operations.
- **Redis/BullMQ:** cache, job queue and scheduled background work.
- **Worker:** consumes media jobs and runs maintenance tasks independently of the request-serving API.
- **FastAPI:** media probing/transcoding and recommendation/analytics calculations. It does not own business data in PostgreSQL.
- **RustFS:** S3-compatible object storage used by the local Compose deployment.
- **Mailpit:** captures development email for inspection without sending real customer email.

The API and worker share the same application codebase but run as separate processes. The worker and media service use a shared work volume for temporary processing files.

## 5. Data model

The PostgreSQL schema contains 23 tables and uses enums, foreign keys, CHECK constraints, partial unique indexes and a generated full-text search vector.

Important integrity mechanisms include:

- `uq_active_job_per_asset`: at most one queued/running processing job per asset.
- `uq_live_subscription`: at most one live subscription per user.
- `uq_episode_number`: unique episode number within a series and season.
- `content.version`: optimistic concurrency for editorial updates.
- `watch_progress.client_ts`: rejects stale progress updates from another device.
- Transactional updates and row locks for sensitive subscription and playback operations.

The initial schema is in `apps/api/src/db/migrations/001_init.sql`. Migrations are forward-only, checksummed and applied under an advisory lock. Applied migration files should not be edited; add a new numbered migration instead.

## 6. Roles and demo accounts

The seeded development data includes role-specific accounts for testing. These credentials are for local demonstrations only; never reuse them in a public or production environment.

| Role | Demo email | Demo password | Example activity |
|---|---|---|---|
| Premium viewer | `viewer@streamsphere.dev` | `Viewer@123` | Browse, playback, playlists and continue watching |
| Premium Family viewer | `family@streamsphere.dev` | `Viewer@123` | Multi-device streaming limits |
| Free viewer | `free@streamsphere.dev` | `Viewer@123` | Free content and sandbox upgrade path |
| Expired viewer | `expired@streamsphere.dev` | `Viewer@123` | Premium playback denial |
| Content editor | `editor@streamsphere.dev` | `Editor@123` | Create/edit/publish titles |
| Media operations | `mediaops@streamsphere.dev` | `MediaOps@123` | Upload media and operate jobs |
| Subscription support | `support@streamsphere.dev` | `Support@123` | Grant, extend or expire subscriptions |
| Administrator | `admin@streamsphere.dev` | `Admin@123` | Users, roles, audit and administration |

The login page also provides development one-click demo sign-in actions. Seeded synthetic viewer accounts are used to generate sample watch-history and recommendation data.

## 7. Quick start with Docker Compose

### Prerequisites

- Docker Desktop or Docker Engine with Docker Compose v2.
- Git.
- At least 8 GB RAM recommended for building and running the full stack.

### Start the application

From the repository root:

```powershell
Copy-Item .env.example .env
```

Review `.env` and keep the supplied development-only values for local use. Then run:

```powershell
docker compose up -d --build --wait
docker compose exec -T api node dist/db/seed.js
```

The seed command creates demo data and development accounts. Do not run the seed command against a database containing data you need to preserve; the seed script is intended for initial local setup.

### Local service URLs

| Service | Local URL / port | Purpose |
|---|---|---|
| StreamSphere web | http://localhost:3014 | Viewer and admin UI |
| Express API docs | http://localhost:4014/api/docs | Swagger/OpenAPI UI |
| Express API readiness | http://localhost:4014/ready | Readiness check |
| Express API metrics | http://localhost:4014/metrics | Prometheus metrics |
| FastAPI docs | http://localhost:8014/docs | Media/analytics service docs |
| RustFS S3 API | http://localhost:9010 | S3-compatible object API |
| RustFS console | http://localhost:9011 | Object-storage console |
| Mailpit | http://localhost:8026 | Development email inbox |
| PostgreSQL | localhost:5450 | Database host port |
| Redis | localhost:6391 | Cache/queue host port |

### Stop the stack

```powershell
docker compose down
```

This stops containers but preserves named volumes. **Do not use `docker compose down -v` unless you intentionally want to delete local database and object-storage volumes.**

## 8. Local development without Docker

Use Node.js 22 or newer, Python 3.12, PostgreSQL 16, Redis 7 and FFmpeg. Install the JavaScript dependencies from the repository root:

```powershell
npm ci
```

Create and activate a Python virtual environment, then install the analytics dependencies:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r apps/analytics/requirements-dev.txt
```

Configure the API environment with a local PostgreSQL database and local storage driver. Run migrations and seed development data only against a dedicated development database. Start the analytics service, API, worker and web app in separate terminals using the scripts listed in `package.json`.

The API/worker `WORK_DIR` and analytics `MEDIA_WORK_DIR` must point to the same shared directory for media processing.

## 9. Testing and verification

### Test suites

| Suite | Tool | Verified test count |
|---|---|---:|
| API integration | Vitest + Supertest | 80 |
| Web unit/component | Vitest + React Testing Library | 15 |
| Python service | pytest | 28 |
| Browser end-to-end | Playwright | 5 |
| **Total** | | **128** |

The latest successful GitHub Actions run on 4 December 2026 passed the frontend, backend API, Python, three Docker image builds, security job and Playwright end-to-end job. The run completed in approximately 4 minutes 40 seconds. See the repository Actions page for the run history.

### Useful commands

```powershell
# TypeScript checks for API and web
npm run typecheck

# Web tests and production build
npm run test:web
npm run build -w apps/web

# API tests (requires a dedicated streamsphere_test database)
npm run test:api

# API tests with V8 coverage and JUnit output
npm run test:coverage -w apps/api -- --reporter=default --reporter=junit --outputFile=api-junit.xml

# Python tests
Push-Location apps/analytics
python -m pytest
Pop-Location

# Browser E2E tests (requires the stack to be running)
npx playwright install chromium
npm run test:e2e -w apps/web
```

**API test database safety:** `apps/api/tests/global-setup.ts` drops and recreates the `public` schema of the database named in `TEST_DATABASE_URL`. It refuses to run unless the selected database name is exactly `streamsphere_test`. Never point `TEST_DATABASE_URL` at the main `streamsphere` database. For a local Windows host using the supplied Compose port mapping, the test URL uses `localhost:5450/streamsphere_test`; use the actual credentials from your local `.env` and never commit that file.

### Recommendation benchmark

A recorded benchmark run used 5,000 candidates, 200 history entries and 20 trials. The recorded p50 latency was 28.29 ms, p95 latency was 35.91 ms and precision@10 was 1.0 for that benchmark fixture. Results are in `docs/evidence/recommendation-benchmark.txt`; they are fixture-specific, not a general production-performance guarantee.

## 10. Continuous integration and Docker validation

The GitHub Actions workflow (`.github/workflows/ci.yml`) runs on pushes to `main`/`develop` and pull requests. It separates checks into jobs:

1. Frontend typecheck, unit tests and production build.
2. Backend API typecheck and integration tests with PostgreSQL and Redis; coverage and JUnit report artifact.
3. Python media/recommendation tests and benchmark.
4. Playwright end-to-end tests against a Docker Compose stack after the prerequisite jobs pass.
5. Docker build matrix for API, web and analytics images, plus Compose configuration validation.
6. Security checks including npm audit, pip-audit, Gitleaks and Trivy filesystem scanning.

**Security reporting policy:** the current workflow allows the known npm audit and Trivy dependency findings to be reported without blocking the rest of CI. This is a documented temporary policy, not a claim that those packages are vulnerability-free. Gitleaks and pip-audit remain blocking checks. The latest successful workflow run passed the configured security job, while npm/Trivy findings remain visible in the job logs for follow-up.

The separate `.github/workflows/deploy.yml` is a manually triggered deployment template. No deployment has been performed. A normal push to `main` runs CI, not the deployment workflow.

## 11. Implemented integrations and explicit boundaries

| Area | Implementation status |
|---|---|
| PostgreSQL, Redis, BullMQ | Real local services |
| S3-compatible object storage | RustFS in Compose; MinIO-compatible client integration |
| Media processing | FFmpeg/ffprobe in Docker; a documented passthrough fallback is used when FFmpeg is unavailable in supported development paths |
| Payments | Sandbox only; deterministic success/decline/timeout outcomes, idempotency and signed webhook handling; no real payment processor or card data |
| Email | Development outbox and Mailpit SMTP; no production email provider configured |
| CDN | No third-party CDN configured; protected media caching behavior is controlled by the API/proxy configuration |
| DRM | Not implemented |
| Video delivery | Progressive MP4 renditions with HTTP Range support; not HLS/DASH segmented streaming |
| Recommendations | Transparent heuristic using genre affinity, popularity and freshness; not a trained machine-learning model |
| Content | Fictional titles and synthetic test clips; no licensed production catalog |

## 12. Known limitations and follow-up work

- Video delivery uses progressive MP4 renditions, not HLS/DASH; DRM is outside the current scope.
- Playback authorization intentionally checks current entitlement on each protected media request. At larger scale, a carefully invalidated short-lived entitlement snapshot could reduce database load without weakening revocation guarantees.
- The rate limiter is in-memory per API instance; a multi-instance deployment should use a shared Redis-backed limiter or the configured Nginx controls.
- Uploads are proxied through the API and hashed while streaming. Direct-to-object-storage presigned uploads could reduce API bandwidth for large media files.
- Recommendations are heuristic and deterministic, rather than model-trained.
- Real payment processing, production email, CDN and production deployment configuration remain future integration work.
- npm and Trivy currently report known transitive dependency advisories in the lockfile, including MinIO/query-string/decode-uri-component and the nested PostCSS version brought by Next.js. These are visible under the current report-only CI policy and should be revisited when compatible upstream dependency updates are available.
- Three incident simulations currently have captured evidence: media/analytics processing failure and recovery, playback interruption/token expiry, and entitlement mismatch/subscription expiry. Two additional incident scenarios (latency and storage outage) are not represented as completed evidence.

## 13. Documentation and evidence

- `docs/ARCHITECTURE.md` - component responsibilities, data ownership, sequence diagrams and design decisions.
- `docs/ASSESSMENT_MAPPING.md` - mapping between assessment expectations, implementation files, tests and evidence.
- `docs/DEPLOYMENT.md` - future deployment, HTTPS, secrets, monitoring and backups.
- `docs/INCIDENT_RUNBOOKS.md` - incident response procedures.
- `docs/GIT_WORKFLOW.md` - branch, review and migration workflow.
- `docs/evidence/` - captured API, web, Python, E2E, benchmark and incident evidence.
- `docs/screenshots/` - application screenshots.
- `apps/api/openapi.yaml` and `postman/StreamSphere.postman_collection.json` - API contract and collection.

## 14. Repository

**GitHub:** https://github.com/khushbu12121/streamsphere  
**CI workflow:** https://github.com/khushbu12121/streamsphere/actions/workflows/ci.yml  
**Default branch:** `main`

StreamSphere is a locally runnable technical assessment project that demonstrates full-stack application design, transactional data modeling, background media processing, subscription lifecycle management, server-side playback authorization, automated testing and a multi-job CI pipeline.

## Final Assessment Progress — December 5, 2026

### Assessment 10 — Git Workflow

Status: **Completed**

- Protected main branch workflow configured.
- Pull request-based changes used instead of direct feature commits to main.
- Required CI checks used for pull request validation.
- Assessment 10 Git workflow documentation updated.
- Documentation workflow changes merged through PR #1.

### Assessment 15 — Incident Management

| Incident | Status | Verified outcome |
|---|---|---|
| Failed transcoding | Complete | Retry/failure handling and worker recovery verified |
| Playback interruption | Partial | Playback token expiry and interruption observed; automatic recovery proof remains pending |
| Entitlement mismatch | Partial | Expired subscription, revoked session and Premium Required UI verified; fresh HTTP 403 evidence remains pending |
| High CDN/API latency (API/Redis path) | Complete | API latency degradation and Redis cache fallback verified; CDN-specific load simulation was not performed |
| Media storage outage | Complete | RustFS outage detected with HTTP 503; readiness returned after storage recovery |

### Latest Reliability Improvements

**Redis cache timeout fallback**
- Added a 1,000 ms command timeout to the API cache Redis client.
- Verified catalog API availability while Redis was paused.
- Verified Redis restoration with PONG.
- API regression suite: 80 tests passed across 7 test files.
- Merged through PR #2.

**Object storage readiness**
- Updated MinioStorage.ping() to perform a fresh bucket availability check.
- Verified API readiness returned HTTP 503 during RustFS outage.
- Restored RustFS and verified API readiness returned ready.
- API regression suite: 80 tests passed across 7 test files.
- Merged through PR #3.

### Deployment Status

No production deployment was performed. The project was built, tested and verified locally using Docker Compose. Deployment-related configuration remains available in the repository for future use.

Detailed incident evidence is available under `docs/evidence/`.
