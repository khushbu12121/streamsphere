import type { Request } from 'express';
import { pool, type Db } from './db.js';
import { logger } from './logger.js';

type Severity = 'INFO' | 'WARN' | 'SECURITY';

export async function audit(
  opts: { actorId?: string | null; action: string; entityType: string; entityId?: string | null; severity?: Severity; details?: Record<string, unknown>; req?: Request },
  db: Db = pool,
) {
  const { actorId = null, action, entityType, entityId = null, severity = 'INFO', details = {}, req } = opts;
  try {
    await db.query(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, severity, ip, request_id, details)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [actorId, action, entityType, entityId, severity, req?.ip ?? null, (req as any)?.id ?? null, details],
    );
    if (severity !== 'INFO') logger.warn({ action, entityType, entityId, severity, requestId: (req as any)?.id }, 'audit');
  } catch (err) {
    // Audit must never break the business operation when called outside a transaction.
    if (db !== pool) throw err;
    logger.error({ err, action }, 'failed to write audit log');
  }
}
