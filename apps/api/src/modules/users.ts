import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { one, query, tx } from '../lib/db.js';
import { ah, ok, pageMeta, pageQuery, parse, uuid } from '../lib/http.js';
import { conflict, forbidden, notFound } from '../lib/errors.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { ROLES } from '../lib/permissions.js';
import { getEntitlement } from '../lib/entitlements.js';

export const usersRouter = Router();
usersRouter.use(requireAuth);

const mapUser = (u: any) => ({ id: u.id, email: u.email, displayName: u.display_name, role: u.role, status: u.status, createdAt: u.created_at, planName: u.plan_name ?? 'Free', subscriptionStatus: u.sub_status ?? null });

usersRouter.get('/', requirePermission('users:read'), ah(async (req, res) => {
  const q = parse(pageQuery.extend({ q: z.string().max(100).optional(), role: z.enum(ROLES).optional(), status: z.enum(['ACTIVE', 'DISABLED']).optional() }), req.query);
  const params: unknown[] = []; const where: string[] = [];
  if (q.q) { params.push(`%${q.q}%`); where.push(`(u.email ILIKE $${params.length} OR u.display_name ILIKE $${params.length})`); }
  if (q.role) { params.push(q.role); where.push(`u.role=$${params.length}`); }
  if (q.status) { params.push(q.status); where.push(`u.status=$${params.length}`); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows, count] = await Promise.all([
    query(`SELECT u.*, s.status AS sub_status, p.name AS plan_name FROM users u
           LEFT JOIN LATERAL (SELECT * FROM subscriptions s WHERE s.user_id=u.id ORDER BY s.created_at DESC LIMIT 1) s ON true
           LEFT JOIN plans p ON p.id=s.plan_id ${w} ORDER BY u.created_at DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`, params),
    one(`SELECT COUNT(*)::int n FROM users u ${w}`, params),
  ]);
  ok(res, rows.map(mapUser), pageMeta(q.page, q.pageSize, count!.n));
}));

usersRouter.get('/:id', requirePermission('users:read'), ah(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const u = await one(`SELECT * FROM users WHERE id=$1`, [id]);
  if (!u) throw notFound('User');
  const [ent, subs, sessions, devices] = await Promise.all([
    getEntitlement(id),
    query(`SELECT s.id, s.status, s.current_period_start AS "currentPeriodStart", s.current_period_end AS "currentPeriodEnd", s.auto_renew AS "autoRenew", p.name AS "planName", p.code AS "planCode" FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.user_id=$1 ORDER BY s.created_at DESC`, [id]),
    query(`SELECT s.id, s.status, s.started_at AS "startedAt", s.last_heartbeat_at AS "lastHeartbeatAt", s.revoke_reason AS "revokeReason", c.title, d.name AS "deviceName" FROM playback_sessions s JOIN content c ON c.id=s.content_id JOIN devices d ON d.id=s.device_id WHERE s.user_id=$1 ORDER BY s.started_at DESC LIMIT 20`, [id]),
    query(`SELECT id, name, last_seen_at AS "lastSeenAt", revoked_at AS "revokedAt" FROM devices WHERE user_id=$1 ORDER BY last_seen_at DESC`, [id]),
  ]);
  ok(res, { ...mapUser(u), entitlement: ent, subscriptions: subs, sessions, devices });
}));

usersRouter.post('/', requirePermission('users:manage'), ah(async (req, res) => {
  const body = parse(z.object({ email: z.string().email().toLowerCase(), displayName: z.string().trim().min(1).max(80), role: z.enum(ROLES), password: z.string().min(8).max(128) }), req.body);
  if (await one(`SELECT 1 FROM users WHERE email=$1`, [body.email])) throw conflict('Email already registered', 'EMAIL_TAKEN');
  const u = await one(`INSERT INTO users (email, display_name, role, password_hash) VALUES ($1,$2,$3,$4) RETURNING *`, [body.email, body.displayName, body.role, await bcrypt.hash(body.password, 10)]);
  await audit({ actorId: req.user!.id, action: 'user.created', entityType: 'user', entityId: u.id, severity: 'WARN', details: { role: body.role }, req });
  ok(res, mapUser(u), undefined, 201);
}));

usersRouter.patch('/:id', requirePermission('users:manage'), ah(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const body = parse(z.object({ role: z.enum(ROLES).optional(), status: z.enum(['ACTIVE', 'DISABLED']).optional(), displayName: z.string().trim().min(1).max(80).optional() }), req.body);
  if (id === req.user!.id && (body.role && body.role !== 'ADMIN' || body.status === 'DISABLED')) throw forbidden('You cannot demote or disable your own account', 'SELF_MODIFICATION');
  const u = await tx(async (c) => {
    const cur = (await c.query(`SELECT * FROM users WHERE id=$1 FOR UPDATE`, [id])).rows[0];
    if (!cur) throw notFound('User');
    const securityChange = (body.role && body.role !== cur.role) || (body.status && body.status !== cur.status);
    const r = (await c.query(
      `UPDATE users SET role=COALESCE($2,role), status=COALESCE($3,status), display_name=COALESCE($4,display_name),
         token_version = token_version + $5, updated_at=now() WHERE id=$1 RETURNING *`,
      [id, body.role ?? null, body.status ?? null, body.displayName ?? null, securityChange ? 1 : 0])).rows[0];
    if (securityChange) {
      // Role/status changes invalidate existing access & refresh tokens immediately.
      await c.query(`UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL`, [id]);
      if (body.status === 'DISABLED') await c.query(`UPDATE playback_sessions SET status='REVOKED', revoke_reason='ACCOUNT_DISABLED', ended_at=now() WHERE user_id=$1 AND status='ACTIVE'`, [id]);
    }
    await audit({ actorId: req.user!.id, action: 'user.updated', entityType: 'user', entityId: id, severity: securityChange ? 'SECURITY' : 'INFO', details: { from: { role: cur.role, status: cur.status }, to: body }, req }, c);
    return r;
  });
  ok(res, mapUser(u));
}));
