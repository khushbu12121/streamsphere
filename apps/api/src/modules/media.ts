import { Router, type Request } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import multer from 'multer';
import { z } from 'zod';
import { config } from '../lib/config.js';
import { one, query, tx } from '../lib/db.js';
import { ah, ok, pageMeta, pageQuery, parse, uuid } from '../lib/http.js';
import { AppError, conflict, notFound, unprocessable } from '../lib/errors.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { storage } from '../lib/storage.js';
import { audit } from '../lib/audit.js';
import { enqueueProcessing } from '../lib/queue.js';
import { artworkSvg } from '../lib/artwork.js';

export const mediaRouter = Router();
export const publicMediaRouter = Router();

export const ALLOWED_VIDEO_TYPES: Record<string, string> = {
  'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/webm': '.webm', 'video/x-matroska': '.mkv',
};

/** Magic-byte sniffing: the declared MIME type alone is never trusted. */
export function sniffVideo(head: Buffer): boolean {
  if (head.length < 12) return false;
  const box = head.subarray(4, 8).toString('latin1');
  if (['ftyp', 'moov', 'mdat', 'free', 'wide'].includes(box)) return true; // ISO-BMFF (mp4/mov)
  return head.readUInt32BE(0) === 0x1a45dfa3; // EBML (webm/mkv)
}

function mapAsset(a: any) {
  return {
    id: a.id, contentId: a.content_id, contentTitle: a.content_title, status: a.status, originalFilename: a.original_filename,
    mimeType: a.mime_type, expectedSize: a.expected_size, sizeBytes: a.size_bytes, checksumSha256: a.checksum_sha256,
    durationSec: a.duration_sec, width: a.width, height: a.height, videoCodec: a.video_codec, audioCodec: a.audio_codec,
    thumbnailUrl: a.thumbnail_key ? `/api/v1/media/thumbnails/${a.id}` : null, error: a.error,
    uploadExpiresAt: a.upload_expires_at, createdAt: a.created_at, updatedAt: a.updated_at,
  };
}
function mapJob(j: any) {
  return {
    id: j.id, assetId: j.asset_id, type: j.type, status: j.status, attempts: j.attempts, maxAttempts: j.max_attempts,
    lastError: j.last_error, result: j.result, startedAt: j.started_at, finishedAt: j.finished_at, createdAt: j.created_at,
    updatedAt: j.updated_at, contentTitle: j.content_title, originalFilename: j.original_filename,
  };
}

mediaRouter.use(requireAuth);

// 1) Initiate upload: validates declared metadata and reserves an asset + storage key.
mediaRouter.post('/uploads', requirePermission('media:upload'), ah(async (req, res) => {
  const body = parse(z.object({
    contentId: z.string().uuid(),
    filename: z.string().trim().min(1).max(200),
    mimeType: z.string(),
    sizeBytes: z.number().int().positive(),
  }), req.body);
  const ext = ALLOWED_VIDEO_TYPES[body.mimeType];
  if (!ext) throw unprocessable(`Unsupported media type ${body.mimeType}`, 'UNSUPPORTED_MEDIA_TYPE', { allowed: Object.keys(ALLOWED_VIDEO_TYPES) });
  if (body.sizeBytes > config.MAX_UPLOAD_MB * 1024 * 1024) throw new AppError(413, 'FILE_TOO_LARGE', `Maximum upload size is ${config.MAX_UPLOAD_MB} MB`);
  const content = await one(`SELECT id, type FROM content WHERE id=$1`, [body.contentId]);
  if (!content) throw notFound('Content');
  if (content.type === 'SERIES') throw unprocessable('Upload media to an episode, not to the series itself', 'INVALID_TARGET');
  const id = crypto.randomUUID();
  const asset = await one(
    `INSERT INTO media_assets (id, content_id, storage_key, original_filename, mime_type, expected_size, upload_expires_at, created_by)
     VALUES ($1,$2,$3,$4,$5,$6, now() + ($7 || ' minutes')::interval, $8) RETURNING *`,
    [id, body.contentId, `assets/${id}/source${ext}`, body.filename, body.mimeType, body.sizeBytes, String(config.UPLOAD_URL_TTL_MIN), req.user!.id],
  );
  await audit({ actorId: req.user!.id, action: 'media.upload_initiated', entityType: 'media_asset', entityId: id, details: { contentId: body.contentId, filename: body.filename, sizeBytes: body.sizeBytes }, req });
  ok(res, { asset: mapAsset(asset), upload: { method: 'PUT', url: `/api/v1/media/uploads/${id}/file`, headers: { 'content-type': 'application/octet-stream' }, expiresAt: asset.upload_expires_at } }, undefined, 201);
}));

// 2) Upload bytes (streamed, size-capped, hashed, magic-byte sniffed).
mediaRouter.put('/uploads/:id/file', requirePermission('media:upload'), ah(async (req: Request, res) => {
  const id = parse(uuid, req.params.id);
  const asset = await one(`SELECT * FROM media_assets WHERE id=$1`, [id]);
  if (!asset) throw notFound('Upload');
  if (asset.status !== 'UPLOADING') throw conflict(`Upload is already ${asset.status.toLowerCase()}`, 'UPLOAD_NOT_OPEN');
  if (new Date(asset.upload_expires_at) < new Date()) throw new AppError(410, 'UPLOAD_EXPIRED', 'Upload URL has expired; start a new upload');

  const tmp = path.join(os.tmpdir(), `ss-upload-${id}`);
  const limit = Math.min(asset.expected_size, config.MAX_UPLOAD_MB * 1024 * 1024);
  const hash = crypto.createHash('sha256');
  let size = 0; let head = Buffer.alloc(0);
  const meter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      size += chunk.length;
      if (size > limit) return cb(new AppError(413, 'FILE_TOO_LARGE', 'Uploaded bytes exceed the declared size'));
      if (head.length < 16) head = Buffer.concat([head, chunk.subarray(0, 16 - head.length)]);
      hash.update(chunk); cb(null, chunk);
    },
  });
  try {
    await pipeline(req, meter, fs.createWriteStream(tmp));
    if (size === 0) throw unprocessable('Empty upload', 'EMPTY_UPLOAD');
    if (!sniffVideo(head)) throw unprocessable('File content is not a recognised video container', 'INVALID_MEDIA');
    await storage.putFile(asset.storage_key, tmp, asset.mime_type);
    const updated = await one(`UPDATE media_assets SET size_bytes=$2, checksum_sha256=$3, updated_at=now() WHERE id=$1 RETURNING *`, [id, size, hash.digest('hex')]);
    ok(res, mapAsset(updated));
  } catch (err: any) {
    if (err instanceof AppError && err.status !== 413) {
      await query(`UPDATE media_assets SET status='FAILED', error=$2, updated_at=now() WHERE id=$1`, [id, err.message]);
      await audit({ actorId: req.user!.id, action: 'media.upload_rejected', entityType: 'media_asset', entityId: id, severity: 'WARN', details: { reason: err.code }, req });
    } else if (err instanceof AppError) {
      await query(`UPDATE media_assets SET status='FAILED', error=$2, updated_at=now() WHERE id=$1`, [id, err.message]);
    }
    throw err;
  } finally {
    await fsp.rm(tmp, { force: true });
  }
}));

// 3) Complete upload: idempotent. Creates exactly one processing job per asset generation.
mediaRouter.post('/uploads/:id/complete', requirePermission('media:upload'), ah(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const result = await tx(async (c) => {
    const asset = (await c.query(`SELECT * FROM media_assets WHERE id=$1 FOR UPDATE`, [id])).rows[0];
    if (!asset) throw notFound('Upload');
    const existing = (await c.query(`SELECT * FROM processing_jobs WHERE asset_id=$1 ORDER BY created_at DESC LIMIT 1`, [id])).rows[0];
    if (asset.status !== 'UPLOADING') {
      if (existing) return { job: existing, created: false };
      throw conflict(`Upload is ${asset.status.toLowerCase()}`, 'UPLOAD_NOT_OPEN');
    }
    if (!asset.size_bytes || !(await storage.stat(asset.storage_key))) throw conflict('No file has been uploaded yet', 'UPLOAD_INCOMPLETE');
    if (asset.size_bytes !== Number(asset.expected_size)) {
      await c.query(`UPDATE media_assets SET status='FAILED', error='Uploaded size does not match declared size' WHERE id=$1`, [id]);
      return { failed: true as const };
    }
    await c.query(`UPDATE media_assets SET status='UPLOADED', updated_at=now() WHERE id=$1`, [id]);
    const job = (await c.query(
      `INSERT INTO processing_jobs (asset_id, idempotency_key, requested_by) VALUES ($1,$2,$3) RETURNING *`,
      [id, `process:${id}:initial`, req.user!.id],
    )).rows[0];
    await audit({ actorId: req.user!.id, action: 'media.upload_completed', entityType: 'media_asset', entityId: id, details: { jobId: job.id }, req }, c);
    return { job, created: true };
  });
  if ('failed' in result) throw unprocessable('Uploaded size does not match declared size', 'SIZE_MISMATCH');
  if (result.created) await enqueueProcessing(result.job.id, 0);
  ok(res, { job: mapJob(result.job), created: result.created }, undefined, result.created ? 202 : 200);
}));

mediaRouter.get('/assets', requirePermission('media:read'), ah(async (req, res) => {
  const q = parse(pageQuery.extend({ status: z.enum(['UPLOADING', 'UPLOADED', 'PROCESSING', 'READY', 'FAILED']).optional(), contentId: z.string().uuid().optional() }), req.query);
  const params: unknown[] = []; const where: string[] = [];
  if (q.status) { params.push(q.status); where.push(`a.status=$${params.length}`); }
  if (q.contentId) { params.push(q.contentId); where.push(`a.content_id=$${params.length}`); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows, count] = await Promise.all([
    query(`SELECT a.*, c.title AS content_title FROM media_assets a JOIN content c ON c.id=a.content_id ${w} ORDER BY a.created_at DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`, params),
    one(`SELECT COUNT(*)::int n FROM media_assets a ${w}`, params),
  ]);
  ok(res, rows.map(mapAsset), pageMeta(q.page, q.pageSize, count!.n));
}));

mediaRouter.get('/assets/:id', requirePermission('media:read'), ah(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const a = await one(`SELECT a.*, c.title AS content_title FROM media_assets a JOIN content c ON c.id=a.content_id WHERE a.id=$1`, [id]);
  if (!a) throw notFound('Asset');
  const [renditions, jobs] = await Promise.all([
    query(`SELECT id, label, width, height, bitrate_kbps AS "bitrateKbps", size_bytes AS "sizeBytes", is_passthrough AS "isPassthrough", mime_type AS "mimeType", created_at AS "createdAt" FROM renditions WHERE asset_id=$1 ORDER BY height DESC`, [id]),
    query(`SELECT * FROM processing_jobs WHERE asset_id=$1 ORDER BY created_at DESC`, [id]),
  ]);
  ok(res, { ...mapAsset(a), renditions, jobs: jobs.map(mapJob) });
}));

mediaRouter.post('/assets/:id/reprocess', requirePermission('jobs:manage'), ah(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const job = await tx(async (c) => {
    const a = (await c.query(`SELECT * FROM media_assets WHERE id=$1 FOR UPDATE`, [id])).rows[0];
    if (!a) throw notFound('Asset');
    if (!['READY', 'FAILED', 'UPLOADED'].includes(a.status) || !a.size_bytes) throw conflict(`Asset in status ${a.status} cannot be reprocessed`, 'INVALID_STATE');
    const active = (await c.query(`SELECT id FROM processing_jobs WHERE asset_id=$1 AND status IN ('QUEUED','RUNNING')`, [id])).rows[0];
    if (active) throw conflict('A processing job is already active for this asset', 'DUPLICATE_JOB', { jobId: active.id });
    const j = (await c.query(`INSERT INTO processing_jobs (asset_id, idempotency_key, requested_by) VALUES ($1,$2,$3) RETURNING *`, [id, `process:${id}:${crypto.randomUUID()}`, req.user!.id])).rows[0];
    await audit({ actorId: req.user!.id, action: 'media.reprocess_requested', entityType: 'media_asset', entityId: id, details: { jobId: j.id }, req }, c);
    return j;
  });
  await enqueueProcessing(job.id, 0);
  ok(res, mapJob(job), undefined, 202);
}));

mediaRouter.get('/jobs', requirePermission('media:read'), ah(async (req, res) => {
  const q = parse(pageQuery.extend({ status: z.enum(['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED']).optional() }), req.query);
  const params: unknown[] = []; let w = '';
  if (q.status) { params.push(q.status); w = `WHERE j.status=$1`; }
  const [rows, count, stats] = await Promise.all([
    query(`SELECT j.*, c.title AS content_title, a.original_filename FROM processing_jobs j JOIN media_assets a ON a.id=j.asset_id JOIN content c ON c.id=a.content_id ${w} ORDER BY j.created_at DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`, params),
    one(`SELECT COUNT(*)::int n FROM processing_jobs j ${w}`, params),
    query(`SELECT status, COUNT(*)::int AS count FROM processing_jobs GROUP BY status`),
  ]);
  ok(res, rows.map(mapJob), { ...pageMeta(q.page, q.pageSize, count!.n), stats: Object.fromEntries(stats.map((s: any) => [s.status, s.count])) });
}));

mediaRouter.get('/jobs/:id', requirePermission('media:read'), ah(async (req, res) => {
  const j = await one(`SELECT j.*, c.title AS content_title, a.original_filename FROM processing_jobs j JOIN media_assets a ON a.id=j.asset_id JOIN content c ON c.id=a.content_id WHERE j.id=$1`, [parse(uuid, req.params.id)]);
  if (!j) throw notFound('Job');
  ok(res, mapJob(j));
}));

mediaRouter.post('/jobs/:id/retry', requirePermission('jobs:manage'), ah(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const job = await tx(async (c) => {
    const j = (await c.query(`SELECT * FROM processing_jobs WHERE id=$1 FOR UPDATE`, [id])).rows[0];
    if (!j) throw notFound('Job');
    if (j.status !== 'FAILED') throw conflict('Only failed jobs can be retried', 'INVALID_STATE');
    const active = (await c.query(`SELECT 1 FROM processing_jobs WHERE asset_id=$1 AND status IN ('QUEUED','RUNNING')`, [j.asset_id])).rowCount;
    if (active) throw conflict('Another job is already active for this asset', 'DUPLICATE_JOB');
    const r = (await c.query(`UPDATE processing_jobs SET status='QUEUED', max_attempts=attempts+3, finished_at=NULL, updated_at=now() WHERE id=$1 RETURNING *`, [id])).rows[0];
    await c.query(`UPDATE media_assets SET status='UPLOADED', error=NULL, updated_at=now() WHERE id=$1`, [j.asset_id]);
    await audit({ actorId: req.user!.id, action: 'media.job_retried', entityType: 'processing_job', entityId: id, req }, c);
    return r;
  });
  await enqueueProcessing(job.id, job.attempts);
  ok(res, mapJob(job), undefined, 202);
}));

mediaRouter.post('/jobs/:id/cancel', requirePermission('jobs:manage'), ah(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const j = await one(`UPDATE processing_jobs SET status='CANCELLED', finished_at=now(), updated_at=now() WHERE id=$1 AND status='QUEUED' RETURNING *`, [id]);
  if (!j) throw conflict('Only queued jobs can be cancelled', 'INVALID_STATE');
  await query(`UPDATE media_assets SET status='FAILED', error='Processing cancelled by operator' WHERE id=$1`, [j.asset_id]);
  await audit({ actorId: req.user!.id, action: 'media.job_cancelled', entityType: 'processing_job', entityId: id, req });
  ok(res, mapJob(j));
}));

// Poster / backdrop images (not protected content).
const imageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
const IMAGE_TYPES: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
mediaRouter.post('/images', requirePermission('content:write'), imageUpload.single('file'), ah(async (req, res) => {
  const f = req.file;
  if (!f) throw unprocessable('Attach an image in the "file" field', 'FILE_REQUIRED');
  const ext = IMAGE_TYPES[f.mimetype];
  const magicOk = (f.buffer[0] === 0xff && f.buffer[1] === 0xd8) || f.buffer.subarray(1, 4).toString() === 'PNG' || f.buffer.subarray(8, 12).toString() === 'WEBP';
  if (!ext || !magicOk) throw unprocessable('Only JPEG, PNG or WebP images are accepted', 'INVALID_IMAGE');
  const key = `images/${crypto.randomUUID()}${ext}`;
  const tmp = path.join(os.tmpdir(), key.replace('/', '-'));
  await fsp.writeFile(tmp, f.buffer);
  try { await storage.putFile(key, tmp, f.mimetype); } finally { await fsp.rm(tmp, { force: true }); }
  ok(res, { key, url: `/api/v1/media/${key}` }, undefined, 201);
}));

// Public, cacheable artwork
publicMediaRouter.get('/images/:name', ah(async (req, res) => {
  const name = String(req.params.name);
  if (!/^[0-9a-f-]{36}\.(jpg|png|webp)$/.test(name)) throw notFound('Image');
  const key = `images/${name}`;
  const st = await storage.stat(key);
  if (!st) throw notFound('Image');
  res.setHeader('content-type', name.endsWith('.png') ? 'image/png' : name.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
  res.setHeader('cache-control', 'public, max-age=86400');
  (await storage.read(key)).pipe(res);
}));

publicMediaRouter.get('/thumbnails/:assetId', ah(async (req, res) => {
  const a = await one(`SELECT thumbnail_key FROM media_assets WHERE id=$1`, [parse(uuid, req.params.assetId)]);
  if (!a?.thumbnail_key) throw notFound('Thumbnail');
  res.setHeader('content-type', 'image/jpeg');
  res.setHeader('cache-control', 'public, max-age=3600');
  (await storage.read(a.thumbnail_key)).pipe(res);
}));

// Procedural artwork for titles without uploaded artwork (original, generated per title).
publicMediaRouter.get('/artwork/:slug/:kind', ah(async (req, res) => {
  const slug = String(req.params.slug);
  const kind = String(req.params.kind).replace(/\.svg$/, '');
  if (!/^[a-z0-9-]{1,100}$/.test(slug) || !['poster', 'backdrop'].includes(kind)) throw notFound('Artwork');
  const c = await one(`SELECT c.title, c.tier, (SELECT string_agg(g.name, ' · ' ORDER BY g.name) FROM content_genres cg JOIN genres g ON g.id=cg.genre_id WHERE cg.content_id=COALESCE(c.parent_id, c.id)) AS genres FROM content c WHERE c.slug=$1`, [slug]);
  if (!c) throw notFound('Artwork');
  res.setHeader('content-type', 'image/svg+xml');
  res.setHeader('cache-control', 'public, max-age=86400');
  res.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'");
  res.send(artworkSvg({ slug, title: c.title, kind: kind as 'poster' | 'backdrop', tagline: c.genres ?? undefined, tier: c.tier }));
}));
