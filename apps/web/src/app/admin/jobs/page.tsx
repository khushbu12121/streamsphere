'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQuery, keepPreviousData } from '@tanstack/react-query';
import clsx from 'clsx';
import { LifeBuoy } from 'lucide-react';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { Job } from '@/lib/types';
import { fmtDateTime, relTime } from '@/lib/format';
import { EmptyState, ErrorState, PageHeader, Pagination, Spinner, StatusBadge } from '@/components/ui';
import { useToast } from '@/components/toast';
import { JobActions } from './job-actions';

const STATUSES = ['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED'];

export default function Jobs() {
  const { can } = useAuth(); const toast = useToast();
  const [status, setStatus] = useState(''); const [page, setPage] = useState(1);
  const list = useQuery({ queryKey: ['jobs', status, page], placeholderData: keepPreviousData, refetchInterval: 4000, queryFn: () => api<Job[]>(`/media/jobs?page=${page}&pageSize=20${status ? `&status=${status}` : ''}`) });
  const recover = useMutation({ mutationFn: () => api<{ recovered: number }>('/admin/maintenance/recover-jobs', { method: 'POST', body: { olderThanMinutes: 30 } }), onSuccess: (r) => { toast('success', `${r.data.recovered} stuck job(s) re-queued`); list.refetch(); }, onError: (e) => toast('error', errorMessage(e)) });
  const stats = (list.data?.meta?.stats ?? {}) as Record<string, number>;
  return (
    <div>
      <PageHeader title="Processing jobs" subtitle="Validation, metadata extraction, thumbnails and transcoding — auto-refreshing" actions={can('jobs:manage') && <button className="btn-outline btn-sm" onClick={() => recover.mutate()}><LifeBuoy className="h-4 w-4" />Recover stuck jobs</button>} />
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {STATUSES.map((s) => (
          <button key={s} onClick={() => { setStatus(status === s ? '' : s); setPage(1); }} aria-pressed={status === s} className={clsx('card p-4 text-left transition hover:border-white/20', status === s && 'border-brand/60')}>
            <StatusBadge status={s} /><p className="mt-2 font-display text-2xl text-white">{stats[s] ?? 0}</p>
          </button>
        ))}
      </div>
      {list.isError ? <ErrorState error={list.error} /> : list.isLoading ? <Spinner /> : list.data!.data.length === 0 ? <EmptyState title="No jobs in this state" /> : (
        <div className="card overflow-x-auto"><table className="table-base">
          <thead><tr><th>Job</th><th>Title / file</th><th>Status</th><th>Attempts</th><th>Details</th><th>Updated</th><th /></tr></thead>
          <tbody>{list.data!.data.map((j) => (
            <tr key={j.id}>
              <td className="font-mono text-xs">{j.id.slice(0, 8)}</td>
              <td><p className="text-white">{j.contentTitle}</p><Link href={`/admin/media/${j.assetId}`} className="text-xs text-zinc-500 hover:underline">{j.originalFilename}</Link></td>
              <td><StatusBadge status={j.status} /></td><td>{j.attempts}/{j.maxAttempts}</td>
              <td className="max-w-xs text-xs">{j.lastError ? <span className="text-red-300">{j.lastError}</span> : j.result?.transcoder ? `${j.result.transcoder}${j.result.cached ? ' (cached)' : ''}` : '—'}</td>
              <td className="text-xs" title={fmtDateTime(j.finishedAt ?? j.startedAt ?? j.createdAt)}>{relTime(j.finishedAt ?? j.startedAt ?? j.createdAt)}</td>
              <td><JobActions job={j} onChange={() => list.refetch()} /></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <Pagination meta={list.data?.meta} onPage={setPage} />
    </div>
  );
}
