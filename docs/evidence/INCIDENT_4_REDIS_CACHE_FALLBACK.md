# Incident 4 — Redis Cache Timeout and API Resilience

Date: 2026-12-05
Branch: fix/redis-cache-timeout-fallback

## Problem
Redis cache commands could remain pending during a Redis interruption,
causing catalog API requests to time out instead of falling back to the database.

## Resolution
Updated apps/api/src/lib/redis.ts to configure:
commandTimeout: 1000

The existing cached() implementation treats cache read failures as cache
misses and loads the value through the normal data-loading function.

## Verification Evidence

- API TypeScript typecheck: passed
- API Docker image rebuild: successful
- Redis interruption: Redis container paused using docker compose pause redis
- Catalog endpoint: GET /api/v1/catalog/home
- HTTP response: 200
- Response time during Redis pause: 1.19 seconds
- Response size: 60,157 bytes
- Redis restored using docker compose unpause redis
- Redis health after restoration: PONG
- API automated tests: 7 test files passed, 80 tests passed

## Safety
The test used a temporary Redis pause/unpause. No database volumes were
removed, and the main streamsphere database was not reset.

## Deployment
No production deployment performed.
