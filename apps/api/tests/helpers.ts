import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { seed, DEMO_PASSWORDS } from '../src/db/seed.js';
import { one, pool } from '../src/lib/db.js';
import { config } from '../src/lib/config.js';

export const app = createApp();
export const api = () => request(app);
export { pool, one, DEMO_PASSWORDS };

export const ACCOUNTS = {
  viewer: ['viewer@streamsphere.dev', DEMO_PASSWORDS.viewer],
  family: ['family@streamsphere.dev', DEMO_PASSWORDS.viewer],
  free: ['free@streamsphere.dev', DEMO_PASSWORDS.viewer],
  expired: ['expired@streamsphere.dev', DEMO_PASSWORDS.viewer],
  editor: ['editor@streamsphere.dev', DEMO_PASSWORDS.editor],
  mediaops: ['mediaops@streamsphere.dev', DEMO_PASSWORDS.mediaops],
  support: ['support@streamsphere.dev', DEMO_PASSWORDS.support],
  admin: ['admin@streamsphere.dev', DEMO_PASSWORDS.admin],
} as const;

export async function resetDb() { await seed(() => undefined); }

export async function login(who: keyof typeof ACCOUNTS) {
  const [email, password] = ACCOUNTS[who];
  const r = await api().post('/api/v1/auth/login').send({ email, password });
  if (r.status !== 200) throw new Error(`login failed for ${who}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.data.accessToken as string;
}

export const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

export async function contentId(slug: string) {
  return (await one(`SELECT id FROM content WHERE slug=$1`, [slug]))!.id as string;
}

export const SAMPLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../sample-media');

/** Fake FastAPI media service so API tests are deterministic. Modes simulate success and failure paths. */
export const fakeMedia = { mode: 'ok' as 'ok' | 'invalid' | 'error' | 'slow', calls: 0, recoCalls: 0 };
let server: Server | null = null;
export async function startFakeMedia() {
  const f = express();
  f.use(express.json({ limit: '5mb' }));
  f.get('/health', (_req, res) => res.json({ status: 'ok' }));
  f.post('/v1/media/process', (req, res) => {
    fakeMedia.calls++;
    if (req.header('x-internal-token') !== config.MEDIA_SERVICE_TOKEN) return res.status(401).json({ error: { code: 'UNAUTHORIZED' } });
    if (fakeMedia.mode === 'invalid') return res.status(422).json({ error: { code: 'INVALID_MEDIA', message: 'Media validation failed' } });
    if (fakeMedia.mode === 'error') return res.status(500).json({ error: { code: 'TRANSCODE_FAILED', message: 'FFmpeg crashed' } });
    const out = path.join(config.WORK_DIR, req.body.output_dir);
    fs.mkdirSync(out, { recursive: true });
    const renditions = req.body.renditions.map((label: string) => {
      const p = path.join(out, `${label}.mp4`);
      fs.copyFileSync(path.join(config.WORK_DIR, req.body.source_path), p);
      return { label, width: 640, height: Number(label.replace('p', '')), bitrate_kbps: 500, path: path.relative(config.WORK_DIR, p), size_bytes: fs.statSync(p).size, passthrough: true };
    });
    fs.copyFileSync(path.join(SAMPLE, 'renditions/horizon/thumbnail.jpg'), path.join(out, 'thumbnail.jpg'));
    res.json({ job_id: req.body.job_id, status: 'SUCCEEDED', transcoder: 'passthrough-fallback', cached: false, elapsed_ms: 1,
      metadata: { duration_sec: 16, width: 1280, height: 720, video_codec: 'h264', audio_codec: 'aac', size_bytes: 1, format: 'mp4' },
      thumbnail_path: path.relative(config.WORK_DIR, path.join(out, 'thumbnail.jpg')), renditions });
  });
  f.post('/v1/recommendations', (req, res) => {
    fakeMedia.recoCalls++;
    if (fakeMedia.mode !== 'ok') return res.status(500).json({ error: { code: 'BOOM' } });
    const items = req.body.candidates.slice(0, req.body.limit).map((c: any, i: number) => ({ content_id: c.content_id, score: 1 - i / 100, reasons: ['Because you watch Sci Fi'] }));
    res.json({ strategy: req.body.history.length ? 'personalized' : 'popularity-fallback', items, profile: {} });
  });
  f.post('/v1/analytics/summary', (req, res) => {
    if (fakeMedia.mode !== 'ok') return res.status(503).json({ error: { code: 'DOWN' } });
    const ids = [...new Set(req.body.events.map((e: any) => e.content_id))];
    res.json({ window_days: req.body.window_days, total_watch_minutes: 10, active_viewers: 3, total_views: req.body.events.length, avg_minutes_per_viewer: 1, top_content: ids.slice(0, 3).map((id) => ({ content_id: id, views: 1, unique_viewers: 1, watch_minutes: 1, avg_completion: 0.5 })), genres: [], daily: [] });
  });
  await new Promise<void>((resolve) => { server = f.listen(18765, '127.0.0.1', () => resolve()); });
}
export async function stopFakeMedia() {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
}
