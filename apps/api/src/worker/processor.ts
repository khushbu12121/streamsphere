import fsp from 'node:fs/promises';
import path from 'node:path';
import { config } from '../lib/config.js';
import { one, pool, tx } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { callMediaService } from '../lib/mediaService.js';
import { storage } from '../lib/storage.js';
import { logger } from '../lib/logger.js';
import { audit } from '../lib/audit.js';
import { invalidate } from '../lib/redis.js';

interface ProcessResponse {
  job_id: string;
  transcoder: 'ffmpeg' | 'passthrough-fallback';
  metadata: { duration_sec: number; width: number; height: number; video_codec: string | null; audio_codec: string | null; size_bytes: number; format: string };
  thumbnail_path: string | null;
  renditions: { label: string; width: number; height: number; bitrate_kbps: number | null; path: string; size_bytes: number; passthrough: boolean }[];
  cached: boolean;
}

export const RENDITION_LADDER = ['720p', '360p'];

/**
 * Processes one processing_jobs row. Safe to call repeatedly for the same job:
 *  - SUCCEEDED/CANCELLED jobs are skipped,
 *  - renditions are upserted on (asset_id, label),
 *  - the FastAPI service returns its cached result for an already-processed job directory.
 * Returns { retry } so the caller (BullMQ or inline runner) can decide whether to try again.
 */
export async function runProcessingJob(jobId: string): Promise<{ retry: boolean }> {
  const claimed = await tx(async (c) => {
    const job = (await c.query(`SELECT * FROM processing_jobs WHERE id=$1 FOR UPDATE`, [jobId])).rows[0];
    if (!job || ['SUCCEEDED', 'CANCELLED', 'FAILED'].includes(job.status)) return null;
    await c.query(`UPDATE processing_jobs SET status='RUNNING', attempts=attempts+1, started_at=now(), updated_at=now() WHERE id=$1`, [jobId]);
    await c.query(`UPDATE media_assets SET status='PROCESSING', updated_at=now() WHERE id=$1`, [job.asset_id]);
    const asset = (await c.query(`SELECT * FROM media_assets WHERE id=$1`, [job.asset_id])).rows[0];
    return { job: { ...job, attempts: job.attempts + 1 }, asset };
  });
  if (!claimed) return { retry: false };
  const { job, asset } = claimed;
  const workDir = path.resolve(config.WORK_DIR, jobId);
  const ext = path.extname(asset.storage_key) || '.mp4';

  try {
    await fsp.mkdir(workDir, { recursive: true });
    await storage.getToFile(asset.storage_key, path.join(workDir, `source${ext}`));
    const result = await callMediaService<ProcessResponse>('/v1/media/process', {
      job_id: jobId, source_path: `${jobId}/source${ext}`, output_dir: `${jobId}/out`, renditions: RENDITION_LADDER,
    });

    const uploaded: { label: string; key: string; r: ProcessResponse['renditions'][number] }[] = [];
    for (const r of result.renditions) {
      const key = `assets/${asset.id}/renditions/${r.label}.mp4`;
      await storage.putFile(key, path.resolve(config.WORK_DIR, r.path), 'video/mp4');
      uploaded.push({ label: r.label, key, r });
    }
    let thumbKey: string | null = null;
    if (result.thumbnail_path) {
      thumbKey = `assets/${asset.id}/thumbnail.jpg`;
      await storage.putFile(thumbKey, path.resolve(config.WORK_DIR, result.thumbnail_path), 'image/jpeg');
    }

    await tx(async (c) => {
      for (const u of uploaded) {
        await c.query(
          `INSERT INTO renditions (asset_id, label, width, height, bitrate_kbps, storage_key, size_bytes, is_passthrough)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (asset_id, label) DO UPDATE SET width=EXCLUDED.width, height=EXCLUDED.height, bitrate_kbps=EXCLUDED.bitrate_kbps,
             storage_key=EXCLUDED.storage_key, size_bytes=EXCLUDED.size_bytes, is_passthrough=EXCLUDED.is_passthrough`,
          [asset.id, u.label, u.r.width, u.r.height, u.r.bitrate_kbps, u.key, u.r.size_bytes, u.r.passthrough],
        );
      }
      const m = result.metadata;
      await c.query(
        `UPDATE media_assets SET status='READY', duration_sec=$2, width=$3, height=$4, video_codec=$5, audio_codec=$6, thumbnail_key=$7, error=NULL, updated_at=now() WHERE id=$1`,
        [asset.id, m.duration_sec, m.width, m.height, m.video_codec, m.audio_codec, thumbKey],
      );
      await c.query(`UPDATE content SET asset_id=$2, duration_sec=COALESCE(duration_sec, $3), updated_at=now() WHERE id=$1`, [asset.content_id, asset.id, Math.round(m.duration_sec)]);
      await c.query(`UPDATE processing_jobs SET status='SUCCEEDED', finished_at=now(), last_error=NULL, result=$2, updated_at=now() WHERE id=$1`, [jobId, { transcoder: result.transcoder, renditions: uploaded.map((u) => u.label), cached: result.cached, metadata: m }]);
      await audit({ action: 'media.processing_succeeded', entityType: 'processing_job', entityId: jobId, details: { assetId: asset.id, transcoder: result.transcoder } }, c);
    });
    await invalidate('catalog:');
    logger.info({ jobId, assetId: asset.id, transcoder: result.transcoder }, 'processing job succeeded');
    return { retry: false };
  } catch (err: any) {
    const permanent = err instanceof AppError && err.status === 422; // invalid media never succeeds on retry
    const exhausted = job.attempts >= job.max_attempts;
    const finalFail = permanent || exhausted;
    const message = String(err?.message ?? err).slice(0, 1000);
    await tx(async (c) => {
      await c.query(`UPDATE processing_jobs SET status=$2::job_status, last_error=$3, finished_at=CASE WHEN $2::text='FAILED' THEN now() ELSE NULL END, updated_at=now() WHERE id=$1`, [jobId, finalFail ? 'FAILED' : 'QUEUED', message]);
      await c.query(`UPDATE media_assets SET status=$2::asset_status, error=$3, updated_at=now() WHERE id=$1`, [asset.id, finalFail ? 'FAILED' : 'UPLOADED', message]);
      await audit({ action: finalFail ? 'media.processing_failed' : 'media.processing_retry_scheduled', entityType: 'processing_job', entityId: jobId, severity: 'WARN', details: { error: message, attempts: job.attempts, permanent } }, c);
    });
    logger.warn({ jobId, err: message, attempts: job.attempts, permanent }, 'processing job failed');
    return { retry: !finalFail };
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Controlled recovery path: re-queue jobs stuck in RUNNING (e.g. worker crashed mid-job). */
export async function recoverStuckJobs(olderThanMinutes = 30) {
  const rows = await pool.query(
    `UPDATE processing_jobs SET status='QUEUED', last_error='Recovered after worker interruption', updated_at=now()
     WHERE status='RUNNING' AND started_at < now() - ($1 || ' minutes')::interval RETURNING id, attempts`, [String(olderThanMinutes)]);
  return rows.rows as { id: string; attempts: number }[];
}

export async function jobGeneration(jobId: string) {
  const r = await one(`SELECT attempts FROM processing_jobs WHERE id=$1`, [jobId]);
  return r?.attempts ?? 0;
}
