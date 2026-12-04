import { Router, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config } from '../lib/config.js';
import { one, pool, query, tx } from '../lib/db.js';
import { ah, ok, pageMeta, pageQuery, parse, uuid } from '../lib/http.js';
import { AppError, conflict, forbidden, notFound, unauthorized, unprocessable } from '../lib/errors.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { canWatch, getEntitlement } from '../lib/entitlements.js';
import { storage } from '../lib/storage.js';
import { mapContent } from './catalog.js';

export const playbackRouter = Router();
export const streamRouter = Router();
export const adminPlaybackRouter = Router();

const HEARTBEAT_INTERVAL_SEC = 30;
const QUALITY_ORDER = ['240p', '360p', '480p', '720p', '1080p'];

interface PlaybackClaims { sid: string; sub: string; aid: string; did: string }

export function signPlaybackToken(c: PlaybackClaims, ttlSec = config.PLAYBACK_TOKEN_TTL_SEC) {
  return jwt.sign(c, config.PLAYBACK_TOKEN_SECRET, { expiresIn: ttlSec, audience: 'playback', issuer: 'streamsphere' });
}

function buildPlayback(session: any, renditions: any[], maxQuality: string) {
  const token = signPlaybackToken({ sid: session.id, sub: session.user_id, aid: session.asset_id, did: session.device_id });
  const allowed = renditions.filter((r) => QUALITY_ORDER.indexOf(r.label) <= QUALITY_ORDER.indexOf(maxQuality));
  return {
    token,
    tokenExpiresAt: new Date(Date.now() + config.PLAYBACK_TOKEN_TTL_SEC * 1000).toISOString(),
    sessionExpiresAt: session.expires_at,
    heartbeatIntervalSec: HEARTBEAT_INTERVAL_SEC,
    renditions: allowed.map((r) => ({ label: r.label, width: r.width, height: r.height, url: `/api/v1/playback/stream/${session.id}/${r.label}?token=${encodeURIComponent(token)}` })),
  };
}

async function denied(req: Request, action: string, details: Record<string, unknown>, err: AppError, sessionId?: string) {
  await audit({ actorId: req.user?.id ?? (details.userId as string) ?? null, action, entityType: 'playback_session', entityId: sessionId ?? null, severity: 'SECURITY', details: { ...details, code: err.code }, req });
  throw err;
}

// ---------------- Authorize playback ----------------
const deviceKey = z.string().min(8).max(128).regex(/^[A-Za-z0-9_-]+$/);

playbackRouter.use(requireAuth);

playbackRouter.post('/sessions', ah(async (req, res) => {
  const body = parse(z.object({ contentId: z.string().uuid(), deviceId: deviceKey, deviceName: z.string().max(80).optional() }), req.body);
  const user = req.user!;
  const content = await one(`SELECT c.*, p.status AS parent_status FROM content c LEFT JOIN content p ON p.id=c.parent_id WHERE c.id=$1`, [body.contentId]);
  if (!content || content.status !== 'PUBLISHED' || (content.parent_id && content.parent_status !== 'PUBLISHED')) throw notFound('Content');
  if (content.type === 'SERIES') throw unprocessable('Choose an episode to play', 'NOT_PLAYABLE');
  const asset = content.asset_id ? await one(`SELECT * FROM media_assets WHERE id=$1 AND status='READY'`, [content.asset_id]) : null;
  if (!asset) throw unprocessable('This title has no playable media yet', 'MEDIA_NOT_READY');

  const ent = await getEntitlement(user.id);
  if (!canWatch(ent, content.tier)) {
    await denied(req, 'playback.entitlement_denied', { contentId: content.id, tier: content.tier, plan: ent.planCode }, forbidden('A Premium subscription is required to watch this title', 'ENTITLEMENT_REQUIRED'));
  }

  const result = await tx(async (c) => {
    // Serialize session creation per user so parallel requests cannot exceed the stream limit.
    await c.query(`SELECT 1 FROM users WHERE id=$1 FOR UPDATE`, [user.id]);
    const device = (await c.query(
      `INSERT INTO devices (user_id, device_key, name, user_agent) VALUES ($1,$2,COALESCE($3,'Web browser'),$4)
       ON CONFLICT (user_id, device_key) DO UPDATE SET last_seen_at=now(), name=COALESCE($3, devices.name) RETURNING *`,
      [user.id, body.deviceId, body.deviceName ?? null, req.headers['user-agent']?.slice(0, 200) ?? null],
    )).rows[0];
    if (device.revoked_at) throw forbidden('This device has been signed out of playback', 'DEVICE_REVOKED');

    // One stream per device: starting a new title on the same device replaces the old session.
    await c.query(`UPDATE playback_sessions SET status='ENDED', ended_at=now(), revoke_reason='REPLACED_ON_DEVICE' WHERE device_id=$1 AND status='ACTIVE'`, [device.id]);
    const active = (await c.query(
      `SELECT s.id, s.last_heartbeat_at, d.name AS device_name, ct.title FROM playback_sessions s JOIN devices d ON d.id=s.device_id JOIN content ct ON ct.id=s.content_id
       WHERE s.user_id=$1 AND s.status='ACTIVE' AND s.expires_at > now() AND s.last_heartbeat_at > now() - ($2 || ' seconds')::interval`,
      [user.id, String(config.PLAYBACK_IDLE_TIMEOUT_SEC)],
    )).rows;
    if (active.length >= ent.maxStreams) {
      return { limit: true as const, active };
    }
    const session = (await c.query(
      `INSERT INTO playback_sessions (user_id, device_id, content_id, asset_id, subscription_id, expires_at, ip)
       VALUES ($1,$2,$3,$4,$5, now() + ($6 || ' hours')::interval, $7) RETURNING *`,
      [user.id, device.id, content.id, asset.id, ent.subscriptionId, String(config.PLAYBACK_SESSION_MAX_HOURS), req.ip ?? null],
    )).rows[0];
    await c.query(`INSERT INTO watch_history (user_id, content_id, session_id) VALUES ($1,$2,$3)`, [user.id, content.id, session.id]);
    await audit({ actorId: user.id, action: 'playback.session_started', entityType: 'playback_session', entityId: session.id, details: { contentId: content.id, deviceId: device.id, plan: ent.planCode }, req }, c);
    return { limit: false as const, session };
  });

  if (result.limit) {
    await denied(req, 'playback.concurrency_limit', { maxStreams: ent.maxStreams, active: result.active.length },
      conflict(`Your ${ent.planName} plan allows ${ent.maxStreams} simultaneous stream${ent.maxStreams > 1 ? 's' : ''}. Stop playback on another device to continue.`, 'CONCURRENT_STREAM_LIMIT', {
        maxStreams: ent.maxStreams,
        activeSessions: result.active.map((a: any) => ({ id: a.id, deviceName: a.device_name, title: a.title, lastHeartbeatAt: a.last_heartbeat_at })),
      }));
  }
  const session = result.session!;
  const [renditions, progress] = await Promise.all([
    query(`SELECT label, width, height FROM renditions WHERE asset_id=$1 ORDER BY height DESC`, [asset.id]),
    one(`SELECT position_sec, completed FROM watch_progress WHERE user_id=$1 AND content_id=$2`, [user.id, content.id]),
  ]);
  ok(res, {
    sessionId: session.id,
    content: { id: content.id, title: content.title, type: content.type, tier: content.tier, durationSec: content.duration_sec, parentId: content.parent_id },
    resumePositionSec: progress && !progress.completed ? Number(progress.position_sec) : 0,
    ...buildPlayback(session, renditions, ent.maxQuality),
  }, undefined, 201);
}));

// ---------------- Heartbeat: progress sync + token refresh + live entitlement check ----------------
const progressBody = z.object({
  positionSec: z.number().min(0).max(86400),
  durationSec: z.number().min(0).max(86400),
  clientTs: z.string().datetime(),
});

async function upsertProgress(db: any, userId: string, contentId: string, p: z.infer<typeof progressBody>, deviceId: string | null) {
  const completed = p.durationSec > 0 && p.positionSec >= p.durationSec * 0.95;
  // Last-writer-wins by client timestamp: a delayed/stale update from another device never rewinds progress.
  const r = await db.query(
    `INSERT INTO watch_progress (user_id, content_id, position_sec, duration_sec, completed, client_ts, device_id, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7, now())
     ON CONFLICT (user_id, content_id) DO UPDATE SET position_sec=EXCLUDED.position_sec, duration_sec=EXCLUDED.duration_sec,
       completed=EXCLUDED.completed, client_ts=EXCLUDED.client_ts, device_id=EXCLUDED.device_id, updated_at=now()
     WHERE watch_progress.client_ts <= EXCLUDED.client_ts
     RETURNING position_sec, completed, client_ts`,
    [userId, contentId, p.positionSec, p.durationSec, completed, p.clientTs, deviceId],
  );
  const applied = (r.rowCount ?? 0) > 0;
  const current = applied ? r.rows[0] : (await db.query(`SELECT position_sec, completed, client_ts FROM watch_progress WHERE user_id=$1 AND content_id=$2`, [userId, contentId])).rows[0];
  return { applied, positionSec: Number(current.position_sec), completed: current.completed, clientTs: current.client_ts };
}

playbackRouter.post('/sessions/:id/heartbeat', ah(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const body = parse(progressBody.extend({ deviceId: deviceKey, playing: z.boolean().default(true) }), req.body);
  const user = req.user!;
  const s = await one(`SELECT s.*, d.device_key, d.revoked_at AS device_revoked, c.tier, c.status AS content_status FROM playback_sessions s JOIN devices d ON d.id=s.device_id JOIN content c ON c.id=s.content_id WHERE s.id=$1`, [id]);
  if (!s || s.user_id !== user.id) throw notFound('Playback session');
  if (s.device_key !== body.deviceId || s.device_revoked) {
    await denied(req, 'playback.device_mismatch', { sessionId: id }, forbidden('This playback session belongs to a different device', 'DEVICE_MISMATCH'), id);
  }
  if (s.status !== 'ACTIVE' || new Date(s.expires_at) < new Date()) {
    throw new AppError(403, 'SESSION_NOT_ACTIVE', `Playback session is ${s.status === 'ACTIVE' ? 'expired' : s.status.toLowerCase()}`, { reason: s.revoke_reason });
  }
  const ent = await getEntitlement(user.id);
  if (s.content_status !== 'PUBLISHED' || !canWatch(ent, s.tier)) {
    await pool.query(`UPDATE playback_sessions SET status='REVOKED', revoke_reason=$2, ended_at=now() WHERE id=$1`, [id, s.content_status !== 'PUBLISHED' ? 'CONTENT_UNPUBLISHED' : 'SUBSCRIPTION_EXPIRED']);
    await denied(req, 'playback.revoked_on_heartbeat', { sessionId: id, plan: ent.planCode }, forbidden('Your subscription no longer includes this title', 'ENTITLEMENT_REQUIRED'), id);
  }
  const progress = await tx(async (c) => {
    const delta = Math.max(0, Math.min((Date.now() - new Date(s.last_heartbeat_at).getTime()) / 1000, HEARTBEAT_INTERVAL_SEC * 2));
    await c.query(`UPDATE playback_sessions SET last_heartbeat_at=now() WHERE id=$1`, [id]);
    await c.query(`UPDATE devices SET last_seen_at=now() WHERE id=$1`, [s.device_id]);
    if (body.playing) await c.query(`UPDATE watch_history SET watched_sec = watched_sec + $2, last_at=now() WHERE session_id=$1`, [id, Math.round(delta)]);
    return upsertProgress(c, user.id, s.content_id, body, s.device_id);
  });
  const renditions = await query(`SELECT label, width, height FROM renditions WHERE asset_id=$1 ORDER BY height DESC`, [s.asset_id]);
  ok(res, { sessionId: id, progress, ...buildPlayback(s, renditions, ent.maxQuality) });
}));

playbackRouter.post('/sessions/:id/end', ah(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const body = parse(progressBody.partial(), req.body ?? {});
  const s = await one(`UPDATE playback_sessions SET status='ENDED', ended_at=now() WHERE id=$1 AND user_id=$2 AND status='ACTIVE' RETURNING *`, [id, req.user!.id]);
  if (s && body.positionSec !== undefined && body.durationSec !== undefined && body.clientTs) {
    await upsertProgress(pool, req.user!.id, s.content_id, body as any, s.device_id);
  }
  ok(res, { ended: Boolean(s) });
}));

playbackRouter.get('/sessions', ah(async (req, res) => {
  const rows = await query(
    `SELECT s.id, s.status, s.started_at AS "startedAt", s.last_heartbeat_at AS "lastHeartbeatAt", s.expires_at AS "expiresAt", s.revoke_reason AS "revokeReason",
            d.name AS "deviceName", d.device_key AS "deviceKey", c.title, c.id AS "contentId"
     FROM playback_sessions s JOIN devices d ON d.id=s.device_id JOIN content c ON c.id=s.content_id
     WHERE s.user_id=$1 ORDER BY s.started_at DESC LIMIT 20`, [req.user!.id]);
  ok(res, rows);
}));

// ---------------- Progress, continue watching & history ----------------
playbackRouter.put('/progress/:contentId', ah(async (req, res) => {
  const contentId = parse(uuid, req.params.contentId);
  const body = parse(progressBody, req.body);
  const c = await one(`SELECT id FROM content WHERE id=$1 AND type <> 'SERIES'`, [contentId]);
  if (!c) throw notFound('Content');
  ok(res, await upsertProgress(pool, req.user!.id, contentId, body, null));
}));

playbackRouter.delete('/progress/:contentId', ah(async (req, res) => {
  await query(`DELETE FROM watch_progress WHERE user_id=$1 AND content_id=$2`, [req.user!.id, parse(uuid, req.params.contentId)]);
  res.status(204).end();
}));

playbackRouter.get('/continue-watching', ah(async (req, res) => {
  const rows = await query(
    `SELECT wp.position_sec, wp.duration_sec, wp.updated_at AS progress_updated_at, c.*, par.title AS series_title, par.slug AS series_slug, par.poster_url AS series_poster, '[]'::json AS genres
     FROM watch_progress wp JOIN content c ON c.id=wp.content_id LEFT JOIN content par ON par.id=c.parent_id
     WHERE wp.user_id=$1 AND NOT wp.completed AND wp.position_sec > 5 AND c.status='PUBLISHED'
     ORDER BY wp.updated_at DESC LIMIT 20`, [req.user!.id]);
  ok(res, rows.map((r: any) => ({
    ...mapContent(r), posterUrl: r.poster_url ?? r.series_poster, seriesTitle: r.series_title, seriesSlug: r.series_slug,
    progress: { positionSec: Number(r.position_sec), durationSec: Number(r.duration_sec), updatedAt: r.progress_updated_at },
  })));
}));

playbackRouter.get('/history', ah(async (req, res) => {
  const q = parse(pageQuery, req.query);
  const [rows, count] = await Promise.all([
    query(`SELECT h.id, h.watched_sec AS "watchedSec", h.started_at AS "startedAt", h.last_at AS "lastAt", c.id AS "contentId", c.title, c.slug, c.type, c.poster_url AS "posterUrl",
             par.title AS "seriesTitle", par.slug AS "seriesSlug", par.poster_url AS "seriesPoster", c.season_number AS "seasonNumber", c.episode_number AS "episodeNumber"
           FROM watch_history h JOIN content c ON c.id=h.content_id LEFT JOIN content par ON par.id=c.parent_id
           WHERE h.user_id=$1 ORDER BY h.last_at DESC LIMIT $2 OFFSET $3`, [req.user!.id, q.pageSize, (q.page - 1) * q.pageSize]),
    one(`SELECT COUNT(*)::int n FROM watch_history WHERE user_id=$1`, [req.user!.id]),
  ]);
  ok(res, rows, pageMeta(q.page, q.pageSize, count!.n));
}));

playbackRouter.delete('/history', ah(async (req, res) => {
  await query(`DELETE FROM watch_history WHERE user_id=$1`, [req.user!.id]);
  res.status(204).end();
}));

// ---------------- Devices ----------------
playbackRouter.get('/devices', ah(async (req, res) => {
  ok(res, await query(`SELECT id, name, device_key AS "deviceKey", user_agent AS "userAgent", last_seen_at AS "lastSeenAt", revoked_at AS "revokedAt", created_at AS "createdAt" FROM devices WHERE user_id=$1 ORDER BY last_seen_at DESC`, [req.user!.id]));
}));

playbackRouter.post('/devices/:id/revoke', ah(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const r = await tx(async (c) => {
    const d = (await c.query(`UPDATE devices SET revoked_at=now() WHERE id=$1 AND user_id=$2 RETURNING id`, [id, req.user!.id])).rows[0];
    if (!d) throw notFound('Device');
    await c.query(`UPDATE playback_sessions SET status='REVOKED', revoke_reason='DEVICE_REVOKED', ended_at=now() WHERE device_id=$1 AND status='ACTIVE'`, [id]);
    await audit({ actorId: req.user!.id, action: 'device.revoked', entityType: 'device', entityId: id, severity: 'SECURITY', req }, c);
    return d;
  });
  ok(res, r);
}));

playbackRouter.post('/devices/:id/restore', ah(async (req, res) => {
  const d = await one(`UPDATE devices SET revoked_at=NULL WHERE id=$1 AND user_id=$2 RETURNING id`, [parse(uuid, req.params.id), req.user!.id]);
  if (!d) throw notFound('Device');
  ok(res, d);
}));

// ---------------- Protected media bytes ----------------
/**
 * Every request for video bytes (including each HTTP Range request the browser makes while seeking)
 * re-validates: token signature + expiry, session state, session/user/device binding, content status and
 * the user's *current* entitlement. Replaying an old URL after the subscription lapses is therefore rejected
 * even if the token itself has not yet expired, and the session is revoked.
 */
streamRouter.get('/stream/:sessionId/:label', ah(async (req: Request, res: Response) => {
  const sessionId = parse(uuid, req.params.sessionId);
  const label = String(req.params.label);
  const token = typeof req.query.token === 'string' ? req.query.token : req.header('x-playback-token');
  if (!token) throw unauthorized('Playback token required', 'PLAYBACK_TOKEN_MISSING');
  let claims: PlaybackClaims;
  try {
    claims = jwt.verify(token, config.PLAYBACK_TOKEN_SECRET, { audience: 'playback', issuer: 'streamsphere' }) as any;
  } catch (e: any) {
    const expired = e.name === 'TokenExpiredError';
    await audit({ action: expired ? 'playback.token_expired' : 'playback.token_invalid', entityType: 'playback_session', entityId: sessionId, severity: 'SECURITY', req });
    throw unauthorized(expired ? 'Playback token has expired' : 'Playback token is invalid', expired ? 'PLAYBACK_TOKEN_EXPIRED' : 'PLAYBACK_TOKEN_INVALID');
  }
  if (claims.sid !== sessionId) await denied(req, 'playback.token_session_mismatch', { userId: claims.sub }, forbidden('Token does not match this session', 'PLAYBACK_TOKEN_MISMATCH'), sessionId);

  const s = await one(
    `SELECT s.*, d.revoked_at AS device_revoked, c.tier, c.status AS content_status FROM playback_sessions s JOIN devices d ON d.id=s.device_id JOIN content c ON c.id=s.content_id WHERE s.id=$1`, [sessionId]);
  if (!s || s.user_id !== claims.sub || s.device_id !== claims.did || s.asset_id !== claims.aid) {
    await denied(req, 'playback.token_binding_mismatch', { userId: claims.sub }, forbidden('Playback session not found for this token', 'PLAYBACK_SESSION_INVALID'), sessionId);
  }
  if (s.status !== 'ACTIVE' || new Date(s.expires_at) < new Date() || s.device_revoked) {
    await denied(req, 'playback.replay_blocked', { userId: s.user_id, status: s.status, reason: s.revoke_reason }, forbidden('This playback session has ended or was revoked', 'PLAYBACK_SESSION_REVOKED', ), sessionId);
  }
  const ent = await getEntitlement(s.user_id);
  if (s.content_status !== 'PUBLISHED' || !canWatch(ent, s.tier)) {
    const reason = s.content_status !== 'PUBLISHED' ? 'CONTENT_UNPUBLISHED' : 'SUBSCRIPTION_EXPIRED';
    await pool.query(`UPDATE playback_sessions SET status='REVOKED', revoke_reason=$2, ended_at=now() WHERE id=$1 AND status='ACTIVE'`, [sessionId, reason]);
    await denied(req, 'playback.replay_blocked', { userId: s.user_id, reason, plan: ent.planCode }, forbidden('Your subscription does not include this title', 'ENTITLEMENT_REQUIRED'), sessionId);
  }
  if (QUALITY_ORDER.indexOf(label) < 0 || QUALITY_ORDER.indexOf(label) > QUALITY_ORDER.indexOf(ent.maxQuality)) throw forbidden('This quality is not included in your plan', 'QUALITY_NOT_ALLOWED');
  const rendition = await one(`SELECT * FROM renditions WHERE asset_id=$1 AND label=$2`, [s.asset_id, label]);
  if (!rendition) throw notFound('Rendition');

  const st = await storage.stat(rendition.storage_key);
  if (!st) throw new AppError(503, 'MEDIA_STORAGE_UNAVAILABLE', 'Media is temporarily unavailable');
  res.setHeader('cache-control', 'private, no-store');
  res.setHeader('accept-ranges', 'bytes');
  res.setHeader('content-type', rendition.mime_type);
  const range = req.headers.range;
  let stream;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    let start = m && m[1] ? Number(m[1]) : NaN;
    let end = m && m[2] ? Number(m[2]) : st.size - 1;
    if (m && !m[1] && m[2]) { start = st.size - Number(m[2]); end = st.size - 1; }
    if (!m || Number.isNaN(start) || start > end || start >= st.size) {
      res.setHeader('content-range', `bytes */${st.size}`);
      throw new AppError(416, 'RANGE_NOT_SATISFIABLE', 'Requested range not satisfiable');
    }
    end = Math.min(end, st.size - 1);
    res.status(206);
    res.setHeader('content-range', `bytes ${start}-${end}/${st.size}`);
    res.setHeader('content-length', String(end - start + 1));
    stream = await storage.read(rendition.storage_key, { start, end });
  } else {
    res.setHeader('content-length', String(st.size));
    stream = await storage.read(rendition.storage_key);
  }
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}));

// ---------------- Admin / support: playback sessions ----------------
adminPlaybackRouter.use(requireAuth, requirePermission('sessions:manage'));

adminPlaybackRouter.get('/sessions', ah(async (req, res) => {
  const q = parse(pageQuery.extend({ status: z.enum(['ACTIVE', 'ENDED', 'REVOKED', 'EXPIRED']).optional(), userId: z.string().uuid().optional() }), req.query);
  const params: unknown[] = []; const where: string[] = [];
  if (q.status) { params.push(q.status); where.push(`s.status=$${params.length}`); }
  if (q.userId) { params.push(q.userId); where.push(`s.user_id=$${params.length}`); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows, count] = await Promise.all([
    query(`SELECT s.id, s.status, s.started_at AS "startedAt", s.last_heartbeat_at AS "lastHeartbeatAt", s.expires_at AS "expiresAt", s.revoke_reason AS "revokeReason", s.ip,
             u.email, u.display_name AS "displayName", d.name AS "deviceName", c.title, c.tier
           FROM playback_sessions s JOIN users u ON u.id=s.user_id JOIN devices d ON d.id=s.device_id JOIN content c ON c.id=s.content_id
           ${w} ORDER BY s.started_at DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`, params),
    one(`SELECT COUNT(*)::int n FROM playback_sessions s ${w}`, params),
  ]);
  ok(res, rows, pageMeta(q.page, q.pageSize, count!.n));
}));

adminPlaybackRouter.post('/sessions/:id/revoke', ah(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const body = parse(z.object({ reason: z.string().min(3).max(200).default('Revoked by support') }), req.body ?? {});
  const s = await one(`UPDATE playback_sessions SET status='REVOKED', revoke_reason=$2, ended_at=now() WHERE id=$1 AND status='ACTIVE' RETURNING id, user_id`, [id, body.reason]);
  if (!s) throw conflict('Session is not active', 'INVALID_STATE');
  await audit({ actorId: req.user!.id, action: 'playback.session_revoked', entityType: 'playback_session', entityId: id, severity: 'SECURITY', details: { userId: s.user_id, reason: body.reason }, req });
  ok(res, { revoked: true });
}));
