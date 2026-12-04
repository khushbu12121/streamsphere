'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { History } from 'lucide-react';
import { api } from '@/lib/api';
import { fmtDateTime, fmtDuration } from '@/lib/format';
import { RequireAuth } from '@/components/require-auth';
import { EmptyState, ErrorState, PageHeader, PageLoader, Pagination } from '@/components/ui';
import { useToast } from '@/components/toast';

function HistoryView() {
  const [page, setPage] = useState(1);
  const toast = useToast(); const qc = useQueryClient();
  const q = useQuery({ queryKey: ['history', page], queryFn: () => api<any[]>(`/playback/history?page=${page}&pageSize=20`) });
  const clear = useMutation({ mutationFn: () => api('/playback/history', { method: 'DELETE' }), onSuccess: () => { toast('success', 'Watch history cleared'); qc.invalidateQueries({ queryKey: ['history'] }); } });
  return (
    <div className="mx-auto max-w-4xl px-4 pt-24 sm:px-8">
      <PageHeader title="Watch history" subtitle="Everything you've played, newest first" actions={q.data?.data.length ? <button className="btn-outline" onClick={() => confirm('Clear your entire watch history?') && clear.mutate()}>Clear history</button> : undefined} />
      {q.isLoading ? <PageLoader /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data!.data.length === 0 ? <EmptyState icon={<History className="h-8 w-8" />} title="Nothing watched yet" action={<Link href="/" className="btn-outline">Find something to watch</Link>} /> : (
        <ul className="divide-y divide-white/5 overflow-hidden rounded-xl border border-white/5">
          {q.data!.data.map((h) => (
            <li key={h.id} className="flex items-center gap-4 bg-ink-850 px-4 py-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={h.posterUrl ?? h.seriesPoster} alt="" className="h-16 w-11 rounded object-cover" />
              <div className="min-w-0 flex-1">
                <Link href={h.type === 'EPISODE' ? `/watch/${h.contentId}` : `/title/${h.slug}`} className="truncate font-medium text-white hover:underline">{h.seriesTitle ? `${h.seriesTitle} · S${h.seasonNumber}:E${h.episodeNumber} ${h.title}` : h.title}</Link>
                <p className="text-xs text-zinc-500">{fmtDateTime(h.lastAt)} · watched {fmtDuration(h.watchedSec) || '0s'}</p>
              </div>
              <Link href={`/watch/${h.contentId}`} className="btn-outline btn-sm">Play</Link>
            </li>
          ))}
        </ul>
      )}
      <Pagination meta={q.data?.meta} onPage={setPage} />
    </div>
  );
}
export default function Page() { return <RequireAuth><HistoryView /></RequireAuth>; }
