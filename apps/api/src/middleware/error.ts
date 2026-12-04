import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({ error: { code: 'ROUTE_NOT_FOUND', message: `No route for ${req.method} ${req.path}`, requestId: req.id } });
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  let e: AppError;
  if (err instanceof AppError) e = err;
  else if (err?.type === 'entity.parse.failed') e = new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON');
  else if (err?.type === 'entity.too.large') e = new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body too large');
  else if (err?.code === 'LIMIT_FILE_SIZE') e = new AppError(413, 'FILE_TOO_LARGE', 'Uploaded file exceeds the size limit');
  else if (err?.code === '23505') e = new AppError(409, 'DUPLICATE', 'A record with the same unique value already exists', { constraint: err.constraint });
  else if (err?.code === '23503') e = new AppError(409, 'REFERENCE_ERROR', 'Referenced record does not exist or is still in use', { constraint: err.constraint });
  else if (err?.code === '23514' || err?.code === '22P02') e = new AppError(400, 'INVALID_VALUE', 'A value failed a database constraint');
  else e = new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred');

  if (e.status >= 500) logger.error({ err, requestId: req.id, path: req.path }, 'request failed');
  // Never leak stack traces or internals.
  res.status(e.status).json({ error: { code: e.code, message: e.message, details: e.details, requestId: req.id } });
}
