import { Redis } from 'ioredis';
import { config } from './config.js';
import { logger } from './logger.js';

let client: Redis | null = null;

export function getRedis(): Redis | null {
  if (!config.CACHE_ENABLED && config.QUEUE_MODE !== 'bullmq') return null;
  if (!client) {
    client = new Redis(config.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableOfflineQueue: true,
      commandTimeout: 1000,
    });
    client.on('error', (err) => logger.warn({ err: err.message }, 'redis error'));
  }
  return client;
}

/** Read-through cache. Redis failures degrade to a cache miss rather than an error. */
export async function cached<T>(key: string, ttlSec: number, load: () => Promise<T>): Promise<T> {
  const r = config.CACHE_ENABLED ? getRedis() : null;
  if (r && r.status === 'ready') {
    try {
      const hit = await r.get(key);
      if (hit) return JSON.parse(hit) as T;
    } catch { /* degrade */ }
  }
  const value = await load();
  if (r && r.status === 'ready') r.set(key, JSON.stringify(value), 'EX', ttlSec).catch(() => undefined);
  return value;
}

export async function invalidate(prefix: string) {
  const r = config.CACHE_ENABLED ? getRedis() : null;
  if (!r || r.status !== 'ready') return;
  try {
    let cursor = '0';
    do {
      const [next, keys] = await r.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 200);
      cursor = next;
      if (keys.length) await r.del(...keys);
    } while (cursor !== '0');
  } catch { /* ignore */ }
}

export async function closeRedis() {
  if (client) { await client.quit().catch(() => undefined); client = null; }
}
