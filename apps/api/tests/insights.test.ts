import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, bearer, fakeMedia, login, resetDb, startFakeMedia, stopFakeMedia } from './helpers.js';

describe('Recommendations, analytics, audit & operational endpoints', () => {
  beforeAll(async () => { await resetDb(); await startFakeMedia(); });
  afterAll(stopFakeMedia);
  beforeEach(() => { fakeMedia.mode = 'ok'; });

  it('returns personalized recommendations from the analytics service', async () => {
    const t = await login('viewer');
    const r = await api().get('/api/v1/recommendations?limit=5').set(bearer(t));
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ source: 'analytics-service', strategy: 'personalized' });
    expect(r.body.data.items).toHaveLength(5);
    expect(r.body.data.items[0].reasons.length).toBeGreaterThan(0);
  });

  it('anonymous/new users get the popularity fallback strategy', async () => {
    const r = await api().get('/api/v1/recommendations');
    expect(r.body.data.strategy).toBe('popularity-fallback');
  });

  it('falls back to API-side popularity ranking when the analytics service fails', async () => {
    fakeMedia.mode = 'error';
    const t = await login('viewer');
    const r = await api().get('/api/v1/recommendations?limit=4').set(bearer(t));
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ source: 'api-fallback', strategy: 'popularity' });
    expect(r.body.data.items).toHaveLength(4);
    const pops = r.body.data.items.map((i: any) => i.popularity);
    expect([...pops].sort((a, b) => b - a)).toEqual(pops);
  });

  it('analytics overview combines SQL KPIs and service viewing stats; degrades gracefully', async () => {
    const admin = await login('admin');
    const ok = await api().get('/api/v1/admin/analytics/overview?days=30').set(bearer(admin));
    expect(ok.status).toBe(200);
    expect(ok.body.data.kpis.paying_subscribers).toBeGreaterThan(0);
    expect(ok.body.data.viewing.top_content[0].title).toBeTruthy();
    expect(ok.body.data.degraded).toBe(false);
    fakeMedia.mode = 'error';
    const deg = await api().get('/api/v1/admin/analytics/overview?days=7').set(bearer(admin));
    expect(deg.body.data).toMatchObject({ degraded: true, viewing: null });
    const viewer = await login('viewer');
    expect((await api().get('/api/v1/admin/analytics/overview').set(bearer(viewer))).status).toBe(403);
  });

  it('audit log is filterable and restricted', async () => {
    const admin = await login('admin');
    const r = await api().get('/api/v1/admin/audit?action=auth.&pageSize=5').set(bearer(admin));
    expect(r.body.data.every((a: any) => a.action.startsWith('auth.'))).toBe(true);
    const editor = await login('editor');
    expect((await api().get('/api/v1/admin/audit').set(bearer(editor))).status).toBe(403);
  });

  it('system status reports dependency health for incident response', async () => {
    const admin = await login('admin');
    const r = await api().get('/api/v1/admin/system/status').set(bearer(admin));
    expect(r.body.data.dependencies.database.ok).toBe(true);
    expect(r.body.data.dependencies.mediaService.ok).toBe(true);
    await stopFakeMedia();
    const down = await api().get('/api/v1/admin/system/status').set(bearer(admin));
    expect(down.body.data.dependencies.mediaService.ok).toBe(false);
    await startFakeMedia();
  });
});

describe('API conventions & error handling', () => {
  it('health, readiness and metrics', async () => {
    expect((await api().get('/health')).body.status).toBe('ok');
    const ready = await api().get('/ready');
    expect([200, 503]).toContain(ready.status);
    expect(ready.body.dependencies.database.ok).toBe(true);
    const m = await api().get('/metrics');
    expect(m.text).toContain('http_requests_total');
  });

  it('propagates request IDs and uses a consistent error envelope without stack traces', async () => {
    const r = await api().get('/api/v1/does-not-exist').set('x-request-id', 'test-req-12345');
    expect(r.status).toBe(404);
    expect(r.headers['x-request-id']).toBe('test-req-12345');
    expect(r.body.error).toMatchObject({ code: 'ROUTE_NOT_FOUND', requestId: 'test-req-12345' });
    const bad = await api().post('/api/v1/auth/login').set('content-type', 'application/json').send('{bad json');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_JSON');
    expect(JSON.stringify(bad.body)).not.toMatch(/at .*\.ts/);
  });

  it('serves the OpenAPI document', async () => {
    const r = await api().get('/api/v1/openapi.json');
    expect(r.status).toBe(200);
    expect(r.body.openapi).toMatch(/^3\./);
    expect(Object.keys(r.body.paths)).toEqual(expect.arrayContaining(['/playback/sessions', '/media/uploads', '/subscriptions/checkout']));
  });
});

describe('OpenAPI spec matches implemented routes', () => {
  it('documents every /api/v1 route (and nothing that does not exist)', async () => {
    const { app } = await import('./helpers.js');
    const spec = (await api().get('/api/v1/openapi.json')).body;
    const norm = (p: string) => p.replace(/\{[^}]+\}/g, '{}').replace(/:[A-Za-z]+/g, '{}');
    const documented = new Set<string>();
    for (const [p, ops] of Object.entries<any>(spec.paths)) for (const m of Object.keys(ops)) if (m !== 'parameters') documented.add(`${m.toUpperCase()} ${norm(p)}`);
    const implemented = new Set<string>();
    const walk = (stack: any[], prefix: string) => {
      for (const layer of stack) {
        if (layer.route) {
          for (const m of Object.keys(layer.route.methods)) implemented.add(`${m.toUpperCase()} ${norm(prefix + layer.route.path)}`);
        } else if (layer.name === 'router' && layer.handle.stack) {
          const src = layer.regexp.source.replace('^\\/', '/').replace('\\/?(?=\\/|$)', '').replace(/\\\//g, '/');
          walk(layer.handle.stack, prefix + (src === '^/?(?=/|$)' ? '' : src));
        }
      }
    };
    walk((app as any)._router.stack, '');
    const api1 = [...implemented].filter((r) => r.includes('/api/v1/') && !r.includes('openapi.json')).map((r) => r.replace('/api/v1', '').replace(/(.)\/$/, '$1'));
    const missing = api1.filter((r) => !documented.has(r));
    const extra = [...documented].filter((r) => !api1.includes(r));
    expect(missing).toEqual([]);
    expect(extra).toEqual([]);
  });
});
