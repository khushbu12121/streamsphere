import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../lib/config.js';
import { one } from '../lib/db.js';
import { forbidden, unauthorized } from '../lib/errors.js';
import { can, type Permission, type Role } from '../lib/permissions.js';
import { audit } from '../lib/audit.js';

export interface AuthUser { id: string; email: string; role: Role; displayName: string }

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { user?: AuthUser; id?: string } }
}

export function signAccessToken(u: { id: string; role: Role; token_version: number }) {
  return jwt.sign({ sub: u.id, role: u.role, tv: u.token_version }, config.JWT_ACCESS_SECRET, {
    expiresIn: config.JWT_ACCESS_TTL_SEC, issuer: 'streamsphere', audience: 'streamsphere-api',
  });
}

async function resolveUser(req: Request): Promise<AuthUser | null> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  let payload: any;
  try {
    payload = jwt.verify(header.slice(7), config.JWT_ACCESS_SECRET, { issuer: 'streamsphere', audience: 'streamsphere-api' });
  } catch (e: any) {
    throw unauthorized(e.name === 'TokenExpiredError' ? 'Access token expired' : 'Invalid access token', e.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN');
  }
  // Re-validate against the DB so role changes, disabling and "logout everywhere" take effect immediately.
  const u = await one(`SELECT id, email, role, display_name, status, token_version FROM users WHERE id=$1`, [payload.sub]);
  if (!u || u.status !== 'ACTIVE' || u.token_version !== payload.tv) throw unauthorized('Session revoked', 'TOKEN_REVOKED');
  return { id: u.id, email: u.email, role: u.role, displayName: u.display_name };
}

export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  try { req.user = (await resolveUser(req)) ?? undefined; next(); } catch (e) { next(e); }
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const u = await resolveUser(req);
    if (!u) throw unauthorized();
    req.user = u;
    next();
  } catch (e) { next(e); }
}

export function requirePermission(perm: Permission) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(unauthorized());
    if (!can(req.user.role, perm)) {
      void audit({ actorId: req.user.id, action: 'authz.denied', entityType: 'permission', entityId: perm, severity: 'SECURITY', details: { path: req.originalUrl, method: req.method, role: req.user.role }, req });
      return next(forbidden());
    }
    next();
  };
}
