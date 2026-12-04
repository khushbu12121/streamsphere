import { beforeAll, describe, expect, it } from 'vitest';
import { api, bearer, contentId, login, resetDb } from './helpers.js';

describe('Favorites, playlists, history', () => {
  let t: string;
  beforeAll(async () => { await resetDb(); t = await login('viewer'); });

  it('adds/removes favorites idempotently', async () => {
    const id = await contentId('iron-raga');
    expect((await api().put(`/api/v1/library/favorites/${id}`).set(bearer(t))).status).toBe(200);
    expect((await api().put(`/api/v1/library/favorites/${id}`).set(bearer(t))).status).toBe(200);
    const list = await api().get('/api/v1/library/favorites').set(bearer(t));
    expect(list.body.data.filter((x: any) => x.id === id)).toHaveLength(1);
    await api().delete(`/api/v1/library/favorites/${id}`).set(bearer(t));
    const after = await api().get('/api/v1/library/favorites').set(bearer(t));
    expect(after.body.data.find((x: any) => x.id === id)).toBeUndefined();
    expect((await api().put(`/api/v1/library/favorites/${await contentId('project-halcyon')}`).set(bearer(t))).status).toBe(404);
  });

  it('playlist CRUD with ordering and duplicate protection', async () => {
    const p = await api().post('/api/v1/library/playlists').set(bearer(t)).send({ name: 'Rainy Day', description: 'cosy' });
    expect(p.status).toBe(201);
    const pid = p.body.data.id;
    expect((await api().post('/api/v1/library/playlists').set(bearer(t)).send({ name: 'Rainy Day' })).status).toBe(409);
    const a = await contentId('saffron-skies'); const b = await contentId('paper-kites');
    expect((await api().post(`/api/v1/library/playlists/${pid}/items`).set(bearer(t)).send({ contentId: a })).status).toBe(201);
    expect((await api().post(`/api/v1/library/playlists/${pid}/items`).set(bearer(t)).send({ contentId: b })).status).toBe(201);
    expect((await api().post(`/api/v1/library/playlists/${pid}/items`).set(bearer(t)).send({ contentId: a })).body.error.code).toBe('ALREADY_IN_PLAYLIST');
    expect((await api().put(`/api/v1/library/playlists/${pid}/order`).set(bearer(t)).send({ contentIds: [b, a] })).status).toBe(200);
    const got = await api().get(`/api/v1/library/playlists/${pid}`).set(bearer(t));
    expect(got.body.data.items.map((i: any) => i.id)).toEqual([b, a]);
    expect((await api().put(`/api/v1/library/playlists/${pid}/order`).set(bearer(t)).send({ contentIds: [a] })).body.error.code).toBe('ORDER_MISMATCH');
    expect((await api().delete(`/api/v1/library/playlists/${pid}/items/${a}`).set(bearer(t))).status).toBe(204);
    expect((await api().patch(`/api/v1/library/playlists/${pid}`).set(bearer(t)).send({ name: 'Monsoon Mood' })).body.data.name).toBe('Monsoon Mood');
    expect((await api().delete(`/api/v1/library/playlists/${pid}`).set(bearer(t))).status).toBe(204);
  });

  it("users cannot read or modify someone else's playlist (resource-level authorization)", async () => {
    const mine = (await api().get('/api/v1/library/playlists').set(bearer(t))).body.data[0];
    const other = await login('family');
    expect((await api().get(`/api/v1/library/playlists/${mine.id}`).set(bearer(other))).status).toBe(404);
    expect((await api().delete(`/api/v1/library/playlists/${mine.id}`).set(bearer(other))).status).toBe(404);
    expect((await api().post(`/api/v1/library/playlists/${mine.id}/items`).set(bearer(other)).send({ contentId: await contentId('iron-raga') })).status).toBe(404);
  });

  it('returns watch history and continue-watching for the user only', async () => {
    const h = await api().get('/api/v1/playback/history?pageSize=10').set(bearer(t));
    expect(h.body.meta.total).toBeGreaterThanOrEqual(3);
    const cw = await api().get('/api/v1/playback/continue-watching').set(bearer(t));
    expect(cw.body.data.map((x: any) => x.slug)).toEqual(expect.arrayContaining(['neon-monsoon', 'signal-lost-s1e2']));
    const free = await login('free');
    expect((await api().get('/api/v1/playback/continue-watching').set(bearer(free))).body.data).toHaveLength(0);
  });
});
