/**
 * Background worker: consumes media-processing jobs from BullMQ and runs scheduled maintenance
 * (subscription expiry/auto-renewal sweep, stale session expiry, stuck-job recovery).
 * Concurrency is deliberately low (WORKER_CONCURRENCY) because transcoding is CPU heavy; container
 * CPU/memory limits are set in docker-compose.
 */
import { Worker, Queue } from 'bullmq';
import { config } from '../lib/config.js';
import { logger } from '../lib/logger.js';
import { pool } from '../lib/db.js';
import { MAINTENANCE_QUEUE, MEDIA_QUEUE, closeQueues, enqueueProcessing } from '../lib/queue.js';
import { recoverStuckJobs, runProcessingJob } from './processor.js';
import { runSubscriptionSweep } from '../modules/subscriptions.js';
import { query } from '../lib/db.js';

const connection = { url: config.REDIS_URL, maxRetriesPerRequest: null } as any;

const mediaWorker = new Worker(MEDIA_QUEUE, async (job) => {
  const r = await runProcessingJob(job.data.jobId);
  if (r.retry) throw new Error('retryable processing failure'); // BullMQ applies exponential backoff
}, { connection, concurrency: config.WORKER_CONCURRENCY, lockDuration: 10 * 60_000 });

const maintenanceQueue = new Queue(MAINTENANCE_QUEUE, { connection });
const maintenanceWorker = new Worker(MAINTENANCE_QUEUE, async (job) => {
  if (job.name === 'subscription-sweep') return runSubscriptionSweep();
  if (job.name === 'recover-stuck-jobs') {
    const recovered = await recoverStuckJobs(30);
    for (const j of recovered) await enqueueProcessing(j.id, j.attempts + 100);
    return { recovered: recovered.length };
  }
}, { connection, concurrency: 1 });

async function bootstrap() {
  await maintenanceQueue.upsertJobScheduler('subscription-sweep', { every: config.EXPIRY_SWEEP_INTERVAL_SEC * 1000 }, { name: 'subscription-sweep' });
  await maintenanceQueue.upsertJobScheduler('recover-stuck-jobs', { every: 10 * 60_000 }, { name: 'recover-stuck-jobs' });
  // Re-enqueue QUEUED jobs that may have been lost (e.g. Redis flushed). Idempotent by design.
  const pending = await query(`SELECT id, attempts FROM processing_jobs WHERE status='QUEUED'`);
  for (const j of pending) await enqueueProcessing(j.id, j.attempts);
  logger.info({ pending: pending.length, concurrency: config.WORKER_CONCURRENCY }, 'worker started');
}

mediaWorker.on('failed', (job, err) => logger.warn({ jobId: job?.data?.jobId, attempt: job?.attemptsMade, err: err.message }, 'media job attempt failed'));
maintenanceWorker.on('completed', (job, result) => { if (job.name === 'subscription-sweep' && (result?.expired || result?.renewed)) logger.info({ result }, 'subscription sweep'); });

void bootstrap().catch((err) => { logger.error({ err }, 'worker bootstrap failed'); process.exit(1); });

async function shutdown() {
  logger.info('worker shutting down (finishing in-flight jobs)');
  await Promise.allSettled([mediaWorker.close(), maintenanceWorker.close(), maintenanceQueue.close(), closeQueues()]);
  await pool.end();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
