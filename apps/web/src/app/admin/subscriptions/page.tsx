'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { Gift, Search, Timer } from 'lucide-react';
import { api, errorMessage } from '@/lib/api';
import type { Subscription } from '@/lib/types';
import { fmtDate, fmtDateTime } from '@/lib/format';
import { EmptyState, ErrorState, Modal, PageHeader, Pagination, Spinner, StatusBadge } from '@/components/ui';
import { useToast } from '@/components/toast';

export default function SupportSubscriptions() {
  const toast = useToast(); const qc = useQueryClient();
  const [f, setF] = useState({ q: '', status: '', page: 1 });
  const [events, setEvents] = useState<Subscription | null>(null);
  const [grant, setGrant] = useState(false);
  const [g, setG] = useState({ email: '', planCode: 'PREMIUM_MONTHLY', days: 7, reason: '' });
  const qs = new URLSearchParams(Object.entries({ q: f.q, status: f.status, page: String(f.page), pageSize: '20' }).filter(([, v]) => v)).toString();
  const list = useQuery({ queryKey: ['admin-subs', qs], placeholderData: keepPreviousData, queryFn: () => api<Subscription[]>(`/admin/subscriptions?${qs}`) });
  const ev = useQuery({ queryKey: ['sub-events', events?.id], enabled: Boolean(events), queryFn: () => api<any[]>(`/admin/subscriptions/${events!.id}/events`).then((r) => r.data) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-subs'] });
  const act = useMutation({
    mutationFn: ({ id, action, body }: { id: string; action: string; body?: object }) => api(`/admin/subscriptions/${id}/${action}`, { method: 'POST', body: body ?? {} }),
    onSuccess: (_r, v) => { toast('success', `Subscription ${v.action === 'expire' ? 'expired — active streams revoked' : v.action === 'extend' ? 'extended' : 'cancelled'}`); refresh(); },
    onError: (e) => toast('error', errorMessage(e)),
  });
  const sweep = useMutation({ mutationFn: () => api<any>('/admin/maintenance/sweep', { method: 'POST' }), onSuccess: (r) => { toast('success', `Sweep: ${r.data.expired} expired, ${r.data.renewed} auto-renewed, ${r.data.sessionsExpired} idle sessions closed`); refresh(); } });
  const doGrant = useMutation({
    mutationFn: async () => {
      const users = await api<any[]>(`/admin/users?q=${encodeURIComponent(g.email)}&pageSize=5`);
      const u = users.data.find((x) => x.email.toLowerCase() === g.email.toLowerCase());
      if (!u) throw new Error('No user with that email');
      return api('/admin/subscriptions/grant', { method: 'POST', body: { userId: u.id, planCode: g.planCode, days: Number(g.days), reason: g.reason || undefined } });
    },
    onSuccess: () => { toast('success', 'Complimentary subscription granted'); setGrant(false); refresh(); },
    onError: (e) => toast('error', errorMessage(e)),
  });
  return (
    <div>
      <PageHeader title="Subscriptions" subtitle="Support tools: inspect, extend, expire, cancel or grant" actions={<>
        <button className="btn-outline btn-sm" onClick={() => sweep.mutate()} disabled={sweep.isPending}><Timer className="h-4 w-4" />Run expiry sweep</button>
        <button className="btn-primary btn-sm" onClick={() => setGrant(true)}><Gift className="h-4 w-4" />Grant subscription</button>
      </>} />
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative min-w-[220px] flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
          <input aria-label="Search subscriber" className="input pl-9" placeholder="Search email or name…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value, page: 1 })} /></div>
        <select aria-label="Status" className="input w-auto" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value, page: 1 })}><option value="">All statuses</option>{['ACTIVE', 'CANCELLED', 'EXPIRED', 'PENDING'].map((s) => <option key={s}>{s}</option>)}</select>
      </div>
      {list.isError ? <ErrorState error={list.error} /> : list.isLoading ? <Spinner /> : list.data!.data.length === 0 ? <EmptyState title="No subscriptions match" /> : (
        <div className="card overflow-x-auto"><table className="table-base">
          <thead><tr><th>Subscriber</th><th>Plan</th><th>Status</th><th>Period end</th><th>Auto-renew</th><th className="text-right">Actions</th></tr></thead>
          <tbody>{list.data!.data.map((s) => (
            <tr key={s.id}>
              <td><p className="text-white">{s.user?.displayName}</p><p className="text-xs text-zinc-500">{s.user?.email}</p></td>
              <td>{s.plan?.name}</td>
              <td><StatusBadge status={s.status} />{!s.isEntitled && s.status !== 'EXPIRED' && <span className="ml-1 text-xs text-red-300">(lapsed)</span>}</td>
              <td className="text-xs">{fmtDate(s.currentPeriodEnd)}</td><td className="text-xs">{s.autoRenew ? 'Yes' : 'No'}</td>
              <td><div className="flex justify-end gap-1.5">
                <button className="btn-outline btn-sm" onClick={() => setEvents(s)}>History</button>
                {['ACTIVE', 'CANCELLED'].includes(s.status) && <button className="btn-outline btn-sm" onClick={() => act.mutate({ id: s.id, action: 'extend', body: { days: 7, reason: 'Support goodwill' } })}>+7 days</button>}
                {s.status === 'ACTIVE' && <button className="btn-outline btn-sm" onClick={() => act.mutate({ id: s.id, action: 'cancel' })}>Cancel</button>}
                {s.status !== 'EXPIRED' && <button className="btn-danger btn-sm" onClick={() => confirm(`Expire ${s.user?.email}'s subscription now? Their active streams will stop.`) && act.mutate({ id: s.id, action: 'expire', body: { reason: 'Expired by support' } })}>Expire now</button>}
              </div></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <Pagination meta={list.data?.meta} onPage={(p) => setF({ ...f, page: p })} />

      <Modal open={Boolean(events)} onClose={() => setEvents(null)} title={`History · ${events?.user?.email ?? ''}`}>
        {ev.isLoading ? <Spinner /> : <ol className="space-y-3 text-sm">{ev.data?.map((e) => (
          <li key={e.id} className="border-l-2 border-white/10 pl-3"><p className="text-white">{e.type.replace(/_/g, ' ').toLowerCase()} {e.toStatus && <StatusBadge status={e.toStatus} className="ml-1" />}</p><p className="text-xs text-zinc-500">{fmtDateTime(e.createdAt)}{e.details?.reason ? ` · ${e.details.reason}` : ''}</p></li>
        ))}</ol>}
      </Modal>
      <Modal open={grant} onClose={() => setGrant(false)} title="Grant complimentary subscription">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); doGrant.mutate(); }}>
          <div><label className="label" htmlFor="g-email">User email</label><input id="g-email" type="email" required className="input" value={g.email} onChange={(e) => setG({ ...g, email: e.target.value })} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label" htmlFor="g-plan">Plan</label><select id="g-plan" className="input" value={g.planCode} onChange={(e) => setG({ ...g, planCode: e.target.value })}><option value="PREMIUM_MONTHLY">Premium</option><option value="PREMIUM_FAMILY">Premium Family</option></select></div>
            <div><label className="label" htmlFor="g-days">Days</label><input id="g-days" type="number" min={1} max={365} required className="input" value={g.days} onChange={(e) => setG({ ...g, days: Number(e.target.value) })} /></div>
          </div>
          <div><label className="label" htmlFor="g-reason">Reason</label><input id="g-reason" className="input" maxLength={200} value={g.reason} onChange={(e) => setG({ ...g, reason: e.target.value })} placeholder="e.g. Outage compensation" /></div>
          <div className="flex justify-end gap-2"><button type="button" className="btn-outline" onClick={() => setGrant(false)}>Cancel</button><button className="btn-primary" disabled={doGrant.isPending}>Grant</button></div>
        </form>
      </Modal>
    </div>
  );
}
