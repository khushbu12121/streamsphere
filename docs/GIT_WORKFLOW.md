# Git & GitHub workflow (Assessment 10)

> Per the project instructions, this build created **no commits, branches or remotes**. This document defines the workflow
> the repository is set up for (templates and CI already included).

## Branching
* `main` — production releases only; tagged `vX.Y.Z`.
* `develop` — integration branch, deployed to staging.
* Short-lived branches from `develop`: `feat/<scope>-<desc>`, `fix/<scope>-<desc>`, `chore/…`, `db/<NNN>-<desc>` for schema work,
  `hotfix/…` from `main` (merged back into both).
* Conventional Commits (`feat(playback): enforce device ownership on heartbeat`) to generate release notes.

## Branch protection (configure in GitHub → Settings → Branches)
For `main` and `develop`:
- Require a pull request; **≥ 1 approval** (`main`: 2), dismiss stale approvals, require review from **Code Owners**.
- Required status checks: `Frontend checks`, `Backend API tests`, `Python media/recommendation service tests`, `Docker build validation`, `Security checks` (+ `Playwright end-to-end` on `main`).
- Require branches up to date, linear history (squash merge), signed commits recommended, no force pushes, no deletions.
- Restrict who can push to `main` to the release managers; deployments to `production` require Environment approval.

## Code owners & media security review
`.github/CODEOWNERS` routes changes to playback (`modules/playback.ts`), entitlements, media upload and migrations to the
media-security / backend leads. The PR template contains the **media security checklist**:
entitlement checked on session creation, heartbeat **and** every stream request; short-lived tokens; no public exposure of protected
media; upload validation not weakened; no secrets/real media/personal data committed.

## Schema & processing change discipline
* Every schema change is a **new** file `apps/api/src/db/migrations/NNN_description.sql`; applied files are immutable.
  The runner stores a SHA-256 per migration and refuses to start if an applied file changed; CI fails if a PR modifies/deletes an existing migration.
* Migrations must be backward compatible with the running release (expand/contract). Destructive steps ship one release later.
* Processing changes (rendition ladder in `worker/processor.ts`, FFmpeg flags in `analytics/app/media.py`) require: updated pytest cases,
  a note in the release notes, and a re-process plan (`POST /media/assets/:id/reprocess`) for existing assets if output changes.
* API changes update `openapi.yaml` in the same PR — enforced by the route/spec consistency test — and regenerate the Postman collection.

## Release process
1. Merge features to `develop` → staging deploy (`deploy.yml`, environment `staging`), smoke + E2E.
2. Open `release/vX.Y.Z` → update `CHANGELOG.md` → PR to `main`.
3. Tag `vX.Y.Z` on merge → `deploy.yml` with `production` (manual approval) → post-deploy checks (`/ready`, smoke).
