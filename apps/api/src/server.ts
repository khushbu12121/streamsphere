import { createApp } from './app.js';
import { config } from './lib/config.js';
import { logger } from './lib/logger.js';
import { pool } from './lib/db.js';
import { closeRedis } from './lib/redis.js';
import { closeQueues } from './lib/queue.js';

const app = createApp();
const server = app.listen(config.PORT, () => logger.info({ port: config.PORT, storage: config.STORAGE_DRIVER, queue: config.QUEUE_MODE }, 'StreamSphere API listening'));

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'graceful shutdown started');
  const force = setTimeout(() => { logger.error('forced shutdown'); process.exit(1); }, 15000);
  force.unref();
  server.close(async () => {
    await Promise.allSettled([pool.end(), closeRedis(), closeQueues()]);
    logger.info('shutdown complete');
    process.exit(0);
  });
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('unhandledRejection', (err) => logger.error({ err }, 'unhandled rejection'));
