import { beforeAll, describe, expect, it } from 'vitest';
import { api, bearer, login, one, resetDb } from './helpers.js';

describe('Authentication, refresh rotation & RBAC', () => {
  beforeAll(resetDb);

  it('logs in with valid credentials and returns user + permissions', async () => {
    const r = await api().post('/api/v1/auth/login').send({ email: 'EDITOR@streamsphere.dev', password: 'Editor@123' });
    expect(r.status).toBe(200);
    expect(r.body.data.user.role).toBe('CONTENT_EDITOR');
    expect(r.body.data.user.permissions).toContain('content:write');
    expect(r.body.data.accessToken).toBeTruthy();
    expect(r.body.data).not.toHaveProperty('refreshToken');
    expect(r.headers['set-cookie'][0]).toMatch(/ss_refresh=.*HttpOnly/);
  });

  it('rejects bad credentials with a generic error and audits the failure', async () => {
    const r = await api().post('/api/v1/auth/login').send({ email: 'viewer@streamsphere.dev', password: 'wrong-password1' });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(await one(`SELECT 1 FROM audit_logs WHERE action='auth.login_failed'`)).toBeTruthy();
  });

  it('validates registration input and prevents duplicate emails', async () => {
    const bad = await api().post('/api/v1/auth/register').send({ email: 'not-an-email', password: 'short', displayName: '' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.length).toBeGreaterThanOrEqual(3);
    const ok = await api().post('/api/v1/auth/register').send({ email: 'new.user@example.com', password: 'Passw0rd!', displayName: 'New User' });
    expect(ok.status).toBe(201);
    expect(ok.body.data.user.role).toBe('VIEWER'); // role cannot be self-assigned
    const dup = await api().post('/api/v1/auth/register').send({ email: 'new.user@example.com', password: 'Passw0rd!', displayName: 'Again' });
    expect(dup.status).toBe(409);
    expect(await one(`SELECT 1 FROM email_outbox WHERE template='welcome' AND to_email='new.user@example.com'`)).toBeTruthy();
  });

  it('rotates refresh tokens and detects reuse of a rotated token (revokes the family)', async () => {
    const l = await api().post('/api/v1/auth/login').send({ email: 'viewer@streamsphere.dev', password: 'Viewer@123' });
    const cookie = (response: any) => {
      const setCookie = response.headers['set-cookie'];
      if (!Array.isArray(setCookie) || !setCookie[0]) throw new Error('Refresh cookie was not set');
      return setCookie[0].split(';', 1)[0];
    };
    const rt1Cookie = cookie(l);
    expect(l.body.data).not.toHaveProperty('refreshToken');
    const r2 = await api().post('/api/v1/auth/refresh').set('Cookie', rt1Cookie).send({});
    expect(r2.status).toBe(200);
    const rt2Cookie = cookie(r2);
    expect(r2.body.data).not.toHaveProperty('refreshToken');
    expect(rt2Cookie).not.toBe(rt1Cookie);
    const reuse = await api().post('/api/v1/auth/refresh').set('Cookie', rt1Cookie).send({});
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('REFRESH_REUSED');
    const afterTheft = await api().post('/api/v1/auth/refresh').set('Cookie', rt2Cookie).send({});
    expect(afterTheft.status).toBe(401); // whole family revoked
  });

  it('logout-all invalidates existing access tokens immediately', async () => {
    const t = await login('family');
    expect((await api().get('/api/v1/auth/me').set(bearer(t))).status).toBe(200);
    expect((await api().post('/api/v1/auth/logout-all').set(bearer(t))).status).toBe(200);
    const after = await api().get('/api/v1/auth/me').set(bearer(t));
    expect(after.status).toBe(401);
    expect(after.body.error.code).toBe('TOKEN_REVOKED');
  });

  it('rejects malformed tokens and missing auth', async () => {
    expect((await api().get('/api/v1/auth/me')).status).toBe(401);
    expect((await api().get('/api/v1/auth/me').set('Authorization', 'Bearer abc.def.ghi')).body.error.code).toBe('INVALID_TOKEN');
  });

  it.each([
    ['viewer', 'get', '/api/v1/admin/catalog/content', 403],
    ['viewer', 'get', '/api/v1/admin/users', 403],
    ['editor', 'get', '/api/v1/admin/users', 403],
    ['editor', 'get', '/api/v1/media/jobs', 200],
    ['editor', 'get', '/api/v1/admin/subscriptions', 403],
    ['mediaops', 'get', '/api/v1/media/jobs', 200],
    ['mediaops', 'post', '/api/v1/admin/catalog/content', 403],
    ['support', 'get', '/api/v1/admin/subscriptions', 200],
    ['support', 'get', '/api/v1/admin/users', 200],
    ['support', 'get', '/api/v1/media/assets', 403],
    ['admin', 'get', '/api/v1/admin/users', 200],
    ['admin', 'get', '/api/v1/admin/audit', 200],
  ] as const)('RBAC: %s %s %s -> %i', async (who, method, path, status) => {
    const t = await login(who);
    const r = await (api() as any)[method](path).set(bearer(t)).send({});
    expect(r.status).toBe(status);
  });

  it('role changes by an admin take effect on existing tokens and are audited', async () => {
    const admin = await login('admin');
    const editorToken = await login('editor');
    const editor = await one(`SELECT id FROM users WHERE email='editor@streamsphere.dev'`);
    const r = await api().patch(`/api/v1/admin/users/${editor!.id}`).set(bearer(admin)).send({ role: 'VIEWER' });
    expect(r.status).toBe(200);
    expect((await api().get('/api/v1/admin/catalog/content').set(bearer(editorToken))).status).toBe(401);
    expect(await one(`SELECT 1 FROM audit_logs WHERE action='user.updated' AND severity='SECURITY'`)).toBeTruthy();
    const self = await one(`SELECT id FROM users WHERE email='admin@streamsphere.dev'`);
    expect((await api().patch(`/api/v1/admin/users/${self!.id}`).set(bearer(admin)).send({ status: 'DISABLED' })).status).toBe(403);
  });

  it('changing password requires the current password and revokes other sessions', async () => {
    const t = await login('free');
    const wrong = await api().post('/api/v1/auth/change-password').set(bearer(t)).send({ currentPassword: 'nope', newPassword: 'NewPass123' });
    expect(wrong.status).toBe(401);
    const ok = await api().post('/api/v1/auth/change-password').set(bearer(t)).send({ currentPassword: 'Viewer@123', newPassword: 'NewPass123' });
    expect(ok.status).toBe(200);
    expect((await api().get('/api/v1/auth/me').set(bearer(t))).status).toBe(401);
    expect((await api().post('/api/v1/auth/login').send({ email: 'free@streamsphere.dev', password: 'NewPass123' })).status).toBe(200);
  });
});
