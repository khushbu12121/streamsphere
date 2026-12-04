import { Router, type Request } from 'express';
import express from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { one, pool, query, tx } from '../lib/db.js';
import { ah, ok, pageMeta, pageQuery, parse, uuid } from '../lib/http.js';
import { AppError, badRequest, conflict, notFound } from '../lib/errors.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { getEntitlement } from '../lib/entitlements.js';
import { charge, SANDBOX_METHODS, verifyWebhook, type ChargeResult, type SandboxMethod } from '../lib/paymentSandbox.js';
import { sendEmail } from '../lib/email.js';
import { logger } from '../lib/logger.js';

export const subscriptionRouter = Router();
export const adminSubscriptionRouter = Router();
export const paymentWebhookRouter = Router();

const money = (cents: number, cur: string) => `${cur} ${(cents / 100).toFixed(2)}`;

function mapSub(s: any) {
  return {
    id: s.id, userId: s.user_id, status: s.status, autoRenew: s.auto_renew, currentPeriodStart: s.current_period_start,
    currentPeriodEnd: s.current_period_end, cancelledAt: s.cancelled_at, createdAt: s.created_at, paymentMethod: s.payment_method,
    plan: s.plan_code ? { code: s.plan_code, name: s.plan_name, priceCents: s.price_cents, currency: s.currency, maxStreams: s.max_streams, includesPremium: s.includes_premium } : undefined,
    user: s.email ? { email: s.email, displayName: s.display_name } : undefined,
    isEntitled: ['ACTIVE', 'CANCELLED'].includes(s.status) && new Date(s.current_period_end) > new Date(),
  };
}

const SUB_SELECT = `SELECT s.*, p.code AS plan_code, p.name AS plan_name, p.price_cents, p.currency, p.max_streams, p.includes_premium, u.email, u.display_name
  FROM subscriptions s JOIN plans p ON p.id=s.plan_id JOIN users u ON u.id=s.user_id`;

export async function recordEvent(c: pg.PoolClient | pg.Pool, e: { subscriptionId: string; userId: string; type: string; from?: string | null; to?: string | null; details?: object; actorId?: string | null }) {
  await c.query(
    `INSERT INTO subscription_events (subscription_id, user_id, type, from_status, to_status, details, actor_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [e.subscriptionId, e.userId, e.type, e.from ?? null, e.to ?? null, e.details ?? {}, e.actorId ?? null],
  );
}

async function revokeUserPlayback(c: pg.PoolClient, userId: string, reason: string) {
  const r = await c.query(`UPDATE playback_sessions SET status='REVOKED', revoke_reason=$2, ended_at=now() WHERE user_id=$1 AND status='ACTIVE' RETURNING id`, [userId, reason]);
  return r.rowCount ?? 0;
}

/**
 * Applies a sandbox charge outcome to a payment + subscription. Shared by the synchronous checkout
 * path and the signed webhook path; idempotent because a payment that is no longer PENDING is skipped.
 */
export async function applyChargeResult(paymentId: string, result: ChargeResult, req?: Request) {
  return tx(async (c) => {
    const pay = (await c.query(`SELECT * FROM payments WHERE id=$1 FOR UPDATE`, [paymentId])).rows[0];
    if (!pay) throw notFound('Payment');
    if (pay.status !== 'PENDING') return { payment: pay, applied: false };
    await c.query(`UPDATE payments SET status=$2, provider_ref=$3, failure_reason=$4, updated_at=now() WHERE id=$1`, [paymentId, result.status, result.providerRef, result.failureReason ?? null]);
    const user = (await c.query(`SELECT id, email, display_name FROM users WHERE id=$1 FOR UPDATE`, [pay.user_id])).rows[0];
    const plan = (await c.query(`SELECT * FROM plans WHERE id=$1`, [pay.plan_id])).rows[0];
    let subscriptionId: string | null = pay.subscription_id;

    if (result.status === 'SUCCEEDED') {
      const live = (await c.query(`SELECT * FROM subscriptions WHERE user_id=$1 AND status IN ('PENDING','ACTIVE','CANCELLED','PAST_DUE') FOR UPDATE`, [user.id])).rows[0];
      if (pay.purpose === 'RENEWAL' && live) {
        const r = (await c.query(
          `UPDATE subscriptions SET status='ACTIVE', auto_renew=true, cancelled_at=NULL,
             current_period_start = GREATEST(current_period_end, now()),
             current_period_end = GREATEST(current_period_end, now()) + ($2 || ' days')::interval, updated_at=now()
           WHERE id=$1 RETURNING *`, [live.id, String(plan.interval_days)])).rows[0];
        subscriptionId = r.id;
        await recordEvent(c, { subscriptionId: r.id, userId: user.id, type: 'RENEWED', from: live.status, to: 'ACTIVE', details: { paymentId, periodEnd: r.current_period_end } });
      } else {
        if (live) {
          await c.query(`UPDATE subscriptions SET status='EXPIRED', auto_renew=false, current_period_end=GREATEST(current_period_start + interval '1 second', LEAST(current_period_end, now())), updated_at=now() WHERE id=$1`, [live.id]);
          await recordEvent(c, { subscriptionId: live.id, userId: user.id, type: 'PLAN_CHANGED', from: live.status, to: 'EXPIRED', details: { newPlan: plan.code } });
        }
        const r = (await c.query(
          `INSERT INTO subscriptions (user_id, plan_id, status, current_period_start, current_period_end, auto_renew, payment_method)
           VALUES ($1,$2,'ACTIVE', now(), now() + ($3 || ' days')::interval, true, $4) RETURNING *`,
          [user.id, plan.id, String(plan.interval_days), pay.payment_method ?? 'pm_sandbox_success'])).rows[0];
        subscriptionId = r.id;
        await recordEvent(c, { subscriptionId: r.id, userId: user.id, type: 'ACTIVATED', from: null, to: 'ACTIVE', details: { paymentId, plan: plan.code } });
      }
      await c.query(`UPDATE payments SET subscription_id=$2 WHERE id=$1`, [paymentId, subscriptionId]);
      await sendEmail({ to: user.email, template: 'payment_receipt', subject: `Receipt: ${plan.name}`, body: `Hi ${user.display_name}, we received ${money(pay.amount_cents, pay.currency)} for ${plan.name}. Reference ${result.providerRef} (sandbox).`, dedupeKey: `receipt:${paymentId}` }, c);
    } else {
      await sendEmail({ to: user.email, template: 'payment_failed', subject: 'Your payment could not be processed', body: `Hi ${user.display_name}, the sandbox payment for ${plan.name} was declined (${result.failureReason}). No charge was made.`, dedupeKey: `failed:${paymentId}` }, c);
    }
    await audit({ actorId: user.id, action: `payment.${result.status.toLowerCase()}`, entityType: 'payment', entityId: paymentId, severity: result.status === 'FAILED' ? 'WARN' : 'INFO', details: { purpose: pay.purpose, plan: plan.code, providerRef: result.providerRef }, req }, c);
    const updated = (await c.query(`SELECT * FROM payments WHERE id=$1`, [paymentId])).rows[0];
    return { payment: updated, applied: true, subscriptionId };
  });
}

function mapPayment(p: any) {
  return { id: p.id, status: p.status, amountCents: p.amount_cents, currency: p.currency, purpose: p.purpose, provider: p.provider, providerRef: p.provider_ref, failureReason: p.failure_reason, createdAt: p.created_at, planName: p.plan_name };
}

async function startPayment(req: Request, opts: { planCode: string; method: SandboxMethod; purpose: 'NEW' | 'RENEWAL' }) {
  const key = req.header('Idempotency-Key');
  if (!key || !/^[A-Za-z0-9_-]{8,100}$/.test(key)) throw badRequest('An Idempotency-Key header (8-100 chars) is required for payments', { header: 'Idempotency-Key' });
  const userId = req.user!.id;

  const prep = await tx(async (c) => {
    await c.query(`SELECT 1 FROM users WHERE id=$1 FOR UPDATE`, [userId]); // serialize payments per user
    const existing = (await c.query(`SELECT * FROM payments WHERE user_id=$1 AND idempotency_key=$2`, [userId, key])).rows[0];
    if (existing) return { replay: existing };
    const plan = (await c.query(`SELECT * FROM plans WHERE code=$1 AND active`, [opts.planCode])).rows[0];
    if (!plan) throw notFound('Plan');
    if (plan.price_cents === 0) throw conflict('The Free plan does not require checkout', 'FREE_PLAN');
    const live = (await c.query(`SELECT s.*, p.code FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.user_id=$1 AND s.status IN ('ACTIVE','CANCELLED','PENDING','PAST_DUE') AND s.current_period_end > now()`, [userId])).rows[0];
    if (opts.purpose === 'NEW' && live?.code === plan.code && live.status === 'ACTIVE') throw conflict(`You are already subscribed to ${plan.name}`, 'ALREADY_SUBSCRIBED');
    if (opts.purpose === 'RENEWAL' && !live) throw conflict('No active subscription to renew; use checkout instead', 'NOTHING_TO_RENEW');
    const pay = (await c.query(
      `INSERT INTO payments (user_id, plan_id, subscription_id, amount_cents, currency, idempotency_key, purpose) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [userId, plan.id, opts.purpose === 'RENEWAL' ? live.id : null, plan.price_cents, plan.currency, key, opts.purpose])).rows[0];
    pay.payment_method = opts.method;
    return { pay };
  });
  if ('replay' in prep) return { payment: prep.replay, replayed: true };

  let result: ChargeResult;
  try {
    result = await charge({ amountCents: prep.pay.amount_cents, currency: prep.pay.currency, method: opts.method, idempotencyKey: `${userId}:${key}` });
  } catch (err: any) {
    // Leave the payment PENDING: a webhook or a client retry with the same Idempotency-Key resolves it.
    logger.warn({ err: err.message, paymentId: prep.pay.id }, 'sandbox payment provider error');
    throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'The payment provider did not respond. Retry with the same Idempotency-Key; you will not be charged twice.');
  }
  const applied = await applyChargeResult(prep.pay.id, result, req);
  if (opts.method && applied.subscriptionId) await pool.query(`UPDATE subscriptions SET payment_method=$2 WHERE id=$1`, [applied.subscriptionId, opts.method]);
  return { payment: applied.payment, replayed: false };
}

// ---------------- Viewer endpoints ----------------
subscriptionRouter.get('/plans', ah(async (_req, res) => {
  const rows = await query(`SELECT id, code, name, description, price_cents AS "priceCents", currency, interval_days AS "intervalDays", max_streams AS "maxStreams", includes_premium AS "includesPremium", max_quality AS "maxQuality" FROM plans WHERE active ORDER BY sort_order`);
  ok(res, rows);
}));

subscriptionRouter.use(requireAuth);

subscriptionRouter.get('/me', ah(async (req, res) => {
  const ent = await getEntitlement(req.user!.id);
  const live = await one(`${SUB_SELECT} WHERE s.user_id=$1 ORDER BY s.created_at DESC LIMIT 1`, [req.user!.id]);
  ok(res, { entitlement: ent, subscription: live ? mapSub(live) : null });
}));

subscriptionRouter.get('/me/history', ah(async (req, res) => {
  const [events, payments] = await Promise.all([
    query(`SELECT e.id, e.type, e.from_status AS "fromStatus", e.to_status AS "toStatus", e.details, e.created_at AS "createdAt", p.name AS "planName" FROM subscription_events e JOIN subscriptions s ON s.id=e.subscription_id JOIN plans p ON p.id=s.plan_id WHERE e.user_id=$1 ORDER BY e.created_at DESC LIMIT 50`, [req.user!.id]),
    query(`SELECT py.*, p.name AS plan_name FROM payments py JOIN plans p ON p.id=py.plan_id WHERE py.user_id=$1 ORDER BY py.created_at DESC LIMIT 50`, [req.user!.id]),
  ]);
  ok(res, { events, payments: payments.map(mapPayment) });
}));

const methodSchema = z.enum(SANDBOX_METHODS).default('pm_sandbox_success');

subscriptionRouter.post('/checkout', ah(async (req, res) => {
  const body = parse(z.object({ planCode: z.string().min(2).max(40), paymentMethod: methodSchema }), req.body);
  const r = await startPayment(req, { planCode: body.planCode, method: body.paymentMethod, purpose: 'NEW' });
  const ent = await getEntitlement(req.user!.id);
  const status = r.payment.status === 'FAILED' ? 402 : r.replayed ? 200 : 201;
  if (r.payment.status === 'FAILED') {
    res.status(402).json({ error: { code: 'PAYMENT_DECLINED', message: 'The sandbox payment was declined', details: { payment: mapPayment(r.payment) }, requestId: req.id } });
    return;
  }
  ok(res, { payment: mapPayment(r.payment), entitlement: ent, replayed: r.replayed }, undefined, status);
}));

subscriptionRouter.post('/renew', ah(async (req, res) => {
  const body = parse(z.object({ paymentMethod: methodSchema }), req.body ?? {});
  const live = await one(`SELECT p.code FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.user_id=$1 AND s.status IN ('ACTIVE','CANCELLED') AND s.current_period_end > now()`, [req.user!.id]);
  if (!live) throw conflict('No active subscription to renew; use checkout instead', 'NOTHING_TO_RENEW');
  const r = await startPayment(req, { planCode: live.code, method: body.paymentMethod, purpose: 'RENEWAL' });
  if (r.payment.status === 'FAILED') {
    res.status(402).json({ error: { code: 'PAYMENT_DECLINED', message: 'The sandbox renewal payment was declined', details: { payment: mapPayment(r.payment) }, requestId: req.id } });
    return;
  }
  ok(res, { payment: mapPayment(r.payment), entitlement: await getEntitlement(req.user!.id), replayed: r.replayed });
}));

subscriptionRouter.post('/cancel', ah(async (req, res) => {
  const sub = await tx(async (c) => {
    const s = (await c.query(`SELECT * FROM subscriptions WHERE user_id=$1 AND status='ACTIVE' FOR UPDATE`, [req.user!.id])).rows[0];
    if (!s) throw conflict('You have no active subscription to cancel', 'NO_ACTIVE_SUBSCRIPTION');
    const r = (await c.query(`UPDATE subscriptions SET status='CANCELLED', auto_renew=false, cancelled_at=now(), updated_at=now() WHERE id=$1 RETURNING *`, [s.id])).rows[0];
    await recordEvent(c, { subscriptionId: s.id, userId: s.user_id, type: 'CANCELLED', from: 'ACTIVE', to: 'CANCELLED', actorId: req.user!.id, details: { accessUntil: s.current_period_end } });
    await audit({ actorId: req.user!.id, action: 'subscription.cancelled', entityType: 'subscription', entityId: s.id, req }, c);
    await sendEmail({ to: req.user!.email, template: 'subscription_cancelled', subject: 'Your subscription was cancelled', body: `Your premium access continues until ${new Date(s.current_period_end).toUTCString()}. You can resume anytime before then.` }, c);
    return r;
  });
  ok(res, mapSub(sub));
}));

subscriptionRouter.post('/resume', ah(async (req, res) => {
  const sub = await tx(async (c) => {
    const s = (await c.query(`SELECT * FROM subscriptions WHERE user_id=$1 AND status='CANCELLED' AND current_period_end > now() FOR UPDATE`, [req.user!.id])).rows[0];
    if (!s) throw conflict('There is no cancelled subscription that can be resumed', 'NOTHING_TO_RESUME');
    const r = (await c.query(`UPDATE subscriptions SET status='ACTIVE', auto_renew=true, cancelled_at=NULL, updated_at=now() WHERE id=$1 RETURNING *`, [s.id])).rows[0];
    await recordEvent(c, { subscriptionId: s.id, userId: s.user_id, type: 'RESUMED', from: 'CANCELLED', to: 'ACTIVE', actorId: req.user!.id });
    return r;
  });
  ok(res, mapSub(sub));
}));

// ---------------- Signed payment webhook (sandbox provider -> API) ----------------
paymentWebhookRouter.post('/webhook', express.raw({ type: '*/*', limit: '100kb' }), ah(async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
  if (!verifyWebhook(raw, req.header('x-sandbox-signature'))) {
    await audit({ action: 'payment.webhook_rejected', entityType: 'webhook', severity: 'SECURITY', details: { reason: 'bad signature' }, req });
    throw new AppError(400, 'INVALID_SIGNATURE', 'Webhook signature verification failed');
  }
  const evt = parse(z.object({ id: z.string().min(3), type: z.enum(['payment.succeeded', 'payment.failed']), data: z.object({ paymentId: z.string().uuid(), providerRef: z.string(), failureReason: z.string().optional() }) }), JSON.parse(raw));
  const fresh = await one(`INSERT INTO payment_webhook_events (event_id, type, payload) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING event_id`, [evt.id, evt.type, evt]);
  if (!fresh) return ok(res, { received: true, duplicate: true });
  const r = await applyChargeResult(evt.data.paymentId, { status: evt.type === 'payment.succeeded' ? 'SUCCEEDED' : 'FAILED', providerRef: evt.data.providerRef, failureReason: evt.data.failureReason });
  ok(res, { received: true, duplicate: false, applied: r.applied });
}));

// ---------------- Subscription support (support + admin) ----------------
adminSubscriptionRouter.use(requireAuth, requirePermission('subscriptions:manage'));

adminSubscriptionRouter.get('/', ah(async (req, res) => {
  const q = parse(pageQuery.extend({ status: z.enum(['PENDING', 'ACTIVE', 'CANCELLED', 'EXPIRED', 'PAST_DUE']).optional(), q: z.string().max(100).optional() }), req.query);
  const params: unknown[] = []; const where: string[] = [];
  if (q.status) { params.push(q.status); where.push(`s.status=$${params.length}`); }
  if (q.q) { params.push(`%${q.q}%`); where.push(`(u.email ILIKE $${params.length} OR u.display_name ILIKE $${params.length})`); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows, count] = await Promise.all([
    query(`${SUB_SELECT} ${w} ORDER BY s.updated_at DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`, params),
    one(`SELECT COUNT(*)::int n FROM subscriptions s JOIN users u ON u.id=s.user_id ${w}`, params),
  ]);
  ok(res, rows.map(mapSub), pageMeta(q.page, q.pageSize, count!.n));
}));

adminSubscriptionRouter.get('/:id/events', ah(async (req, res) => {
  ok(res, await query(`SELECT id, type, from_status AS "fromStatus", to_status AS "toStatus", details, actor_id AS "actorId", created_at AS "createdAt" FROM subscription_events WHERE subscription_id=$1 ORDER BY created_at DESC`, [parse(uuid, req.params.id)]));
}));

async function supportAction(req: Request, id: string, type: string, fn: (c: pg.PoolClient, s: any) => Promise<any>) {
  return tx(async (c) => {
    const s = (await c.query(`SELECT * FROM subscriptions WHERE id=$1 FOR UPDATE`, [id])).rows[0];
    if (!s) throw notFound('Subscription');
    const r = await fn(c, s);
    await recordEvent(c, { subscriptionId: id, userId: s.user_id, type, from: s.status, to: r.status, actorId: req.user!.id, details: req.body ?? {} });
    await audit({ actorId: req.user!.id, action: `subscription.support_${type.toLowerCase()}`, entityType: 'subscription', entityId: id, severity: 'WARN', details: { userId: s.user_id, ...(req.body ?? {}) }, req }, c);
    return r;
  });
}

// Simulates the passage of time for demos/incident drills: the subscription ends *now*.
adminSubscriptionRouter.post('/:id/expire', ah(async (req, res) => {
  parse(z.object({ reason: z.string().max(200).optional() }), req.body ?? {});
  const r = await supportAction(req, parse(uuid, req.params.id), 'EXPIRED_BY_SUPPORT', async (c, s) => {
    if (s.status === 'EXPIRED') throw conflict('Subscription is already expired', 'INVALID_STATE');
    const u = (await c.query(`UPDATE subscriptions SET status='EXPIRED', auto_renew=false, current_period_end=GREATEST(current_period_start + interval '1 second', LEAST(current_period_end, now())), updated_at=now() WHERE id=$1 RETURNING *`, [s.id])).rows[0];
    await revokeUserPlayback(c, s.user_id, 'SUBSCRIPTION_EXPIRED');
    return u;
  });
  ok(res, mapSub(r));
}));

adminSubscriptionRouter.post('/:id/extend', ah(async (req, res) => {
  const body = parse(z.object({ days: z.number().int().min(1).max(90), reason: z.string().max(200).optional() }), req.body);
  const r = await supportAction(req, parse(uuid, req.params.id), 'EXTENDED', async (c, s) => {
    if (!['ACTIVE', 'CANCELLED'].includes(s.status)) throw conflict('Only live subscriptions can be extended; grant a new one instead', 'INVALID_STATE');
    return (await c.query(`UPDATE subscriptions SET current_period_end = GREATEST(current_period_end, now()) + ($2 || ' days')::interval, updated_at=now() WHERE id=$1 RETURNING *`, [s.id, String(body.days)])).rows[0];
  });
  ok(res, mapSub(r));
}));

adminSubscriptionRouter.post('/:id/cancel', ah(async (req, res) => {
  const r = await supportAction(req, parse(uuid, req.params.id), 'CANCELLED_BY_SUPPORT', async (c, s) => {
    if (s.status !== 'ACTIVE') throw conflict('Only active subscriptions can be cancelled', 'INVALID_STATE');
    return (await c.query(`UPDATE subscriptions SET status='CANCELLED', auto_renew=false, cancelled_at=now(), updated_at=now() WHERE id=$1 RETURNING *`, [s.id])).rows[0];
  });
  ok(res, mapSub(r));
}));

adminSubscriptionRouter.post('/grant', ah(async (req, res) => {
  const body = parse(z.object({ userId: z.string().uuid(), planCode: z.string(), days: z.number().int().min(1).max(365), reason: z.string().max(200).optional() }), req.body);
  const r = await tx(async (c) => {
    const plan = (await c.query(`SELECT * FROM plans WHERE code=$1`, [body.planCode])).rows[0];
    if (!plan || plan.price_cents === 0) throw notFound('Paid plan');
    const live = (await c.query(`SELECT id FROM subscriptions WHERE user_id=$1 AND status IN ('PENDING','ACTIVE','CANCELLED','PAST_DUE')`, [body.userId])).rows[0];
    if (live) throw conflict('User already has a live subscription; extend it instead', 'ALREADY_SUBSCRIBED');
    const s = (await c.query(`INSERT INTO subscriptions (user_id, plan_id, status, current_period_start, current_period_end, auto_renew) VALUES ($1,$2,'ACTIVE', now(), now() + ($3 || ' days')::interval, false) RETURNING *`, [body.userId, plan.id, String(body.days)])).rows[0];
    await recordEvent(c, { subscriptionId: s.id, userId: body.userId, type: 'GRANTED', to: 'ACTIVE', actorId: req.user!.id, details: { days: body.days, reason: body.reason } });
    await audit({ actorId: req.user!.id, action: 'subscription.support_granted', entityType: 'subscription', entityId: s.id, severity: 'WARN', details: body, req }, c);
    return s;
  });
  ok(res, mapSub(r), undefined, 201);
}));

// ---------------- Scheduled maintenance ----------------
/**
 * Expires due subscriptions (attempting a sandbox auto-renewal first) and stale playback sessions.
 * Runs every EXPIRY_SWEEP_INTERVAL_SEC in the worker. Uses SKIP LOCKED so multiple workers are safe.
 * Note: entitlement is also enforced by date on every request, so access ends on time even if the sweep lags.
 */
export async function runSubscriptionSweep() {
  const summary = { renewed: 0, expired: 0, sessionsExpired: 0 };
  const due = await query(`SELECT s.id FROM subscriptions s WHERE s.status IN ('ACTIVE','CANCELLED','PAST_DUE') AND s.current_period_end <= now() LIMIT 200`);
  for (const { id } of due) {
    await tx(async (c) => {
      const s = (await c.query(`SELECT s.*, p.price_cents, p.currency, p.interval_days, p.name AS plan_name, u.email FROM subscriptions s JOIN plans p ON p.id=s.plan_id JOIN users u ON u.id=s.user_id WHERE s.id=$1 AND s.status IN ('ACTIVE','CANCELLED','PAST_DUE') AND s.current_period_end <= now() FOR UPDATE OF s SKIP LOCKED`, [id])).rows[0];
      if (!s) return;
      if (s.status === 'ACTIVE' && s.auto_renew && s.payment_method) {
        const key = `auto-renew:${s.id}:${new Date(s.current_period_end).toISOString()}`;
        let result: ChargeResult | null = null;
        try { result = await charge({ amountCents: s.price_cents, currency: s.currency, method: s.payment_method, idempotencyKey: key }); } catch { result = null; }
        await c.query(`INSERT INTO payments (user_id, plan_id, subscription_id, amount_cents, currency, status, provider_ref, idempotency_key, purpose, failure_reason) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'AUTO_RENEWAL',$9) ON CONFLICT (user_id, idempotency_key) DO NOTHING`,
          [s.user_id, s.plan_id, s.id, s.price_cents, s.currency, result?.status ?? 'FAILED', result?.providerRef ?? null, key, result?.failureReason ?? (result ? null : 'provider_unavailable')]);
        if (result?.status === 'SUCCEEDED') {
          await c.query(`UPDATE subscriptions SET current_period_start=current_period_end, current_period_end=current_period_end + ($2 || ' days')::interval, updated_at=now() WHERE id=$1`, [s.id, String(s.interval_days)]);
          await recordEvent(c, { subscriptionId: s.id, userId: s.user_id, type: 'AUTO_RENEWED', from: 'ACTIVE', to: 'ACTIVE' });
          summary.renewed++;
          return;
        }
      }
      await c.query(`UPDATE subscriptions SET status='EXPIRED', auto_renew=false, updated_at=now() WHERE id=$1`, [s.id]);
      await recordEvent(c, { subscriptionId: s.id, userId: s.user_id, type: s.status === 'ACTIVE' && s.auto_renew ? 'RENEWAL_FAILED_EXPIRED' : 'EXPIRED', from: s.status, to: 'EXPIRED' });
      await revokeUserPlayback(c, s.user_id, 'SUBSCRIPTION_EXPIRED');
      await sendEmail({ to: s.email, template: 'subscription_expired', subject: 'Your StreamSphere subscription has ended', body: `Your ${s.plan_name} subscription has expired. Free titles remain available; renew anytime to restore premium access.`, dedupeKey: `expired:${s.id}` }, c);
      summary.expired++;
    });
  }
  const r = await pool.query(`UPDATE playback_sessions SET status='EXPIRED', ended_at=now() WHERE status='ACTIVE' AND (expires_at < now() OR last_heartbeat_at < now() - interval '30 minutes')`);
  summary.sessionsExpired = r.rowCount ?? 0;
  return summary;
}
