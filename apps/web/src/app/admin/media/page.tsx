'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { Asset, Content } from '@/lib/types';
import { fmtBytes, fmtDateTime, fmtDuration } from '@/lib/format';
import { MediaUploader } from '@/components/media-uploader';
import { EmptyState, ErrorState, PageHeader, Pagination, Spinner, StatusBadge } from '@/components/ui';

export default function MediaAssets() {
  const { can } = useAuth();
  const [status, setStatus] = useState(''); const [page, setPage] = useState(1); const [target, setTarget] = useState('');
  const list = useQuery({ queryKey: ['assets', status, page], placeholderData: keepPreviousData, refetchInterval: 5000, queryFn: () => api<Asset[]>(`/media/assets?page=${page}&pageSize=20${status ? `&status=${status}` : ''}`) });
  const targets = useQuery({ queryKey: ['upload-targets'], enabled: can('media:upload'), queryFn: () => api<Content[]>('/admin/catalog/content?pageSize=100&sort=title').then((r) => r.data.filter((c) => c.type !== 'SERIES')) });
  return (
    <div>
      <PageHeader title="Media assets" subtitle="Uploaded source files, their validation and transcoding status" />
      {can('media:upload') && (
        <section className="card mb-6 p-5" aria-label="Upload media">
          <label className="label" htmlFor="target">Upload media for</label>
          <select id="target" className="input mb-4 max-w-md" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Select a movie or episode…</option>
            {targets.data?.map((c) => <option key={c.id} value={c.id}>{c.title}{c.type === 'EPISODE' ? ` (S${c.seasonNumber}E${c.episodeNumber})` : ''} — {c.status.toLowerCase()}</option>)}
          </select>
          {target && <MediaUploader contentId={target} onDone={() => list.refetch()} />}
        </section>
      )}
      <div className="mb-4 flex gap-2">
        <select aria-label="Filter by status" className="input w-auto" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All statuses</option>{['UPLOADING', 'UPLOADED', 'PROCESSING', 'READY', 'FAILED'].map((s) => <option key={s}>{s}</option>)}
        </select>
      </div>
      {list.isError ? <ErrorState error={list.error} /> : list.isLoading ? <Spinner /> : list.data!.data.length === 0 ? <EmptyState title="No assets" /> : (
        <div className="card overflow-x-auto"><table className="table-base">
          <thead><tr><th>Asset</th><th>Title</th><th>Status</th><th>Duration</th><th>Resolution</th><th>Size</th><th>Created</th></tr></thead>
          <tbody>{list.data!.data.map((a) => (
            <tr key={a.id}>
              <td><div className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {a.thumbnailUrl ? <img src={a.thumbnailUrl} alt="" className="h-9 w-16 rounded object-cover" /> : <div className="h-9 w-16 rounded bg-ink-700" />}
                <Link href={`/admin/media/${a.id}`} className="text-white hover:underline">{a.originalFilename}</Link></div>{a.error && <p className="mt-1 max-w-xs truncate text-xs text-red-300" title={a.error}>{a.error}</p>}</td>
              <td>{a.contentTitle}</td><td><StatusBadge status={a.status} /></td><td>{fmtDuration(a.durationSec)}</td><td>{a.width ? `${a.width}×${a.height}` : '—'}</td><td>{fmtBytes(a.sizeBytes)}</td><td className="text-xs">{fmtDateTime(a.createdAt)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <Pagination meta={list.data?.meta} onPage={setPage} />
    </div>
  );
}
