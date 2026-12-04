# Git & GitHub Workflow — StreamSphere (Assessment 10)

## 1. Repository

- Repository: https://github.com/khushbu12121/streamsphere
- Visibility: Public
- Default branch: `main`
- Version control: Git and GitHub
- CI: GitHub Actions (`.github/workflows/ci.yml`)
- Deployment workflow: `.github/workflows/deploy.yml` (manual template; production deployment has not been performed)

## 2. Branching Strategy

The current repository uses `main` as its default and protected branch.

Development work should use short-lived branches created from the latest `main`:

- `feat/<scope>-<description>` — new features
- `fix/<scope>-<description>` — bug fixes
- `docs/<description>` — documentation changes
- `chore/<description>` — maintenance and dependency updates
- `db/<number>-<description>` — database migration changes

Changes are submitted through Pull Requests rather than being pushed directly to `main`.

Use descriptive commit messages, preferably Conventional Commits:

- `feat(playback): enforce entitlement checks`
- `fix(catalog): correct content update validation`
- `docs(git): document protected branch workflow`
- `chore(deps): update vulnerable dependencies`

## 3. Main Branch Protection

An active GitHub ruleset named **Protect main branch** has been created.

Target: repository default branch (`main`).

Configured protections:

- Pull Request required before merging.
- Required approving reviews: 0 (solo-maintainer configuration).
- Force pushes blocked.
- Branch deletions restricted.
- Required GitHub Actions status checks configured for the CI workflow.
- Bypass list is empty.

The zero-approval configuration is intentional because this repository is currently maintained by one contributor. It does not represent an independent peer review.

## 4. Required CI Checks

The GitHub Actions workflow validates the following areas:

- Frontend checks: type checking, unit tests and production build.
- Backend API integration tests with PostgreSQL and Redis.
- Python media and recommendation tests.
- Playwright end-to-end tests.
- Security checks: npm audit, pip-audit, Gitleaks and Trivy.
- Docker image builds for API, Web and Analytics.
- Docker Compose configuration validation.

A Pull Request must satisfy the configured required status checks before it can be merged.

## 5. Code Ownership and Media Security Review

The repository contains `.github/CODEOWNERS` and `.github/pull_request_template.md`.

The Pull Request review checklist should cover:

- Entitlement validation during playback session creation.
- Subscription and session validation during heartbeat requests.
- Authorization on every protected media request, including HTTP Range requests.
- Short-lived playback tokens bound to the correct session, user, device and asset.
- Upload file validation and media-processing safety.
- No real credentials, private user data or unauthorized media files in commits.
- API documentation updated whenever public API contracts change.

Code Owner approval is not currently enforced by the branch ruleset.

## 6. Database Migration Discipline

All database schema changes must use a new numbered migration:

`apps/api/src/db/migrations/NNN_description.sql`

Existing applied migrations must not be modified or deleted.

The migration runner uses checksums and an advisory lock. GitHub Actions also checks for modification or deletion of existing migrations.

Schema changes should be backward-compatible wherever possible. Destructive changes should follow an expand-and-contract approach.

## 7. Media Processing Change Discipline

Changes to media processing, rendition generation, FFmpeg arguments or job handling should include:

- Updated relevant Python or API tests.
- Clear retry and failure behaviour.
- Updated documentation where behaviour changes.
- A reprocessing plan for existing media when generated outputs change.
- Appropriate release notes in `CHANGELOG.md`.

## 8. Pull Request Workflow

1. Start from the latest `main`.
2. Create a descriptive working branch.
3. Make the required changes and run relevant tests.
4. Update API documentation, migrations and release notes when applicable.
5. Review the diff for secrets, generated files and accidental media data.
6. Push the working branch to GitHub.
7. Open a Pull Request targeting `main`.
8. Review the CI status checks and resolve failures.
9. Merge only after the required checks pass.

## 9. Release and Deployment

Release notes are maintained in `CHANGELOG.md`.

Production deployment has not been performed for this assessment.

The repository includes production Dockerfiles, Compose configuration, Nginx configuration, backup and restore scripts, and a manually triggered deployment workflow template.

The deployment workflow requires properly configured environments and secrets before it can be used. No live staging or production deployment is claimed.

## 10. Assessment Evidence

Evidence for this workflow includes:

- Public GitHub repository and commit history.
- Active `Protect main branch` ruleset.
- `.github/CODEOWNERS`.
- `.github/pull_request_template.md`.
- `.github/workflows/ci.yml`.
- Migration immutability validation in CI.
- `CHANGELOG.md`.
- Pull Request and its CI results (to be recorded after the assessment workflow PR is completed).