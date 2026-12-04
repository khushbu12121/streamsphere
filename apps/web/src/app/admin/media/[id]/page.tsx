'use client';
import Link from 'next/link';
import { Fragment, use } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { Asset } from '@/lib/types';
import { fmtBytes, fmtDateTime, fmtDuration } from '@/lib/format';
import { ErrorState, PageHeader, PageLoader, StatusBadge } from '@/components/ui';
import { useToast } from '@/components/toast';
import { JobActions } from '../../jobs/job-actions';

export default function AssetDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can } = useAuth(); const toast = useToast(); const qc = useQueryClient();
  const q = useQuery({ queryKey: ['asset', id], refetchInterval: (s) => (['UPLOADED', 'PROCESSING'].includes(s.state.data?.status ?? '') ? 2500 : false), queryFn: () => api<Asset>(`/media/assets/${id}`).then((r) => r.data) });
  const reprocess = useMutation({ mutationFn: () => api(`/media/assets/${id}/reprocess`, { method: 'POST' }), onSuccess: () => { toast('success', 'Reprocessing queued'); qc.invalidateQueries({ queryKey: ['asset', id] }); }, onError: (e) => toast('error', errorMessage(e)) });
  if (q.isLoading) return <PageLoader />;
  if (q.isError) return <ErrorState error={q.error} />;
  const a = q.data!;
  const meta: [string, string][] = [['Status', a.status], ['Title', a.contentTitle ?? ''], ['Duration', fmtDuration(a.durationSec) || '—'], ['Resolution', a.width ? `${a.width}×${a.height}` : '—'],
    ['Video codec', a.videoCodec ?? '—'], ['Audio codec', a.audioCodec ?? '—'], ['MIME type', a.mimeType], ['Size', fmtBytes(a.sizeBytes)], ['SHA-256', a.checksumSha256 ?? '—'], ['Created', fmtDateTime(a.createdAt)]];
  return (
    <div>
      <Link href="/admin/media" className="text-sm text-zinc-400 hover:text-white">← Media assets</Link>
      <PageHeader title={a.originalFilename} subtitle={`Asset ${a.id}`} actions={can('jobs:manage') && <button className="btn-outline btn-sm" onClick={() => reprocess.mutate()} disabled={reprocess.isPending}><RefreshCw className="h-4 w-4" />Reprocess</button>} />
      {a.error && <div role="alert" className="mb-6 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">{a.error}</div>}
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <dl className="card grid grid-cols-[140px_1fr] gap-x-4 gap-y-2 p-6 text-sm">
          {meta.map(([k, v]) => <Fragment key={k}><dt className="text-zinc-500">{k}</dt><dd className="break-all text-zinc-200">{k === 'Status' ? <StatusBadge status={v} /> : v}</dd></Fragment>)}
        </dl>
        <div className="card p-4">
          <p className="label">Thumbnail</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {a.thumbnailUrl ? <img src={a.thumbnailUrl} alt="Generated thumbnail" className="w-full rounded" /> : <p className="text-sm text-zinc-500">Not generated yet.</p>}
        </div>
      </div>
      <section className="card mt-6 p-6" aria-label="Renditions">
        <h2 className="mb-3 font-display text-xl text-white">Renditions</h2>
        {a.renditions?.length ? <table className="table-base"><thead><tr><th>Label</th><th>Resolution</th><th>Bitrate</th><th>Size</th><th>Mode</th></tr></thead>
          <tbody>{a.renditions.map((r: any) => <tr key={r.id}><td className="text-white">{r.label}</td><td>{r.width}×{r.height}</td><td>{r.bitrateKbps ? `${r.bitrateKbps} kbps` : '—'}</td><td>{fmtBytes(r.sizeBytes)}</td><td>{r.isPassthrough ? <span className="text-amber-300">Passthrough (no FFmpeg)</span> : 'FFmpeg H.264/AAC'}</td></tr>)}</tbody></table>
          : <p className="text-sm text-zinc-500">No renditions yet.</p>}
      </section>
      <section className="card mt-6 p-6" aria-label="Processing jobs">
        <h2 className="mb-3 font-display text-xl text-white">Processing jobs</h2>
        <table className="table-base"><thead><tr><th>Job</th><th>Status</th><th>Attempts</th><th>Result / error</th><th>Created</th><th /></tr></thead>
          <tbody>{a.jobs?.map((j) => (
            <tr key={j.id}><td className="font-mono text-xs">{j.id.slice(0, 8)}</td><td><StatusBadge status={j.status} /></td><td>{j.attempts}/{j.maxAttempts}</td>
              <td className="max-w-sm text-xs">{j.lastError ? <span className="text-red-300">{j.lastError}</span> : j.result ? `${j.result.transcoder} · ${j.result.renditions?.join(', ')}` : '—'}</td><td className="text-xs">{fmtDateTime(j.createdAt)}</td>
              <td className="text-right"><JobActions job={j} onChange={() => qc.invalidateQueries({ queryKey: ['asset', id] })} /></td></tr>
          ))}</tbody></table>
      </section>
    </div>
  );
}
