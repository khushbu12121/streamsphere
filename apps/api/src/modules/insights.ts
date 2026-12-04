import { Router } from 'express';
import { z } from 'zod';
import { one, pool, query } from '../lib/db.js';
import { ah, ok, pageMeta, pageQuery, parse } from '../lib/http.js';
import { optionalAuth, requireAuth, requirePermission } from '../middleware/auth.js';
import { callMediaService } from '../lib/mediaService.js';
import { config } from '../lib/config.js';
import { cached, getRedis } from '../lib/redis.js';
import { storage } from '../lib/storage.js';
import { logger } from '../lib/logger.js';
import { runSubscriptionSweep } from './subscriptions.js';
import { recoverStuckJobs } from '../worker/processor.js';
import { enqueueProcessing } from '../lib/queue.js';
import { mapContent } from './catalog.js';
import { audit } from '../lib/audit.js';

export const recommendationsRouter = Router();
export const adminInsightsRouter = Router();

async function candidates() {
  return query(`
    SELECT c.id, c.title, c.slug, c.type, c.tier, c.poster_url, c.backdrop_url, c.release_year, c.synopsis, c.maturity_rating, c.duration_sec, c.published_at, c.status, c.asset_id,
      COALESCE(array_agg(DISTINCT g.slug) FILTER (WHERE g.slug IS NOT NULL), '{}') AS genre_slugs,
      COALESCE((SELECT json_agg(json_build_object('id', g2.id, 'name', g2.name, 'slug', g2.slug)) FROM content_genres cg2 JOIN genres g2 ON g2.id=cg2.genre_id WHERE cg2.content_id=c.id), '[]') AS genres,
      (SELECT COUNT(DISTINCT h.user_id) FROM watch_history h JOIN content e ON e.id=h.content_id WHERE COALESCE(e.parent_id, e.id)=c.id AND h.last_at > now() - interval '30 days')::int AS popularity
    FROM content c LEFT JOIN content_genres cg ON cg.content_id=c.id LEFT JOIN genres g ON g.id=cg.genre_id
    WHERE c.status='PUBLISHED' AND c.type IN ('MOVIE','SERIES') GROUP BY c.id`);
}

recommendationsRouter.get('/', optionalAuth, ah(async (req, res) => {
  const limit = parse(z.coerce.number().int().min(1).max(30).default(12), req.query.limit);
  const userId = req.user?.id ?? null;
  const data = await cached(`reco:${userId ?? 'anon'}:${limit}`, 120, async () => {
    const cands = await candidates();
    const history = userId ? await query(`
      SELECT COALESCE(c.parent_id, c.id) AS content_id, SUM(h.watched_sec)::int AS watched_sec, MAX(h.last_at) AS last_watched_at
      FROM watch_history h JOIN content c ON c.id=h.content_id WHERE h.user_id=$1 GROUP BY 1 ORDER BY 3 DESC LIMIT 200`, [userId]) : [];
    const byId = new Map(cands.map((c: any) => [c.id, c]));
    try {
      const r = await callMediaService<{ strategy: string; items: { content_id: string; score: number; reasons: string[] }[] }>('/v1/recommendations', {
        user_id: userId,
        limit,
        history: history.map((h: any) => ({ content_id: h.content_id, genres: byId.get(h.content_id)?.genre_slugs ?? [], watched_sec: h.watched_sec, last_watched_at: new Date(h.last_watched_at).toISOString() })),
        candidates: cands.map((c: any) => ({ content_id: c.id, genres: c.genre_slugs, popularity: c.popularity, published_at: c.published_at ? new Date(c.published_at).toISOString() : null })),
      }, config.ANALYTICS_TIMEOUT_MS);
      return { strategy: r.strategy, source: 'analytics-service', items: r.items.filter((i) => byId.has(i.content_id)).map((i) => ({ ...mapContent(byId.get(i.content_id)), score: i.score, reasons: i.reasons })) };
    } catch (err: any) {
      // Safe fallback: the API keeps serving popular titles if the analytics service is slow or down.
      logger.warn({ err: err.message }, 'recommendation service unavailable, using popularity fallback');
      const items = [...cands].sort((a: any, b: any) => b.popularity - a.popularity).slice(0, limit);
      return { strategy: 'popularity', source: 'api-fallback', items: items.map((c: any) => ({ ...mapContent(c), score: c.popularity, reasons: ['Popular on StreamSphere'] })) };
    }
  });
  ok(res, data);
}));

adminInsightsRouter.use(requireAuth);

adminInsightsRouter.get('/analytics/overview', requirePermission('analytics:read'), ah(async (req, res) => {
  const days = parse(z.coerce.number().int().min(1).max(365).default(30), req.query.days);
  const data = await cached(`analytics:overview:${days}`, 60, async () => {
    const [kpis, revenue, plans, jobs, events] = await Promise.all([
      one(`SELECT
          (SELECT COUNT(*) FROM users)::int AS total_users,
          (SELECT COUNT(DISTINCT user_id) FROM subscriptions WHERE status IN ('ACTIVE','CANCELLED') AND current_period_end > now())::int AS paying_subscribers,
          (SELECT COUNT(*) FROM playback_sessions WHERE status='ACTIVE' AND last_heartbeat_at > now() - interval '2 minutes')::int AS live_sessions,
          (SELECT COUNT(*) FROM content WHERE status='PUBLISHED' AND type<>'EPISODE')::int AS published_titles`),
      query(`SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, SUM(amount_cents)::int AS cents FROM payments WHERE status='SUCCEEDED' AND created_at > now() - ($1 || ' days')::interval GROUP BY 1 ORDER BY 1`, [String(days)]),
      query(`SELECT p.name, COUNT(s.id)::int AS subscribers FROM plans p LEFT JOIN subscriptions s ON s.plan_id=p.id AND s.status IN ('ACTIVE','CANCELLED') AND s.current_period_end > now() WHERE p.price_cents > 0 GROUP BY p.id ORDER BY p.sort_order`),
      query(`SELECT status, COUNT(*)::int AS count FROM processing_jobs GROUP BY status`),
      query(`SELECT h.user_id, COALESCE(c.parent_id, c.id) AS content_id, h.watched_sec, h.last_at, COALESCE(c.duration_sec, 0) AS duration_sec,
               COALESCE(array_agg(g.slug) FILTER (WHERE g.slug IS NOT NULL), '{}') AS genres
             FROM watch_history h JOIN content c ON c.id=h.content_id
             LEFT JOIN content_genres cg ON cg.content_id=COALESCE(c.parent_id, c.id) LEFT JOIN genres g ON g.id=cg.genre_id
             WHERE h.last_at > now() - ($1 || ' days')::interval GROUP BY h.id, c.id LIMIT 50000`, [String(days)]),
    ]);
    let viewing: any = null; let degraded = false;
    try {
      viewing = await callMediaService('/v1/analytics/summary', {
        window_days: days,
        events: events.map((e: any) => ({ user_id: e.user_id, content_id: e.content_id, watched_sec: e.watched_sec, duration_sec: e.duration_sec, genres: e.genres, watched_at: new Date(e.last_at).toISOString() })),
      }, config.ANALYTICS_TIMEOUT_MS * 2);
      const titles = new Map((await query(`SELECT id, title, poster_url FROM content WHERE id = ANY($1::uuid[])`, [viewing.top_content.map((t: any) => t.content_id)])).map((r: any) => [r.id, r]));
      viewing.top_content = viewing.top_content.map((t: any) => ({ ...t, title: titles.get(t.content_id)?.title ?? 'Unknown', poster_url: titles.get(t.content_id)?.poster_url }));
    } catch (err: any) {
      degraded = true;
      logger.warn({ err: err.message }, 'analytics service unavailable');
    }
    return { windowDays: days, kpis, revenue, plans, jobs: Object.fromEntries(jobs.map((j: any) => [j.status, j.count])), viewing, degraded };
  });
  ok(res, data);
}));

adminInsightsRouter.get('/audit', requirePermission('audit:read'), ah(async (req, res) => {
  const q = parse(pageQuery.extend({ action: z.string().max(80).optional(), severity: z.enum(['INFO', 'WARN', 'SECURITY']).optional() }), req.query);
  const params: unknown[] = []; const where: string[] = [];
  if (q.action) { params.push(`${q.action}%`); where.push(`a.action LIKE $${params.length}`); }
  if (q.severity) { params.push(q.severity); where.push(`a.severity=$${params.length}`); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows, count] = await Promise.all([
    query(`SELECT a.id, a.action, a.entity_type AS "entityType", a.entity_id AS "entityId", a.severity, a.ip, a.request_id AS "requestId", a.details, a.created_at AS "createdAt", u.email AS "actorEmail"
           FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id ${w} ORDER BY a.created_at DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`, params),
    one(`SELECT COUNT(*)::int n FROM audit_logs a ${w}`, params),
  ]);
  ok(res, rows, pageMeta(q.page, q.pageSize, count!.n));
}));

adminInsightsRouter.get('/emails', requirePermission('users:read'), ah(async (req, res) => {
  const q = parse(pageQuery, req.query);
  const rows = await query(`SELECT id, to_email AS "to", template, subject, body, status, error, created_at AS "createdAt" FROM email_outbox ORDER BY created_at DESC LIMIT $1 OFFSET $2`, [q.pageSize, (q.page - 1) * q.pageSize]);
  const count = await one(`SELECT COUNT(*)::int n FROM email_outbox`);
  ok(res, rows, pageMeta(q.page, q.pageSize, count!.n));
}));

adminInsightsRouter.post('/maintenance/sweep', requirePermission('subscriptions:manage'), ah(async (req, res) => {
  const summary = await runSubscriptionSweep();
  await audit({ actorId: req.user!.id, action: 'maintenance.sweep', entityType: 'system', details: summary, req });
  ok(res, summary);
}));

adminInsightsRouter.post('/maintenance/recover-jobs', requirePermission('jobs:manage'), ah(async (req, res) => {
  const minutes = parse(z.coerce.number().int().min(0).max(1440).default(30), req.body?.olderThanMinutes);
  const recovered = await recoverStuckJobs(minutes);
  for (const j of recovered) await enqueueProcessing(j.id, j.attempts + 100);
  await audit({ actorId: req.user!.id, action: 'maintenance.recover_jobs', entityType: 'system', details: { count: recovered.length }, req });
  ok(res, { recovered: recovered.length });
}));

/** Dependency status for operators (used by incident runbooks). */
export async function dependencyStatus() {
  const check = async (fn: () => Promise<unknown>) => {
    const t = Date.now();
    try { await Promise.race([fn(), new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 2000))]); return { ok: true, latencyMs: Date.now() - t }; }
    catch (e: any) { return { ok: false, latencyMs: Date.now() - t, error: e.message }; }
  };
  const [database, redis, storageS, mediaService] = await Promise.all([
    check(() => pool.query('SELECT 1')),
    check(async () => { const r = getRedis(); if (!r) return 'disabled'; await r.ping(); }),
    check(() => storage.ping()),
    check(async () => { const r = await fetch(`${config.MEDIA_SERVICE_URL}/health`); if (!r.ok) throw new Error(`status ${r.status}`); }),
  ]);
  return { database, redis, storage: storageS, mediaService };
}

adminInsightsRouter.get('/system/status', requirePermission('analytics:read'), ah(async (_req, res) => {
  const [deps, queue] = await Promise.all([
    dependencyStatus(),
    query(`SELECT status, COUNT(*)::int AS count, MIN(created_at) AS oldest FROM processing_jobs WHERE status IN ('QUEUED','RUNNING','FAILED') GROUP BY status`),
  ]);
  ok(res, { dependencies: deps, jobs: queue, storageDriver: config.STORAGE_DRIVER, queueMode: config.QUEUE_MODE, time: new Date().toISOString() });
}));
