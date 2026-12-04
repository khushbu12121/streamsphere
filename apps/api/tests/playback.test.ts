import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import { api, bearer, contentId, login, one, pool, resetDb, startFakeMedia, stopFakeMedia } from './helpers.js';
import { config } from '../src/lib/config.js';
import { signPlaybackToken } from '../src/modules/playback.js';
import { runSubscriptionSweep } from '../src/modules/subscriptions.js';

const start = (token: string, cid: string, deviceId = 'device-test-0001') =>
  api().post('/api/v1/playback/sessions').set(bearer(token)).send({ contentId: cid, deviceId, deviceName: `Device ${deviceId}` });
const streamPath = (url: string) => url; // urls are already API-relative

describe('Playback authorization & streaming security', () => {
  beforeAll(startFakeMedia);
  afterAll(stopFakeMedia);
  beforeEach(resetDb);

  it('grants premium playback to an active subscriber and streams bytes with Range support', async () => {
    const t = await login('viewer');
    const r = await start(t, await contentId('neon-monsoon'));
    expect(r.status).toBe(201);
    expect(r.body.data.token).toBeTruthy();
    expect(r.body.data.renditions.map((x: any) => x.label)).toEqual(['720p', '360p']);
    expect(r.body.data.resumePositionSec).toBe(7);
    const s = await api().get(streamPath(r.body.data.renditions[0].url)).set('Range', 'bytes=0-99');
    expect(s.status).toBe(206);
    expect(s.headers['content-range']).toMatch(/^bytes 0-99\//);
    expect(s.headers['cache-control']).toContain('no-store');
  });

  it('denies premium content to a free user (entitlement enforced server-side) and audits it', async () => {
    const t = await login('free');
    const r = await start(t, await contentId('neon-monsoon'));
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('ENTITLEMENT_REQUIRED');
    const a = await one(`SELECT severity FROM audit_logs WHERE action='playback.entitlement_denied' ORDER BY id DESC LIMIT 1`);
    expect(a?.severity).toBe('SECURITY');
  });

  it('allows free users to watch FREE titles and FREE pilot episodes, capped at their plan quality', async () => {
    const t = await login('free');
    const movie = await start(t, await contentId('paper-kites'));
    expect(movie.status).toBe(201);
    expect(movie.body.data.renditions.map((x: any) => x.label)).toEqual(['360p']);
    const sid = movie.body.data.sessionId;
    const hd = await api().get(`/api/v1/playback/stream/${sid}/720p?token=${movie.body.data.token}`);
    expect(hd.status).toBe(403);
    expect(hd.body.error.code).toBe('QUALITY_NOT_ALLOWED');
    const pilot = await start(t, await contentId('signal-lost-s1e1'), 'device-test-0001');
    expect(pilot.status).toBe(201);
    const ep2 = await start(t, await contentId('signal-lost-s1e2'));
    expect(ep2.status).toBe(403);
  });

  it('an expired subscriber cannot reuse a previously issued playback token or URL (critical scenario)', async () => {
    const t = await login('viewer');
    const r = await start(t, await contentId('orbit-of-ashes'));
    expect(r.status).toBe(201);
    const url = r.body.data.renditions[0].url;
    expect((await api().get(url).set('Range', 'bytes=0-10')).status).toBe(206);

    // Subscription lapses (simulate time passing: period ended a minute ago). Token itself is still unexpired.
    await pool.query(`UPDATE subscriptions SET current_period_end = now() - interval '1 minute', current_period_start = now() - interval '31 days' WHERE user_id=(SELECT id FROM users WHERE email='viewer@streamsphere.dev')`);
    const replay = await api().get(url).set('Range', 'bytes=0-10');
    expect(replay.status).toBe(403);
    expect(replay.body.error.code).toBe('ENTITLEMENT_REQUIRED');

    const session = await one(`SELECT status, revoke_reason FROM playback_sessions WHERE id=$1`, [r.body.data.sessionId]);
    expect(session).toMatchObject({ status: 'REVOKED', revoke_reason: 'SUBSCRIPTION_EXPIRED' });
    const again = await api().get(url).set('Range', 'bytes=0-10');
    expect(again.status).toBe(403);
    expect(again.body.error.code).toBe('PLAYBACK_SESSION_REVOKED');
    const audit = await one(`SELECT COUNT(*)::int n FROM audit_logs WHERE action='playback.replay_blocked' AND severity='SECURITY'`);
    expect(audit!.n).toBeGreaterThanOrEqual(2);

    // A brand-new authorization attempt is also refused.
    expect((await start(t, await contentId('orbit-of-ashes'))).status).toBe(403);
  });

  it('the expiry sweep revokes live sessions and the old token stays useless', async () => {
    const t = await login('viewer');
    const r = await start(t, await contentId('static-bloom'));
    await pool.query(`UPDATE subscriptions SET current_period_end = now() - interval '1 second', current_period_start = now() - interval '30 days', auto_renew=false WHERE user_id=(SELECT id FROM users WHERE email='viewer@streamsphere.dev')`);
    const summary = await runSubscriptionSweep();
    expect(summary.expired).toBeGreaterThanOrEqual(1);
    const s = await one(`SELECT status FROM playback_sessions WHERE id=$1`, [r.body.data.sessionId]);
    expect(s!.status).toBe('REVOKED');
    expect((await api().get(r.body.data.renditions[0].url)).status).toBe(403);
    const sub = await one(`SELECT status FROM subscriptions WHERE user_id=(SELECT id FROM users WHERE email='viewer@streamsphere.dev') ORDER BY created_at DESC LIMIT 1`);
    expect(sub!.status).toBe('EXPIRED');
    const mail = await one(`SELECT template FROM email_outbox WHERE template='subscription_expired' AND to_email='viewer@streamsphere.dev'`);
    expect(mail).toBeTruthy();
  });

  it('a user with an already expired subscription is refused premium playback', async () => {
    const t = await login('expired');
    const r = await start(t, await contentId('crimson-ledger'));
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('ENTITLEMENT_REQUIRED');
  });

  it('rejects expired, tampered, missing and cross-session playback tokens', async () => {
    const t = await login('viewer');
    const a = await start(t, await contentId('neon-monsoon'), 'device-aaaa-0001');
    const b = await start(t, await contentId('iron-raga'), 'device-bbbb-0002');
    const sa = await one(`SELECT * FROM playback_sessions WHERE id=$1`, [a.body.data.sessionId]);

    const expired = signPlaybackToken({ sid: sa.id, sub: sa.user_id, aid: sa.asset_id, did: sa.device_id }, -10);
    const r1 = await api().get(`/api/v1/playback/stream/${sa.id}/720p?token=${expired}`);
    expect(r1.status).toBe(401);
    expect(r1.body.error.code).toBe('PLAYBACK_TOKEN_EXPIRED');

    const forged = jwt.sign({ sid: sa.id, sub: sa.user_id, aid: sa.asset_id, did: sa.device_id }, 'attacker-secret-attacker-secret', { audience: 'playback', issuer: 'streamsphere' });
    expect((await api().get(`/api/v1/playback/stream/${sa.id}/720p?token=${forged}`)).body.error.code).toBe('PLAYBACK_TOKEN_INVALID');

    expect((await api().get(`/api/v1/playback/stream/${sa.id}/720p`)).body.error.code).toBe('PLAYBACK_TOKEN_MISSING');

    // Token of session B presented for session A
    const cross = await api().get(`/api/v1/playback/stream/${sa.id}/720p?token=${b.body.data.token}`);
    expect(cross.status).toBe(403);
    expect(cross.body.error.code).toBe('PLAYBACK_TOKEN_MISMATCH');

    // Token claims rebound to another user's identity -> binding mismatch
    const other = await one(`SELECT id FROM users WHERE email='family@streamsphere.dev'`);
    const rebound = signPlaybackToken({ sid: sa.id, sub: other!.id, aid: sa.asset_id, did: sa.device_id });
    expect((await api().get(`/api/v1/playback/stream/${sa.id}/720p?token=${rebound}`)).body.error.code).toBe('PLAYBACK_SESSION_INVALID');
  });

  it('rejects tokens of revoked or ended sessions', async () => {
    const t = await login('viewer');
    const support = await login('support');
    const r = await start(t, await contentId('neon-monsoon'));
    const rev = await api().post(`/api/v1/admin/playback/sessions/${r.body.data.sessionId}/revoke`).set(bearer(support)).send({ reason: 'Suspected account sharing' });
    expect(rev.status).toBe(200);
    const s = await api().get(r.body.data.renditions[0].url);
    expect(s.status).toBe(403);
    expect(s.body.error.code).toBe('PLAYBACK_SESSION_REVOKED');

    const r2 = await start(t, await contentId('iron-raga'));
    await api().post(`/api/v1/playback/sessions/${r2.body.data.sessionId}/end`).set(bearer(t)).send({});
    expect((await api().get(r2.body.data.renditions[0].url)).status).toBe(403);
  });

  it('enforces the concurrent stream limit per plan (Premium = 2) and lists the blocking sessions', async () => {
    const t = await login('viewer');
    const cid = await contentId('neon-monsoon');
    expect((await start(t, cid, 'device-one-00001')).status).toBe(201);
    expect((await start(t, cid, 'device-two-00002')).status).toBe(201);
    const third = await start(t, cid, 'device-three-0003');
    expect(third.status).toBe(409);
    expect(third.body.error.code).toBe('CONCURRENT_STREAM_LIMIT');
    expect(third.body.error.details.activeSessions).toHaveLength(2);
    // Restarting on an existing device replaces that device's session instead of consuming a new slot
    expect((await start(t, await contentId('iron-raga'), 'device-two-00002')).status).toBe(201);
  });

  it('idle sessions stop counting towards the limit after the idle timeout', async () => {
    const t = await login('free');
    const cid = await contentId('paper-kites');
    expect((await start(t, cid, 'device-one-00001')).status).toBe(201);
    expect((await start(t, cid, 'device-two-00002')).status).toBe(409);
    await pool.query(`UPDATE playback_sessions SET last_heartbeat_at = now() - ($1 || ' seconds')::interval`, [String(config.PLAYBACK_IDLE_TIMEOUT_SEC + 5)]);
    expect((await start(t, cid, 'device-two-00002')).status).toBe(201);
  });

  it('serializes parallel session creation so the limit cannot be raced', async () => {
    const t = await login('viewer');
    const cid = await contentId('neon-monsoon');
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => start(t, cid, `device-race-${String(i).padStart(4, '0')}`)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
  });

  it('heartbeat syncs progress, refreshes the token and rejects a different device', async () => {
    const t = await login('viewer');
    const cid = await contentId('iron-raga');
    const r = await start(t, cid, 'device-hb-00001');
    const sid = r.body.data.sessionId;
    const hb = await api().post(`/api/v1/playback/sessions/${sid}/heartbeat`).set(bearer(t)).send({ positionSec: 9.5, durationSec: 16, clientTs: new Date().toISOString(), deviceId: 'device-hb-00001' });
    expect(hb.status).toBe(200);
    expect(hb.body.data.progress).toMatchObject({ applied: true, positionSec: 9.5 });
    expect(hb.body.data.token).toBeTruthy();
    const wrong = await api().post(`/api/v1/playback/sessions/${sid}/heartbeat`).set(bearer(t)).send({ positionSec: 1, durationSec: 16, clientTs: new Date().toISOString(), deviceId: 'device-evil-0001' });
    expect(wrong.status).toBe(403);
    expect(wrong.body.error.code).toBe('DEVICE_MISMATCH');
    // Another user cannot even see the session
    const other = await login('family');
    expect((await api().post(`/api/v1/playback/sessions/${sid}/heartbeat`).set(bearer(other)).send({ positionSec: 1, durationSec: 16, clientTs: new Date().toISOString(), deviceId: 'device-hb-00001' })).status).toBe(404);
  });

  it('heartbeat revokes playback the moment the subscription is no longer valid', async () => {
    const t = await login('viewer');
    const r = await start(t, await contentId('iron-raga'), 'device-hb-00002');
    await pool.query(`UPDATE subscriptions SET status='EXPIRED' WHERE user_id=(SELECT id FROM users WHERE email='viewer@streamsphere.dev')`);
    const hb = await api().post(`/api/v1/playback/sessions/${r.body.data.sessionId}/heartbeat`).set(bearer(t)).send({ positionSec: 3, durationSec: 16, clientTs: new Date().toISOString(), deviceId: 'device-hb-00002' });
    expect(hb.status).toBe(403);
    expect((await one(`SELECT status FROM playback_sessions WHERE id=$1`, [r.body.data.sessionId]))!.status).toBe('REVOKED');
  });

  it('progress sync ignores stale updates from another device (last-writer-wins by client time)', async () => {
    const t = await login('viewer');
    const cid = await contentId('saffron-skies');
    const now = Date.now();
    const newer = await api().put(`/api/v1/playback/progress/${cid}`).set(bearer(t)).send({ positionSec: 12, durationSec: 16, clientTs: new Date(now).toISOString() });
    expect(newer.body.data.applied).toBe(true);
    const stale = await api().put(`/api/v1/playback/progress/${cid}`).set(bearer(t)).send({ positionSec: 2, durationSec: 16, clientTs: new Date(now - 60_000).toISOString() });
    expect(stale.body.data).toMatchObject({ applied: false, positionSec: 12 });
    const cw = await api().get('/api/v1/playback/continue-watching').set(bearer(t));
    expect(cw.body.data.find((x: any) => x.id === cid).progress.positionSec).toBe(12);
    const done = await api().put(`/api/v1/playback/progress/${cid}`).set(bearer(t)).send({ positionSec: 15.8, durationSec: 16, clientTs: new Date(now + 1000).toISOString() });
    expect(done.body.data.completed).toBe(true);
  });

  it('unpublishing a title revokes active sessions and blocks new ones', async () => {
    const t = await login('viewer');
    const editor = await login('editor');
    const cid = await contentId('neon-monsoon');
    const r = await start(t, cid);
    expect((await api().post(`/api/v1/admin/catalog/content/${cid}/unpublish`).set(bearer(editor))).status).toBe(200);
    expect((await api().get(r.body.data.renditions[0].url)).status).toBe(403);
    expect((await start(t, cid)).status).toBe(404);
  });

  it('revoking a device ends its sessions and prevents new playback on it', async () => {
    const t = await login('viewer');
    const r = await start(t, await contentId('neon-monsoon'), 'device-lost-0001');
    const dev = await one(`SELECT device_id FROM playback_sessions WHERE id=$1`, [r.body.data.sessionId]);
    expect((await api().post(`/api/v1/playback/devices/${dev!.device_id}/revoke`).set(bearer(t))).status).toBe(200);
    expect((await api().get(r.body.data.renditions[0].url)).status).toBe(403);
    const again = await start(t, await contentId('neon-monsoon'), 'device-lost-0001');
    expect(again.body.error.code).toBe('DEVICE_REVOKED');
  });

  it('validates playback input', async () => {
    const t = await login('viewer');
    const bad = await api().post('/api/v1/playback/sessions').set(bearer(t)).send({ contentId: 'nope', deviceId: 'x' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.map((d: any) => d.path)).toEqual(expect.arrayContaining(['contentId', 'deviceId']));
    expect((await start(t, await contentId('signal-lost'))).body.error.code).toBe('NOT_PLAYABLE');
    expect((await start(t, await contentId('project-halcyon'))).status).toBe(404);
    expect((await api().post('/api/v1/playback/sessions').send({})).status).toBe(401);
  });
});
