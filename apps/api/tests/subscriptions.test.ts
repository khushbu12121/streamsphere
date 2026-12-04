import { beforeEach, describe, expect, it } from 'vitest';
import { api, bearer, login, one, pool, resetDb } from './helpers.js';
import { signWebhook } from '../src/lib/paymentSandbox.js';
import { runSubscriptionSweep } from '../src/modules/subscriptions.js';

const key = () => `idem-${Math.random().toString(36).slice(2, 12)}`;

describe('Subscriptions, payment sandbox & entitlements', () => {
  beforeEach(resetDb);

  it('lists plans publicly', async () => {
    const r = await api().get('/api/v1/subscriptions/plans');
    expect(r.body.data.map((p: any) => p.code)).toEqual(['FREE', 'PREMIUM_MONTHLY', 'PREMIUM_FAMILY']);
  });

  it('free user upgrades with the sandbox, gets premium entitlement; retries with the same Idempotency-Key do not double charge', async () => {
    const t = await login('free');
    const before = await api().get('/api/v1/subscriptions/me').set(bearer(t));
    expect(before.body.data.entitlement).toMatchObject({ planCode: 'FREE', includesPremium: false });
    const k = key();
    const r = await api().post('/api/v1/subscriptions/checkout').set(bearer(t)).set('Idempotency-Key', k).send({ planCode: 'PREMIUM_MONTHLY', paymentMethod: 'pm_sandbox_success' });
    expect(r.status).toBe(201);
    expect(r.body.data.payment.status).toBe('SUCCEEDED');
    expect(r.body.data.entitlement).toMatchObject({ planCode: 'PREMIUM_MONTHLY', includesPremium: true, maxStreams: 2 });
    const replay = await api().post('/api/v1/subscriptions/checkout').set(bearer(t)).set('Idempotency-Key', k).send({ planCode: 'PREMIUM_MONTHLY' });
    expect(replay.status).toBe(200);
    expect(replay.body.data.replayed).toBe(true);
    const n = await one(`SELECT COUNT(*)::int n FROM payments WHERE user_id=(SELECT id FROM users WHERE email='free@streamsphere.dev')`);
    expect(n!.n).toBe(1);
    expect(await one(`SELECT 1 FROM email_outbox WHERE template='payment_receipt' AND to_email='free@streamsphere.dev'`)).toBeTruthy();
    const dup = await api().post('/api/v1/subscriptions/checkout').set(bearer(t)).set('Idempotency-Key', key()).send({ planCode: 'PREMIUM_MONTHLY' });
    expect(dup.body.error.code).toBe('ALREADY_SUBSCRIBED');
  });

  it('declined sandbox payment returns 402 and grants nothing', async () => {
    const t = await login('free');
    const r = await api().post('/api/v1/subscriptions/checkout').set(bearer(t)).set('Idempotency-Key', key()).send({ planCode: 'PREMIUM_MONTHLY', paymentMethod: 'pm_sandbox_decline' });
    expect(r.status).toBe(402);
    expect(r.body.error.code).toBe('PAYMENT_DECLINED');
    const me = await api().get('/api/v1/subscriptions/me').set(bearer(t));
    expect(me.body.data.entitlement.includesPremium).toBe(false);
  });

  it('provider timeout leaves payment pending and is safely resolved by a signed webhook (idempotent)', async () => {
    const t = await login('free');
    const r = await api().post('/api/v1/subscriptions/checkout').set(bearer(t)).set('Idempotency-Key', key()).send({ planCode: 'PREMIUM_FAMILY', paymentMethod: 'pm_sandbox_timeout' });
    expect(r.status).toBe(502);
    const pay = await one(`SELECT id, status FROM payments WHERE user_id=(SELECT id FROM users WHERE email='free@streamsphere.dev')`);
    expect(pay!.status).toBe('PENDING');
    const body = JSON.stringify({ id: 'evt_test_001', type: 'payment.succeeded', data: { paymentId: pay!.id, providerRef: 'sbx_ch_webhook_1' } });
    const bad = await api().post('/api/v1/payments/webhook').set('content-type', 'application/json').set('x-sandbox-signature', 't=1,v1=deadbeef').send(body);
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_SIGNATURE');
    const ok = await api().post('/api/v1/payments/webhook').set('content-type', 'application/json').set('x-sandbox-signature', signWebhook(body)).send(body);
    expect(ok.body.data).toMatchObject({ received: true, duplicate: false, applied: true });
    const again = await api().post('/api/v1/payments/webhook').set('content-type', 'application/json').set('x-sandbox-signature', signWebhook(body)).send(body);
    expect(again.body.data.duplicate).toBe(true);
    const me = await api().get('/api/v1/subscriptions/me').set(bearer(t));
    expect(me.body.data.entitlement).toMatchObject({ planCode: 'PREMIUM_FAMILY', maxStreams: 4 });
    const subs = await one(`SELECT COUNT(*)::int n FROM subscriptions WHERE user_id=(SELECT id FROM users WHERE email='free@streamsphere.dev')`);
    expect(subs!.n).toBe(1);
  });

  it('requires an Idempotency-Key and a valid plan', async () => {
    const t = await login('free');
    expect((await api().post('/api/v1/subscriptions/checkout').set(bearer(t)).send({ planCode: 'PREMIUM_MONTHLY' })).status).toBe(400);
    expect((await api().post('/api/v1/subscriptions/checkout').set(bearer(t)).set('Idempotency-Key', key()).send({ planCode: 'GOLD' })).status).toBe(404);
    expect((await api().post('/api/v1/subscriptions/checkout').set(bearer(t)).set('Idempotency-Key', key()).send({ planCode: 'FREE' })).body.error.code).toBe('FREE_PLAN');
  });

  it('cancel keeps access until period end, resume restores auto-renew, history records each transition', async () => {
    const t = await login('viewer');
    const c = await api().post('/api/v1/subscriptions/cancel').set(bearer(t));
    expect(c.body.data).toMatchObject({ status: 'CANCELLED', autoRenew: false, isEntitled: true });
    expect((await api().get('/api/v1/subscriptions/me').set(bearer(t))).body.data.entitlement.includesPremium).toBe(true);
    const r = await api().post('/api/v1/subscriptions/resume').set(bearer(t));
    expect(r.body.data).toMatchObject({ status: 'ACTIVE', autoRenew: true });
    const h = await api().get('/api/v1/subscriptions/me/history').set(bearer(t));
    expect(h.body.data.events.map((e: any) => e.type)).toEqual(expect.arrayContaining(['CANCELLED', 'RESUMED', 'ACTIVATED']));
  });

  it('renewal simulation extends the period from the current end date', async () => {
    const t = await login('viewer');
    const before = await one(`SELECT current_period_end FROM subscriptions WHERE status='ACTIVE' AND user_id=(SELECT id FROM users WHERE email='viewer@streamsphere.dev')`);
    const r = await api().post('/api/v1/subscriptions/renew').set(bearer(t)).set('Idempotency-Key', key()).send({ paymentMethod: 'pm_sandbox_success' });
    expect(r.status).toBe(200);
    const after = await one(`SELECT current_period_end FROM subscriptions WHERE status='ACTIVE' AND user_id=(SELECT id FROM users WHERE email='viewer@streamsphere.dev')`);
    const days = (new Date(after!.current_period_end).getTime() - new Date(before!.current_period_end).getTime()) / 86400000;
    expect(Math.round(days)).toBe(30);
    const free = await login('free');
    expect((await api().post('/api/v1/subscriptions/renew').set(bearer(free)).set('Idempotency-Key', key()).send({})).body.error.code).toBe('NOTHING_TO_RENEW');
  });

  it('expiry sweep auto-renews auto_renew subscriptions with a working sandbox method and expires the rest', async () => {
    await pool.query(`UPDATE subscriptions SET current_period_start = now() - interval '31 days', current_period_end = now() - interval '1 minute' WHERE status='ACTIVE' AND user_id IN (SELECT id FROM users WHERE email IN ('viewer@streamsphere.dev','family@streamsphere.dev'))`);
    await pool.query(`UPDATE subscriptions SET payment_method='pm_sandbox_decline' WHERE user_id=(SELECT id FROM users WHERE email='family@streamsphere.dev')`);
    const s = await runSubscriptionSweep();
    expect(s.renewed).toBeGreaterThanOrEqual(1);
    const viewer = await one(`SELECT status, current_period_end > now() AS live FROM subscriptions WHERE user_id=(SELECT id FROM users WHERE email='viewer@streamsphere.dev') ORDER BY created_at DESC LIMIT 1`);
    expect(viewer).toMatchObject({ status: 'ACTIVE', live: true });
    const fam = await one(`SELECT status FROM subscriptions WHERE user_id=(SELECT id FROM users WHERE email='family@streamsphere.dev') ORDER BY created_at DESC LIMIT 1`);
    expect(fam!.status).toBe('EXPIRED');
    const ev = await one(`SELECT type FROM subscription_events WHERE user_id=(SELECT id FROM users WHERE email='family@streamsphere.dev') ORDER BY id DESC LIMIT 1`);
    expect(ev!.type).toBe('RENEWAL_FAILED_EXPIRED');
    // Second sweep is a no-op (idempotent)
    const again = await runSubscriptionSweep();
    expect(again.expired + again.renewed).toBe(0);
  });

  it('support can grant, extend and expire subscriptions; viewers cannot', async () => {
    const support = await login('support');
    const free = await one(`SELECT id FROM users WHERE email='free@streamsphere.dev'`);
    const g = await api().post('/api/v1/admin/subscriptions/grant').set(bearer(support)).send({ userId: free!.id, planCode: 'PREMIUM_MONTHLY', days: 7, reason: 'Service outage goodwill' });
    expect(g.status).toBe(201);
    const ext = await api().post(`/api/v1/admin/subscriptions/${g.body.data.id}/extend`).set(bearer(support)).send({ days: 3 });
    expect(ext.status).toBe(200);
    const exp = await api().post(`/api/v1/admin/subscriptions/${g.body.data.id}/expire`).set(bearer(support)).send({ reason: 'test' });
    expect(exp.body.data.status).toBe('EXPIRED');
    expect((await api().post(`/api/v1/admin/subscriptions/${g.body.data.id}/expire`).set(bearer(support)).send({})).status).toBe(409);
    const viewer = await login('viewer');
    expect((await api().post('/api/v1/admin/subscriptions/grant').set(bearer(viewer)).send({})).status).toBe(403);
    const events = await api().get(`/api/v1/admin/subscriptions/${g.body.data.id}/events`).set(bearer(support));
    expect(events.body.data.map((e: any) => e.type)).toEqual(['EXPIRED_BY_SUPPORT', 'EXTENDED', 'GRANTED']);
  });
});
