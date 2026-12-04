'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { Content } from '@/lib/types';
import { fmtDate } from '@/lib/format';
import { EmptyState, ErrorState, PageHeader, Pagination, Spinner, StatusBadge } from '@/components/ui';
import { useToast } from '@/components/toast';

export default function AdminContent() {
  const { can } = useAuth();
  const toast = useToast(); const qc = useQueryClient();
  const [f, setF] = useState({ q: '', status: '', type: '', page: 1 });
  const qs = new URLSearchParams(Object.entries({ ...f, page: String(f.page), pageSize: '20', sort: 'recent' }).filter(([, v]) => v) as [string, string][]).toString();
  const list = useQuery({ queryKey: ['admin-content', qs], placeholderData: keepPreviousData, queryFn: () => api<Content[]>(`/admin/catalog/content?${qs}`) });
  const transition = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'publish' | 'unpublish' }) => api(`/admin/catalog/content/${id}/${action}`, { method: 'POST' }),
    onSuccess: (_r, v) => { toast('success', v.action === 'publish' ? 'Published' : 'Moved to draft'); qc.invalidateQueries({ queryKey: ['admin-content'] }); },
    onError: (e) => toast('error', errorMessage(e)),
  });
  return (
    <div>
      <PageHeader title="Content" subtitle="Movies, series and episodes — drafts included" actions={can('content:write') && <Link href="/admin/content/new" className="btn-primary"><Plus className="h-4 w-4" />New title</Link>} />
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
          <input aria-label="Search content" className="input pl-9" placeholder="Search titles…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value, page: 1 })} />
        </div>
        <select aria-label="Status" className="input w-auto" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value, page: 1 })}><option value="">All statuses</option><option>DRAFT</option><option>PUBLISHED</option><option>ARCHIVED</option></select>
        <select aria-label="Type" className="input w-auto" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value, page: 1 })}><option value="">All types</option><option value="MOVIE">Movies</option><option value="SERIES">Series</option><option value="EPISODE">Episodes</option></select>
      </div>
      {list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : list.isLoading ? <Spinner /> : list.data!.data.length === 0 ? <EmptyState title="No content found" /> : (
        <div className="card overflow-x-auto">
          <table className="table-base">
            <thead><tr><th>Title</th><th>Type</th><th>Tier</th><th>Status</th><th>Media</th><th>Updated</th><th className="text-right">Actions</th></tr></thead>
            <tbody>
              {list.data!.data.map((c) => (
                <tr key={c.id}>
                  <td><div className="flex items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={c.posterUrl ?? ''} alt="" className="h-12 w-8 rounded object-cover" />
                    <div><Link href={`/admin/content/${c.id}`} className="font-medium text-white hover:underline">{c.title}</Link>{c.type === 'EPISODE' && <p className="text-xs text-zinc-500">S{c.seasonNumber} · E{c.episodeNumber}</p>}</div>
                  </div></td>
                  <td className="text-xs">{c.type}</td>
                  <td><StatusBadge status={c.tier} /></td>
                  <td><StatusBadge status={c.status} /></td>
                  <td className="text-xs">{c.type === 'SERIES' ? `${c.episodeCount} eps` : c.hasMedia ? <span className="text-emerald-300">Ready</span> : <span className="text-zinc-500">None</span>}</td>
                  <td className="text-xs">{fmtDate(c.updatedAt)}</td>
                  <td className="text-right">
                    <div className="flex justify-end gap-2">
                      <Link href={`/admin/content/${c.id}`} className="btn-outline btn-sm">Edit</Link>
                      {can('content:publish') && (c.status === 'PUBLISHED'
                        ? <button className="btn-outline btn-sm" disabled={transition.isPending} onClick={() => transition.mutate({ id: c.id, action: 'unpublish' })}>Unpublish</button>
                        : <button className="btn-primary btn-sm" disabled={transition.isPending} onClick={() => transition.mutate({ id: c.id, action: 'publish' })}>Publish</button>)}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination meta={list.data?.meta} onPage={(p) => setF({ ...f, page: p })} />
    </div>
  );
}
