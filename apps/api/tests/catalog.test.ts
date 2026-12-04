import { beforeAll, describe, expect, it } from 'vitest';
import { api, bearer, contentId, login, one, resetDb } from './helpers.js';

describe('Catalog & content administration', () => {
  let editor: string;
  beforeAll(async () => { await resetDb(); editor = await login('editor'); });

  it('lists only published movies/series publicly with pagination metadata', async () => {
    const r = await api().get('/api/v1/catalog/content?pageSize=5');
    expect(r.status).toBe(200);
    expect(r.body.data).toHaveLength(5);
    expect(r.body.meta).toMatchObject({ page: 1, pageSize: 5, total: 19 });
    expect(r.body.data.every((c: any) => c.status === 'PUBLISHED' && c.type !== 'EPISODE')).toBe(true);
    const all = await api().get('/api/v1/catalog/content?pageSize=100');
    expect(all.body.data.find((c: any) => c.slug === 'project-halcyon')).toBeUndefined();
  });

  it('filters by genre, type, tier and searches title/cast', async () => {
    const scifi = await api().get('/api/v1/catalog/content?genre=sci-fi&pageSize=50');
    expect(scifi.body.data.length).toBeGreaterThan(2);
    expect(scifi.body.data.every((c: any) => c.genres.some((g: any) => g.slug === 'sci-fi'))).toBe(true);
    const series = await api().get('/api/v1/catalog/content?type=SERIES');
    expect(series.body.meta.total).toBe(3);
    const free = await api().get('/api/v1/catalog/content?tier=FREE&pageSize=50');
    expect(free.body.data.every((c: any) => c.tier === 'FREE')).toBe(true);
    const search = await api().get('/api/v1/catalog/content?q=monsoon');
    expect(search.body.data.map((c: any) => c.slug)).toEqual(expect.arrayContaining(['neon-monsoon', 'monsoon-express']));
    const cast = await api().get('/api/v1/catalog/content?q=Kabir');
    expect(cast.body.data[0].slug).toBe('neon-monsoon');
  });

  it('rejects invalid query parameters', async () => {
    const r = await api().get('/api/v1/catalog/content?pageSize=1000&sort=bogus');
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('BAD_REQUEST');
  });

  it('serves the home rails and series detail with episodes', async () => {
    const home = await api().get('/api/v1/catalog/home');
    expect(home.body.data.featured.length).toBeGreaterThan(0);
    expect(home.body.data.trending.length).toBeGreaterThan(0);
    const s = await api().get('/api/v1/catalog/content/signal-lost');
    expect(s.body.data.episodes).toHaveLength(4);
    expect(s.body.data.episodes[0]).toMatchObject({ seasonNumber: 1, episodeNumber: 1, tier: 'FREE' });
  });

  it('hides drafts from viewers but shows them to editors', async () => {
    expect((await api().get('/api/v1/catalog/content/project-halcyon')).status).toBe(404);
    const viewer = await login('viewer');
    expect((await api().get('/api/v1/catalog/content/project-halcyon').set(bearer(viewer))).status).toBe(404);
    expect((await api().get('/api/v1/catalog/content/project-halcyon').set(bearer(editor))).status).toBe(200);
  });

  it('editor creates, updates (optimistic concurrency) and deletes a draft title', async () => {
    const genre = await one(`SELECT id FROM genres WHERE slug='drama'`);
    const created = await api().post('/api/v1/admin/catalog/content').set(bearer(editor)).send({
      type: 'MOVIE', title: 'The Long Platform', synopsis: 'A station master counts trains.', releaseYear: 2026, tier: 'FREE', genreIds: [genre!.id], cast: ['A. Actor'],
    });
    expect(created.status).toBe(201);
    const c = created.body.data;
    expect(c).toMatchObject({ slug: 'the-long-platform', status: 'DRAFT', version: 1 });
    expect(c.genres[0].slug).toBe('drama');

    const upd = await api().patch(`/api/v1/admin/catalog/content/${c.id}`).set(bearer(editor)).send({ version: 1, title: 'The Longest Platform' });
    expect(upd.status).toBe(200);
    expect(upd.body.data.version).toBe(2);
    const stale = await api().patch(`/api/v1/admin/catalog/content/${c.id}`).set(bearer(editor)).send({ version: 1, title: 'Lost update' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    const publish = await api().post(`/api/v1/admin/catalog/content/${c.id}/publish`).set(bearer(editor));
    expect(publish.status).toBe(422);
    expect(publish.body.error.code).toBe('NOT_PUBLISHABLE');

    expect((await api().delete(`/api/v1/admin/catalog/content/${c.id}`).set(bearer(editor))).status).toBe(204);
    expect(await one(`SELECT 1 FROM audit_logs WHERE action='content.deleted' AND entity_id=$1`, [c.id])).toBeTruthy();
  });

  it('validates content input (episodes need a series parent, slug conflicts)', async () => {
    const bad = await api().post('/api/v1/admin/catalog/content').set(bearer(editor)).send({ type: 'EPISODE', title: '' });
    expect(bad.status).toBe(400);
    const movie = await contentId('neon-monsoon');
    const wrongParent = await api().post('/api/v1/admin/catalog/content').set(bearer(editor)).send({ type: 'EPISODE', title: 'Ep', parentId: movie, seasonNumber: 1, episodeNumber: 1 });
    expect(wrongParent.body.error.code).toBe('INVALID_PARENT');
    const dupSlug = await api().post('/api/v1/admin/catalog/content').set(bearer(editor)).send({ type: 'MOVIE', title: 'x', slug: 'neon-monsoon' });
    expect(dupSlug.status).toBe(409);
    const series = await contentId('signal-lost');
    const dupEp = await api().post('/api/v1/admin/catalog/content').set(bearer(editor)).send({ type: 'EPISODE', title: 'Clash', parentId: series, seasonNumber: 1, episodeNumber: 1 });
    expect(dupEp.status).toBe(409);
  });

  it('cannot delete published content; unpublish/publish round-trip works for titles with ready media', async () => {
    const id = await contentId('paper-kites');
    expect((await api().delete(`/api/v1/admin/catalog/content/${id}`).set(bearer(editor))).status).toBe(409);
    expect((await api().post(`/api/v1/admin/catalog/content/${id}/unpublish`).set(bearer(editor))).body.data.status).toBe('DRAFT');
    expect((await api().post(`/api/v1/admin/catalog/content/${id}/publish`).set(bearer(editor))).body.data.status).toBe('PUBLISHED');
  });

  it('viewer cannot write catalog data and the denial is audited', async () => {
    const viewer = await login('viewer');
    const r = await api().post('/api/v1/admin/catalog/content').set(bearer(viewer)).send({ type: 'MOVIE', title: 'Hack' });
    expect(r.status).toBe(403);
    expect(await one(`SELECT 1 FROM audit_logs WHERE action='authz.denied' AND entity_id='content:write'`)).toBeTruthy();
  });

  it('manages genres and categories', async () => {
    const g = await api().post('/api/v1/admin/catalog/genres').set(bearer(editor)).send({ name: 'Musical' });
    expect(g.status).toBe(201);
    expect(g.body.data.slug).toBe('musical');
    expect((await api().post('/api/v1/admin/catalog/genres').set(bearer(editor)).send({ name: 'Musical' })).status).toBe(409);
    expect((await api().delete(`/api/v1/admin/catalog/genres/${g.body.data.id}`).set(bearer(editor))).status).toBe(204);
    const cats = await api().get('/api/v1/catalog/categories');
    expect(cats.body.data.length).toBe(5);
  });

  it('serves procedural artwork safely', async () => {
    const r = await api().get('/api/v1/media/artwork/neon-monsoon/poster.svg');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('image/svg+xml');
    expect((await api().get('/api/v1/media/artwork/..%2Fetc/poster.svg')).status).toBe(404);
  });
});
