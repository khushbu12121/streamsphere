import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../lib/errors.js';
import { config } from '../lib/config.js';

/** Small fixed-window in-memory limiter for auth endpoints (per IP). Use Redis/edge limiting in multi-instance deployments. */
export function rateLimit(limit: number, windowMs: number) {
  const hits = new Map<string, { n: number; reset: number }>();
  return (req: Request, _res: Response, next: NextFunction) => {
    if (config.NODE_ENV === 'test') return next();
    const key = req.ip ?? 'unknown';
    const now = Date.now();
    const h = hits.get(key);
    if (!h || h.reset < now) { hits.set(key, { n: 1, reset: now + windowMs }); return next(); }
    if (++h.n > limit) return next(new AppError(429, 'RATE_LIMITED', 'Too many attempts, please try again later'));
    next();
  };
}
