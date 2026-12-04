'use client';
import { Fragment, useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import clsx from 'clsx';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDateTime } from '@/lib/format';
import { EmptyState, ErrorState, PageHeader, Pagination, Spinner, StatusBadge } from '@/components/ui';

export default function Audit() {
  const { can } = useAuth();
  const [tab, setTab] = useState<'audit' | 'emails'>('audit');
  const [f, setF] = useState({ action: '', severity: '', page: 1 });
  const [open, setOpen] = useState<number | null>(null);
  const qs = new URLSearchParams(Object.entries({ action: f.action, severity: f.severity, page: String(f.page), pageSize: '30' }).filter(([, v]) => v)).toString();
  const audit = useQuery({ queryKey: ['audit', qs], enabled: tab === 'audit', placeholderData: keepPreviousData, queryFn: () => api<any[]>(`/admin/audit?${qs}`) });
  const [ep, setEp] = useState(1);
  const emails = useQuery({ queryKey: ['emails', ep], enabled: tab === 'emails' && can('users:read'), queryFn: () => api<any[]>(`/admin/emails?page=${ep}&pageSize=20`) });
  return (
    <div>
      <PageHeader title="Audit & notifications" subtitle="Security events, admin actions and the development email outbox" />
      <div className="mb-4 flex gap-2" role="tablist">
        <button role="tab" aria-selected={tab === 'audit'} className={clsx('chip', tab === 'audit' && 'chip-active')} onClick={() => setTab('audit')}>Audit log</button>
        {can('users:read') && <button role="tab" aria-selected={tab === 'emails'} className={clsx('chip', tab === 'emails' && 'chip-active')} onClick={() => setTab('emails')}>Email outbox</button>}
      </div>
      {tab === 'audit' ? (<>
        <div className="mb-4 flex flex-wrap gap-2">
          <select aria-label="Action" className="input w-auto" value={f.action} onChange={(e) => setF({ ...f, action: e.target.value, page: 1 })}>
            <option value="">All actions</option>{['auth.', 'playback.', 'content.', 'media.', 'subscription.', 'payment.', 'user.', 'authz.'].map((a) => <option key={a} value={a}>{a.replace('.', '')}</option>)}
          </select>
          <select aria-label="Severity" className="input w-auto" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value, page: 1 })}><option value="">All severities</option><option>INFO</option><option>WARN</option><option>SECURITY</option></select>
        </div>
        {audit.isError ? <ErrorState error={audit.error} /> : audit.isLoading ? <Spinner /> : audit.data!.data.length === 0 ? <EmptyState title="No audit events" /> : (
          <div className="card overflow-x-auto"><table className="table-base">
            <thead><tr><th>Time</th><th>Action</th><th>Severity</th><th>Actor</th><th>Entity</th><th>Request</th></tr></thead>
            <tbody>{audit.data!.data.map((a) => (
              <Fragment key={a.id}>
                <tr className="cursor-pointer" onClick={() => setOpen(open === a.id ? null : a.id)} aria-expanded={open === a.id}>
                  <td className="whitespace-nowrap text-xs">{fmtDateTime(a.createdAt)}</td><td className="font-mono text-xs text-white">{a.action}</td><td><StatusBadge status={a.severity} /></td>
                  <td className="text-xs">{a.actorEmail ?? 'system'}</td><td className="text-xs">{a.entityType}{a.entityId ? ` · ${String(a.entityId).slice(0, 8)}` : ''}</td><td className="font-mono text-[11px] text-zinc-500">{a.requestId?.slice(0, 8) ?? '—'}</td>
                </tr>
                {open === a.id && <tr><td colSpan={6}><pre className="overflow-x-auto rounded bg-ink-950 p-3 text-xs text-zinc-300">{JSON.stringify({ ...a.details, ip: a.ip, requestId: a.requestId }, null, 2)}</pre></td></tr>}
              </Fragment>
            ))}</tbody>
          </table></div>
        )}
        <Pagination meta={audit.data?.meta} onPage={(p) => setF({ ...f, page: p })} />
      </>) : (<>
        {emails.isLoading ? <Spinner /> : emails.data?.data.length === 0 ? <EmptyState title="No emails yet" /> : (
          <ul className="space-y-2">{emails.data?.data.map((m) => (
            <li key={m.id} className="card p-4"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-medium text-white">{m.subject}</p><span className="flex items-center gap-2 text-xs text-zinc-500">{fmtDateTime(m.createdAt)} <StatusBadge status={m.status === 'LOGGED' ? 'INFO' : m.status} /></span></div>
              <p className="text-xs text-zinc-500">To {m.to} · template {m.template}</p><p className="mt-2 text-sm text-zinc-300">{m.body}</p></li>
          ))}</ul>
        )}
        <Pagination meta={emails.data?.meta} onPage={setEp} />
      </>)}
    </div>
  );
}
