import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, bearer, contentId, fakeMedia, login, one, resetDb, SAMPLE, startFakeMedia, stopFakeMedia } from './helpers.js';
import { waitForInlineJobs } from '../src/lib/queue.js';

const video = fs.readFileSync(path.join(SAMPLE, 'sample-horizon.mp4'));

async function initiate(token: string, cid: string, overrides: Record<string, unknown> = {}) {
  return api().post('/api/v1/media/uploads').set(bearer(token)).send({ contentId: cid, filename: 'clip.mp4', mimeType: 'video/mp4', sizeBytes: video.length, ...overrides });
}
async function upload(token: string, assetId: string, bytes: Buffer = video) {
  return api().put(`/api/v1/media/uploads/${assetId}/file`).set(bearer(token)).set('content-type', 'application/octet-stream').send(bytes);
}

describe('Media upload, processing jobs and retry safety', () => {
  let ops: string; let cid: string;
  beforeAll(startFakeMedia);
  afterAll(stopFakeMedia);
  beforeEach(async () => { await resetDb(); fakeMedia.mode = 'ok'; fakeMedia.calls = 0; ops = await login('mediaops'); cid = await contentId('project-halcyon'); });

  it('initiate -> upload -> complete -> processed -> publishable', async () => {
    const i = await initiate(ops, cid);
    expect(i.status).toBe(201);
    expect(i.body.data.upload.method).toBe('PUT');
    const id = i.body.data.asset.id;
    const u = await upload(ops, id);
    expect(u.status).toBe(200);
    expect(u.body.data.checksumSha256).toMatch(/^[a-f0-9]{64}$/);
    const c = await api().post(`/api/v1/media/uploads/${id}/complete`).set(bearer(ops));
    expect(c.status).toBe(202);
    await waitForInlineJobs();
    const a = await api().get(`/api/v1/media/assets/${id}`).set(bearer(ops));
    expect(a.body.data.status).toBe('READY');
    expect(a.body.data.renditions.map((r: any) => r.label)).toEqual(['720p', '360p']);
    expect(a.body.data.jobs[0]).toMatchObject({ status: 'SUCCEEDED', attempts: 1 });
    expect((await api().get(`/api/v1/media/thumbnails/${id}`)).status).toBe(200);
    const editor = await login('editor');
    expect((await api().post(`/api/v1/admin/catalog/content/${cid}/publish`).set(bearer(editor))).body.data.status).toBe('PUBLISHED');
  });

  it('duplicate completion requests create exactly one processing job', async () => {
    const id = (await initiate(ops, cid)).body.data.asset.id;
    await upload(ops, id);
    const results = await Promise.all([1, 2, 3].map(() => api().post(`/api/v1/media/uploads/${id}/complete`).set(bearer(ops))));
    expect(results.filter((r) => r.status === 202)).toHaveLength(1);
    expect(results.every((r) => r.body.data.job.id === results[0].body.data.job.id)).toBe(true);
    await waitForInlineJobs();
    expect((await one(`SELECT COUNT(*)::int n FROM processing_jobs WHERE asset_id=$1`, [id]))!.n).toBe(1);
    expect(fakeMedia.calls).toBe(1);
  });

  it('a second active job for the same asset is rejected (DB-enforced) and reprocess works once idle', async () => {
    const id = (await initiate(ops, cid)).body.data.asset.id;
    await upload(ops, id);
    await api().post(`/api/v1/media/uploads/${id}/complete`).set(bearer(ops));
    await waitForInlineJobs();
    const first = await api().post(`/api/v1/media/assets/${id}/reprocess`).set(bearer(ops));
    expect(first.status).toBe(202);
    const dup = await api().post(`/api/v1/media/assets/${id}/reprocess`).set(bearer(ops));
    expect([409]).toContain(dup.status);
    await waitForInlineJobs();
    expect((await one(`SELECT COUNT(*)::int n FROM processing_jobs WHERE asset_id=$1 AND status='SUCCEEDED'`, [id]))!.n).toBe(2);
  });

  it('re-running a succeeded job is a no-op (idempotent worker)', async () => {
    const { runProcessingJob } = await import('../src/worker/processor.js');
    const id = (await initiate(ops, cid)).body.data.asset.id;
    await upload(ops, id);
    const job = (await api().post(`/api/v1/media/uploads/${id}/complete`).set(bearer(ops))).body.data.job;
    await waitForInlineJobs();
    const calls = fakeMedia.calls;
    expect(await runProcessingJob(job.id)).toEqual({ retry: false });
    expect(fakeMedia.calls).toBe(calls);
    expect((await one(`SELECT COUNT(*)::int n FROM renditions WHERE asset_id=$1`, [id]))!.n).toBe(2);
  });

  it('rejects unsupported types, oversized files and non-video bytes', async () => {
    expect((await initiate(ops, cid, { mimeType: 'application/pdf' })).body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
    expect((await initiate(ops, cid, { sizeBytes: 50 * 1024 * 1024 })).status).toBe(413);
    const bad = fs.readFileSync(path.join(SAMPLE, 'invalid-not-a-video.mp4'));
    const id = (await initiate(ops, cid, { sizeBytes: bad.length })).body.data.asset.id;
    const u = await upload(ops, id, bad);
    expect(u.status).toBe(422);
    expect(u.body.error.code).toBe('INVALID_MEDIA');
    expect((await one(`SELECT status FROM media_assets WHERE id=$1`, [id]))!.status).toBe('FAILED');
  });

  it('failed uploads: complete without bytes, bytes larger than declared, wrong target', async () => {
    const id = (await initiate(ops, cid)).body.data.asset.id;
    const c = await api().post(`/api/v1/media/uploads/${id}/complete`).set(bearer(ops));
    expect(c.status).toBe(409);
    expect(c.body.error.code).toBe('UPLOAD_INCOMPLETE');
    const small = (await initiate(ops, cid, { sizeBytes: 1000 })).body.data.asset.id;
    expect((await upload(ops, small)).status).toBe(413);
    const series = await contentId('signal-lost');
    expect((await initiate(ops, series)).body.error.code).toBe('INVALID_TARGET');
    const short = (await initiate(ops, cid, { sizeBytes: video.length + 10 })).body.data.asset.id;
    await upload(ops, short);
    expect((await api().post(`/api/v1/media/uploads/${short}/complete`).set(bearer(ops))).body.error.code).toBe('SIZE_MISMATCH');
  });

  it('invalid media detected by the media service fails permanently without retries', async () => {
    fakeMedia.mode = 'invalid';
    const id = (await initiate(ops, cid)).body.data.asset.id;
    await upload(ops, id);
    await api().post(`/api/v1/media/uploads/${id}/complete`).set(bearer(ops));
    await waitForInlineJobs();
    const job = await one(`SELECT status, attempts, last_error FROM processing_jobs WHERE asset_id=$1`, [id]);
    expect(job).toMatchObject({ status: 'FAILED', attempts: 1 });
    expect((await one(`SELECT status FROM media_assets WHERE id=$1`, [id]))!.status).toBe('FAILED');
  });

  it('transient failures are retried up to max_attempts, then an operator can retry the failed job', async () => {
    fakeMedia.mode = 'error';
    const id = (await initiate(ops, cid)).body.data.asset.id;
    await upload(ops, id);
    const job = (await api().post(`/api/v1/media/uploads/${id}/complete`).set(bearer(ops))).body.data.job;
    await waitForInlineJobs();
    const failed = await one(`SELECT status, attempts FROM processing_jobs WHERE id=$1`, [job.id]);
    expect(failed).toMatchObject({ status: 'FAILED', attempts: 3 });
    expect(await one(`SELECT 1 FROM audit_logs WHERE action='media.processing_failed'`)).toBeTruthy();

    fakeMedia.mode = 'ok';
    const editor = await login('editor');
    expect((await api().post(`/api/v1/media/jobs/${job.id}/retry`).set(bearer(editor))).status).toBe(403); // jobs:manage only
    const r = await api().post(`/api/v1/media/jobs/${job.id}/retry`).set(bearer(ops));
    expect(r.status).toBe(202);
    await waitForInlineJobs();
    expect((await one(`SELECT status FROM processing_jobs WHERE id=$1`, [job.id]))!.status).toBe('SUCCEEDED');
    expect((await api().post(`/api/v1/media/jobs/${job.id}/retry`).set(bearer(ops))).body.error.code).toBe('INVALID_STATE');
  });

  it('only media roles can upload; job list exposes status counts', async () => {
    const viewer = await login('viewer');
    expect((await initiate(viewer, cid)).status).toBe(403);
    const jobs = await api().get('/api/v1/media/jobs').set(bearer(ops));
    expect(jobs.status).toBe(200);
    expect(jobs.body.meta.stats.SUCCEEDED).toBeGreaterThan(0);
  });
});
