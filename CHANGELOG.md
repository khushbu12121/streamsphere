# Release notes

## v1.0.0 — 2026-12-03 (initial release candidate, not deployed)
### Added
- Viewer web app: home rails, browse/search, title & episode pages, protected player with resume, heartbeats and token refresh, My List, playlists, history, account & devices, subscription management.
- Admin console: content CRUD with optimistic concurrency, taxonomy, media upload & asset detail, processing job board, subscriber support tools, playback sessions, users & roles, analytics, audit & email outbox.
- Playback security: entitlement checks, 5-minute HMAC playback tokens bound to session/user/device/asset, per-request validation, concurrent stream limits, device ownership/revocation, quality caps, SECURITY audit events.
- Subscriptions: Free / Premium / Premium Family, sandbox checkout with idempotency keys, signed idempotent webhooks, cancel/resume/renew, scheduled auto-renew & expiry sweep, history, emails.
- Media pipeline: validated uploads to MinIO, BullMQ worker, FastAPI validation/probe/thumbnail/FFmpeg renditions (720p, 360p), passthrough fallback, retry-safe jobs with recovery.
- Recommendations & viewing analytics service (FastAPI) with popularity fallback.
- Docker Compose (dev + prod override), Nginx TLS config, CI workflow, deploy template, backup/restore scripts, OpenAPI + Postman.

### Database
- `001_init.sql` — initial schema (23 tables).

### Known limitations
- See README → Known limitations.
