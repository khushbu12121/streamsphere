## What & why

## How was it tested
- [ ] `npm run test:api` / `npm run test:web` / `npm run test:py` pass locally
- [ ] Added/updated tests for success, invalid input, authorization and a failure path

## Media security review (required for playback, entitlement, upload or storage changes)
- [ ] Entitlement is still checked server-side on session creation, heartbeat **and** every stream request
- [ ] Playback tokens stay short-lived; no protected media is exposed via public URLs or caches
- [ ] Upload validation (type, size, magic bytes) unchanged or strengthened
- [ ] No secrets, real media or personal data committed

## Database
- [ ] Schema change is a **new** numbered migration (applied migrations are never edited)
- [ ] Migration is backward compatible with the currently deployed API, or a rollout plan is noted below

## Release notes entry
