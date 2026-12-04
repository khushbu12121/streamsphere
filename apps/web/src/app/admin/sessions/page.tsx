'use client';
import { useState } from 'react';
import { useMutation, useQuery, keepPreviousData } from '@tanstack/react-query';
import { api, errorMessage } from '@/lib/api';
import { fmtDateTime, relTime } from '@/lib/format';
import { EmptyState, ErrorState, PageHeader, Pagination, Spinner, StatusBadge } from '@/components/ui';
import { useToast } from '@/components/toast';

export default function Sessions() {
  const toast = useToast();
  const [status, setStatus] = useState('ACTIVE'); const [page, setPage] = useState(1);
  const list = useQuery({ queryKey: ['admin-sessions', status, page], placeholderData: keepPreviousData, refetchInterval: 10000, queryFn: () => api<any[]>(`/admin/playback/sessions?page=${page}&pageSize=25${status ? `&status=${status}` : ''}`) });
  const revoke = useMutation({ mutationFn: (id: string) => api(`/admin/playback/sessions/${id}/revoke`, { method: 'POST', body: { reason: 'Revoked by support' } }), onSuccess: () => { toast('success', 'Session revoked — the stream stops on its next request'); list.refetch(); }, onError: (e) => toast('error', errorMessage(e)) });
  return (
    <div>
      <PageHeader title="Playback sessions" subtitle="Server-side playback sessions. Revoking one invalidates its signed URLs immediately." />
      <div className="mb-4 flex gap-2">{['ACTIVE', 'ENDED', 'REVOKED', 'EXPIRED', ''].map((s) => (
        <button key={s || 'all'} aria-pressed={status === s} className={`chip ${status === s ? 'chip-active' : ''}`} onClick={() => { setStatus(s); setPage(1); }}>{s || 'All'}</button>
      ))}</div>
      {list.isError ? <ErrorState error={list.error} /> : list.isLoading ? <Spinner /> : list.data!.data.length === 0 ? <EmptyState title="No sessions" /> : (
        <div className="card overflow-x-auto"><table className="table-base">
          <thead><tr><th>Viewer</th><th>Title</th><th>Device</th><th>Started</th><th>Last heartbeat</th><th>Status</th><th /></tr></thead>
          <tbody>{list.data!.data.map((s) => (
            <tr key={s.id}>
              <td><p className="text-white">{s.displayName}</p><p className="text-xs text-zinc-500">{s.email}</p></td>
              <td>{s.title} <StatusBadge status={s.tier} className="ml-1" /></td><td className="text-xs">{s.deviceName}<br /><span className="text-zinc-500">{s.ip}</span></td>
              <td className="text-xs">{fmtDateTime(s.startedAt)}</td><td className="text-xs">{relTime(s.lastHeartbeatAt)}</td>
              <td><StatusBadge status={s.status} />{s.revokeReason && <p className="mt-1 text-[11px] text-zinc-500">{s.revokeReason.replace(/_/g, ' ').toLowerCase()}</p>}</td>
              <td className="text-right">{s.status === 'ACTIVE' && <button className="btn-danger btn-sm" onClick={() => revoke.mutate(s.id)}>Revoke</button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <Pagination meta={list.data?.meta} onPage={setPage} />
    </div>
  );
}
