import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { z } from 'zod';
import { config } from '../lib/config.js';
import { one, pool, query, tx } from '../lib/db.js';
import { ah, ok, parse } from '../lib/http.js';
import { conflict, unauthorized } from '../lib/errors.js';
import { requireAuth, signAccessToken } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { permissionsFor, type Role } from '../lib/permissions.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { sendEmail } from '../lib/email.js';

export const authRouter = Router();
const REFRESH_COOKIE = 'ss_refresh';

const hash = (t: string) => crypto.createHash('sha256').update(t).digest('hex');

const password = z.string().min(8, 'Password must be at least 8 characters').max(128)
  .regex(/[A-Za-z]/, 'Password must contain a letter').regex(/[0-9]/, 'Password must contain a number');

async function issueTokens(req: Request, res: Response, user: any, familyId: string = crypto.randomUUID(), db = pool as any) {
  const refresh = crypto.randomBytes(48).toString('base64url');
  await db.query(
    `INSERT INTO refresh_tokens (user_id, token_hash, family_id, expires_at, user_agent)
     VALUES ($1,$2,$3, now() + ($4 || ' days')::interval, $5)`,
    [user.id, hash(refresh), familyId, String(config.REFRESH_TTL_DAYS), req.headers['user-agent']?.slice(0, 200) ?? null],
  );
  res.cookie(REFRESH_COOKIE, refresh, {
    httpOnly: true, sameSite: 'lax', secure: config.NODE_ENV === 'production', path: '/api/v1/auth', maxAge: config.REFRESH_TTL_DAYS * 86400_000,
  });
  return { accessToken: signAccessToken(user), expiresIn: config.JWT_ACCESS_TTL_SEC };
}

export function publicUser(u: any) {
  return { id: u.id, email: u.email, displayName: u.display_name, role: u.role as Role, avatarColor: u.avatar_color, permissions: permissionsFor(u.role), createdAt: u.created_at };
}

authRouter.post('/register', rateLimit(20, 60_000), ah(async (req, res) => {
  const body = parse(z.object({ email: z.string().email().max(160).toLowerCase(), password, displayName: z.string().trim().min(1).max(80) }), req.body);
  const exists = await one(`SELECT 1 FROM users WHERE email=$1`, [body.email]);
  if (exists) throw conflict('An account with this email already exists', 'EMAIL_TAKEN');
  const user = await one(
    `INSERT INTO users (email, password_hash, display_name) VALUES ($1,$2,$3) RETURNING *`,
    [body.email, await bcrypt.hash(body.password, 10), body.displayName],
  );
  await audit({ actorId: user.id, action: 'auth.register', entityType: 'user', entityId: user.id, req });
  await sendEmail({ to: user.email, template: 'welcome', subject: 'Welcome to StreamSphere', body: `Hi ${user.display_name}, your account is ready. Start with our free titles or upgrade to Premium anytime.` });
  const tokens = await issueTokens(req, res, user);
  ok(res, { user: publicUser(user), ...tokens }, undefined, 201);
}));

authRouter.post('/login', rateLimit(30, 60_000), ah(async (req, res) => {
  const body = parse(z.object({ email: z.string().email().toLowerCase(), password: z.string().min(1) }), req.body);
  const user = await one(`SELECT * FROM users WHERE email=$1`, [body.email]);
  const valid = user ? await bcrypt.compare(body.password, user.password_hash) : await bcrypt.compare(body.password, '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinv');
  if (!user || !valid) {
    await audit({ actorId: user?.id ?? null, action: 'auth.login_failed', entityType: 'user', entityId: user?.id ?? null, severity: 'WARN', details: { email: body.email }, req });
    throw unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
  }
  if (user.status !== 'ACTIVE') throw unauthorized('This account has been disabled', 'ACCOUNT_DISABLED');
  await audit({ actorId: user.id, action: 'auth.login', entityType: 'user', entityId: user.id, req });
  ok(res, { user: publicUser(user), ...(await issueTokens(req, res, user)) });
}));

authRouter.post('/refresh', ah(async (req, res) => {
  const token: string | undefined = req.cookies?.[REFRESH_COOKIE];
  if (!token) throw unauthorized('Refresh token missing', 'REFRESH_MISSING');
  const result = await tx(async (c) => {
    const row = (await c.query(`SELECT * FROM refresh_tokens WHERE token_hash=$1 FOR UPDATE`, [hash(token)])).rows[0];
    if (!row) throw unauthorized('Invalid refresh token', 'REFRESH_INVALID');
    if (row.revoked_at) {
      // Reuse of a rotated token => likely theft. Revoke the whole family.
      await c.query(`UPDATE refresh_tokens SET revoked_at=now() WHERE family_id=$1 AND revoked_at IS NULL`, [row.family_id]);
      await audit({ actorId: row.user_id, action: 'auth.refresh_reuse_detected', entityType: 'refresh_token', entityId: row.family_id, severity: 'SECURITY', req }, c);
      return { reuse: true as const };
    }
    if (new Date(row.expires_at) < new Date()) throw unauthorized('Refresh token expired', 'REFRESH_EXPIRED');
    const user = (await c.query(`SELECT * FROM users WHERE id=$1`, [row.user_id])).rows[0];
    if (!user || user.status !== 'ACTIVE') throw unauthorized('Account disabled', 'ACCOUNT_DISABLED');
    const tokens = await issueTokens(req, res, user, row.family_id, c);
    await c.query(`UPDATE refresh_tokens SET revoked_at=now() WHERE id=$1`, [row.id]);
    return { reuse: false as const, user, tokens };
  });
  if (result.reuse) throw unauthorized('Refresh token reuse detected; please sign in again', 'REFRESH_REUSED');
  ok(res, { user: publicUser(result.user), ...result.tokens });
}));

authRouter.post('/logout', ah(async (req, res) => {
  const token: string | undefined = req.cookies?.[REFRESH_COOKIE];
  if (token) await query(`UPDATE refresh_tokens SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL`, [hash(token)]);
  res.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth' });
  ok(res, { loggedOut: true });
}));

authRouter.post('/logout-all', requireAuth, ah(async (req, res) => {
  await tx(async (c) => {
    await c.query(`UPDATE users SET token_version = token_version + 1, updated_at=now() WHERE id=$1`, [req.user!.id]);
    await c.query(`UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL`, [req.user!.id]);
    await c.query(`UPDATE playback_sessions SET status='REVOKED', revoke_reason='LOGOUT_ALL', ended_at=now() WHERE user_id=$1 AND status='ACTIVE'`, [req.user!.id]);
    await audit({ actorId: req.user!.id, action: 'auth.logout_all', entityType: 'user', entityId: req.user!.id, severity: 'SECURITY', req }, c);
  });
  res.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth' });
  ok(res, { loggedOut: true });
}));

authRouter.get('/me', requireAuth, ah(async (req, res) => {
  const u = await one(`SELECT * FROM users WHERE id=$1`, [req.user!.id]);
  ok(res, publicUser(u));
}));

authRouter.patch('/me', requireAuth, ah(async (req, res) => {
  const body = parse(z.object({ displayName: z.string().trim().min(1).max(80).optional(), avatarColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional() }), req.body);
  const u = await one(
    `UPDATE users SET display_name=COALESCE($2, display_name), avatar_color=COALESCE($3, avatar_color), updated_at=now() WHERE id=$1 RETURNING *`,
    [req.user!.id, body.displayName ?? null, body.avatarColor ?? null],
  );
  ok(res, publicUser(u));
}));

authRouter.post('/change-password', requireAuth, ah(async (req, res) => {
  const body = parse(z.object({ currentPassword: z.string().min(1), newPassword: password }), req.body);
  const u = await one(`SELECT * FROM users WHERE id=$1`, [req.user!.id]);
  if (!(await bcrypt.compare(body.currentPassword, u.password_hash))) throw unauthorized('Current password is incorrect', 'INVALID_CREDENTIALS');
  await tx(async (c) => {
    await c.query(`UPDATE users SET password_hash=$2, token_version=token_version+1, updated_at=now() WHERE id=$1`, [u.id, await bcrypt.hash(body.newPassword, 10)]);
    await c.query(`UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL`, [u.id]);
    await audit({ actorId: u.id, action: 'auth.password_changed', entityType: 'user', entityId: u.id, severity: 'SECURITY', req }, c);
  });
  const fresh = await one(`SELECT * FROM users WHERE id=$1`, [u.id]);
  ok(res, { user: publicUser(fresh), ...(await issueTokens(req, res, fresh)) });
}));
