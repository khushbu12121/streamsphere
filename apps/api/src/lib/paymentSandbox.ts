/**
 * Payment SANDBOX. No real payment processor is contacted and no card data is accepted.
 * The "payment method" is a sandbox token that deterministically succeeds or fails:
 *   pm_sandbox_success  -> charge succeeds
 *   pm_sandbox_decline  -> charge declined (card_declined)
 *   pm_sandbox_timeout  -> provider timeout (retry-safe thanks to idempotency keys)
 * Webhooks are HMAC-SHA256 signed with PAYMENT_WEBHOOK_SECRET, mirroring real providers.
 */
import crypto from 'node:crypto';
import { config } from './config.js';

export const SANDBOX_METHODS = ['pm_sandbox_success', 'pm_sandbox_decline', 'pm_sandbox_timeout'] as const;
export type SandboxMethod = (typeof SANDBOX_METHODS)[number];

export interface ChargeResult { status: 'SUCCEEDED' | 'FAILED'; providerRef: string; failureReason?: string }

const seen = new Map<string, ChargeResult>(); // provider-side idempotency (sandbox memory)

export async function charge(opts: { amountCents: number; currency: string; method: SandboxMethod; idempotencyKey: string }): Promise<ChargeResult> {
  const prior = seen.get(opts.idempotencyKey);
  if (prior) return prior;
  await new Promise((r) => setTimeout(r, 20));
  if (opts.method === 'pm_sandbox_timeout') {
    const err: any = new Error('Payment provider timed out');
    err.code = 'PROVIDER_TIMEOUT';
    throw err;
  }
  const result: ChargeResult = opts.method === 'pm_sandbox_success'
    ? { status: 'SUCCEEDED', providerRef: `sbx_ch_${crypto.randomUUID()}` }
    : { status: 'FAILED', providerRef: `sbx_ch_${crypto.randomUUID()}`, failureReason: 'card_declined' };
  seen.set(opts.idempotencyKey, result);
  return result;
}

export function signWebhook(payload: string, timestamp = Math.floor(Date.now() / 1000)) {
  const sig = crypto.createHmac('sha256', config.PAYMENT_WEBHOOK_SECRET).update(`${timestamp}.${payload}`).digest('hex');
  return `t=${timestamp},v1=${sig}`;
}

export function verifyWebhook(payload: string, header: string | undefined, toleranceSec = 300) {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]));
  const t = Number(parts.t);
  if (!t || !parts.v1 || Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;
  const expected = crypto.createHmac('sha256', config.PAYMENT_WEBHOOK_SECRET).update(`${t}.${payload}`).digest('hex');
  const a = Buffer.from(expected); const b = Buffer.from(parts.v1);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
