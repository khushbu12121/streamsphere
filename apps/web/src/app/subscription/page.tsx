'use client';
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Crown, FlaskConical, ShieldCheck } from 'lucide-react';
import { ApiError, api, errorMessage, newIdempotencyKey } from '@/lib/api';
import type { Entitlement, Plan, Subscription } from '@/lib/types';
import { fmtDate, fmtDateTime, fmtMoney } from '@/lib/format';
import { RequireAuth } from '@/components/require-auth';
import { ErrorState, Modal, PageHeader, PageLoader, StatusBadge } from '@/components/ui';
import { useToast } from '@/components/toast';
import { PlanCard } from '@/components/plan-card';

const METHODS = [
  { id: 'pm_sandbox_success', label: 'Sandbox card — always succeeds' },
  { id: 'pm_sandbox_decline', label: 'Sandbox card — always declined' },
  { id: 'pm_sandbox_timeout', label: 'Sandbox provider timeout' },
];

function SubscriptionView() {
  const toast = useToast(); const qc = useQueryClient();
  const plans = useQuery({ queryKey: ['plans'], queryFn: () => api<Plan[]>('/subscriptions/plans').then((r) => r.data) });
  const me = useQuery({ queryKey: ['entitlement-full'], queryFn: () => api<{ entitlement: Entitlement; subscription: Subscription | null }>('/subscriptions/me').then((r) => r.data) });
  const history = useQuery({ queryKey: ['sub-history'], queryFn: () => api<{ events: any[]; payments: any[] }>('/subscriptions/me/history').then((r) => r.data) });
  const [checkout, setCheckout] = useState<Plan | null>(null);
  const [method, setMethod] = useState('pm_sandbox_success');
  const idemKey = useMemo(() => newIdempotencyKey('checkout'), [checkout]); // one key per checkout attempt => safe retries
  const refresh = () => ['entitlement-full', 'sub-history', 'entitlement'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));

  const pay = useMutation({
    mutationFn: () => api('/subscriptions/checkout', { method: 'POST', body: { planCode: checkout!.code, paymentMethod: method }, idempotencyKey: idemKey }),
    onSuccess: () => { toast('success', `Welcome to ${checkout!.name}! Premium titles are unlocked.`); setCheckout(null); refresh(); },
    onError: (e) => { toast('error', e instanceof ApiError && e.code === 'PAYMENT_DECLINED' ? 'Payment declined by the sandbox. No charge was made.' : errorMessage(e)); refresh(); },
  });
  const action = useMutation({
    mutationFn: (kind: 'cancel' | 'resume' | 'renew') => api(`/subscriptions/${kind}`, { method: 'POST', body: kind === 'renew' ? { paymentMethod: 'pm_sandbox_success' } : {}, idempotencyKey: kind === 'renew' ? newIdempotencyKey('renew') : undefined }),
    onSuccess: (_r, kind) => { toast('success', kind === 'cancel' ? 'Subscription cancelled. Access continues until the period ends.' : kind === 'resume' ? 'Auto-renew is back on.' : 'Renewed for another period.'); refresh(); },
    onError: (e) => toast('error', errorMessage(e)),
  });

  if (plans.isLoading || me.isLoading) return <PageLoader />;
  if (me.isError) return <div className="px-8 pt-28"><ErrorState error={me.error} /></div>;
  const ent = me.data!.entitlement; const sub = me.data!.subscription;
  return (
    <div className="mx-auto max-w-6xl px-4 pt-24 sm:px-8">
      <PageHeader title="Subscription" subtitle="Manage your plan, renewals and billing history" />
      <div className="mb-6 flex items-start gap-3 rounded-lg border border-sky-500/20 bg-sky-500/5 px-4 py-3 text-sm text-sky-200"><FlaskConical className="mt-0.5 h-4 w-4 shrink-0" />Payments use a local sandbox. No card details are collected and no real money is charged.</div>

      <section className="card mb-8 flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between" aria-label="Current plan">
        <div>
          <p className="text-xs uppercase tracking-wider text-zinc-500">Current plan</p>
          <p className="mt-1 flex items-center gap-2 font-display text-2xl text-white">{ent.includesPremium && <Crown className="h-5 w-5 text-gold" />}{ent.planName}{sub && <StatusBadge status={sub.isEntitled ? sub.status : 'EXPIRED'} />}</p>
          <p className="mt-1 text-sm text-zinc-400">
            {ent.subscriptionId ? (ent.subscriptionStatus === 'CANCELLED' ? `Cancelled — premium access until ${fmtDate(ent.currentPeriodEnd)}` : `Renews ${fmtDate(ent.currentPeriodEnd)} · ${ent.maxStreams} screens · ${ent.maxQuality}`)
              : sub?.status === 'EXPIRED' || (sub && !sub.isEntitled) ? `Your ${sub.plan?.name} subscription ended on ${fmtDate(sub.currentPeriodEnd)}.` : 'Free titles, 1 screen, 360p.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {ent.subscriptionStatus === 'ACTIVE' && <><button className="btn-outline" onClick={() => action.mutate('renew')} disabled={action.isPending}>Renew early (sandbox)</button><button className="btn-outline" onClick={() => confirm('Cancel your subscription? You keep access until the end of the period.') && action.mutate('cancel')} disabled={action.isPending}>Cancel subscription</button></>}
          {ent.subscriptionStatus === 'CANCELLED' && <button className="btn-primary" onClick={() => action.mutate('resume')} disabled={action.isPending}>Resume subscription</button>}
        </div>
      </section>

      <div className="grid gap-6 md:grid-cols-3">
        {plans.data?.map((p) => <PlanCard key={p.code} plan={p} current={p.code === ent.planCode} onChoose={() => setCheckout(p)} />)}
      </div>

      <section className="card mt-10 p-6" aria-label="Billing history">
        <h2 className="mb-4 font-display text-xl text-white">Billing history</h2>
        <div className="overflow-x-auto"><table className="table-base">
          <thead><tr><th>Date</th><th>Plan</th><th>Type</th><th>Amount</th><th>Status</th><th>Reference</th></tr></thead>
          <tbody>{history.data?.payments.map((p) => (
            <tr key={p.id}><td>{fmtDateTime(p.createdAt)}</td><td className="text-white">{p.planName}</td><td>{p.purpose.replace('_', ' ').toLowerCase()}</td><td>{fmtMoney(p.amountCents, p.currency)}</td><td><StatusBadge status={p.status} /></td><td className="font-mono text-xs text-zinc-500">{p.providerRef ?? p.failureReason ?? '—'}</td></tr>
          ))}</tbody>
        </table>{history.data?.payments.length === 0 && <p className="py-4 text-sm text-zinc-400">No payments yet.</p>}</div>
        <h3 className="mb-3 mt-8 text-sm font-semibold uppercase tracking-wider text-zinc-500">Subscription events</h3>
        <ol className="space-y-2 text-sm">{history.data?.events.map((e) => (
          <li key={e.id} className="flex items-center gap-3"><span className="w-36 shrink-0 text-zinc-500">{fmtDateTime(e.createdAt)}</span><span className="text-white">{e.type.replace(/_/g, ' ').toLowerCase()}</span><span className="text-zinc-500">{e.planName}{e.toStatus ? ` → ${e.toStatus.toLowerCase()}` : ''}</span></li>
        ))}</ol>
      </section>

      <Modal open={Boolean(checkout)} onClose={() => !pay.isPending && setCheckout(null)} title={`Subscribe to ${checkout?.name ?? ''}`}>
        {checkout && (
          <div className="space-y-4">
            <p className="text-sm text-zinc-400">{fmtMoney(checkout.priceCents, checkout.currency)} every {checkout.intervalDays} days. {sub?.isEntitled ? 'Your current plan will be replaced immediately.' : ''}</p>
            <fieldset>
              <legend className="label">Sandbox payment method</legend>
              <div className="space-y-2">{METHODS.map((m) => (
                <label key={m.id} className={clsx('flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2.5 text-sm', method === m.id ? 'border-brand bg-brand/10 text-white' : 'border-white/10 text-zinc-300')}>
                  <input type="radio" name="method" value={m.id} checked={method === m.id} onChange={() => setMethod(m.id)} className="accent-[#e5484d]" />{m.label}
                </label>
              ))}</div>
            </fieldset>
            <p className="flex items-center gap-2 text-xs text-zinc-500"><ShieldCheck className="h-4 w-4" />Retrying uses the same idempotency key, so you can never be charged twice.</p>
            <div className="flex justify-end gap-2"><button className="btn-outline" onClick={() => setCheckout(null)} disabled={pay.isPending}>Cancel</button><button className="btn-primary" onClick={() => pay.mutate()} disabled={pay.isPending}>{pay.isPending ? 'Processing…' : `Pay ${fmtMoney(checkout.priceCents, checkout.currency)}`}</button></div>
          </div>
        )}
      </Modal>
    </div>
  );
}
export default function Page() { return <RequireAuth><SubscriptionView /></RequireAuth>; }
