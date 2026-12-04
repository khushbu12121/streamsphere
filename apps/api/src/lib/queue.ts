/**
 * Background job dispatch.
 *  - bullmq: jobs go to Redis and are consumed by the separate worker process (src/worker).
 *  - inline: used by automated tests; jobs run in-process right after the HTTP response.
 * Either way the Postgres processing_jobs row is the source of truth, and the processor is idempotent,
 * so a duplicate delivery (BullMQ retry, double enqueue, process restart) cannot double-process an asset.
 */
import { Queue } from 'bullmq';
import { config } from './config.js';
import { logger } from './logger.js';

export const MEDIA_QUEUE = 'media-processing';
export const MAINTENANCE_QUEUE = 'maintenance';

let mediaQueue: Queue | null = null;
const inlineRuns = new Set<Promise<unknown>>();

export function getMediaQueue() {
  mediaQueue ??= new Queue(MEDIA_QUEUE, { connection: { url: config.REDIS_URL, maxRetriesPerRequest: null } as any });
  return mediaQueue;
}

export async function enqueueProcessing(jobId: string, generation: number) {
  if (config.QUEUE_MODE === 'inline') {
    const { runProcessingJob } = await import('../worker/processor.js');
    const p = (async () => {
      for (let i = 0; i < 5; i++) {
        const r = await runProcessingJob(jobId).catch((e) => { logger.error(e); return { retry: false }; });
        if (!r.retry) break;
      }
    })();
    inlineRuns.add(p);
    p.finally(() => inlineRuns.delete(p));
    return;
  }
  await getMediaQueue().add('process', { jobId }, {
    jobId: `${jobId}-g${generation}`, // enqueue is idempotent per job generation
    attempts: 3, backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: 500, removeOnFail: 1000,
  });
}

export async function waitForInlineJobs() {
  while (inlineRuns.size) await Promise.allSettled([...inlineRuns]);
}

export async function closeQueues() {
  if (mediaQueue) await mediaQueue.close().catch(() => undefined);
  mediaQueue = null;
}
