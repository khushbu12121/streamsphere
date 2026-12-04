'use client';
import Link from 'next/link';
import { use } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Play, Trash2, X } from 'lucide-react';
import { api, errorMessage } from '@/lib/api';
import type { Content } from '@/lib/types';
import { RequireAuth } from '@/components/require-auth';
import { EmptyState, ErrorState, PageHeader, PageLoader } from '@/components/ui';
import { useToast } from '@/components/toast';

function PlaylistView({ id }: { id: string }) {
  const toast = useToast(); const qc = useQueryClient(); const router = useRouter();
  const q = useQuery({ queryKey: ['playlist', id], queryFn: () => api<{ id: string; name: string; description: string; items: Content[] }>(`/library/playlists/${id}`).then((r) => r.data) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['playlist', id] }); qc.invalidateQueries({ queryKey: ['playlists'] }); };
  const remove = useMutation({ mutationFn: (cid: string) => api(`/library/playlists/${id}/items/${cid}`, { method: 'DELETE' }), onSuccess: () => { toast('success', 'Removed'); refresh(); }, onError: (e) => toast('error', errorMessage(e)) });
  const reorder = useMutation({ mutationFn: (ids: string[]) => api(`/library/playlists/${id}/order`, { method: 'PUT', body: { contentIds: ids } }), onSuccess: refresh, onError: (e) => toast('error', errorMessage(e)) });
  const del = useMutation({ mutationFn: () => api(`/library/playlists/${id}`, { method: 'DELETE' }), onSuccess: () => { toast('success', 'Playlist deleted'); qc.invalidateQueries({ queryKey: ['playlists'] }); router.push('/my-list'); } });
  if (q.isLoading) return <PageLoader />;
  if (q.isError) return <div className="px-8 pt-28"><ErrorState error={q.error} /></div>;
  const p = q.data!;
  const move = (i: number, d: number) => { const ids = p.items.map((x) => x.id); [ids[i], ids[i + d]] = [ids[i + d], ids[i]]; reorder.mutate(ids); };
  return (
    <div className="mx-auto max-w-4xl px-4 pt-24 sm:px-8">
      <Link href="/my-list" className="text-sm text-zinc-400 hover:text-white">← My List</Link>
      <PageHeader title={p.name} subtitle={p.description || `${p.items.length} titles`} actions={<button className="btn-outline" onClick={() => confirm('Delete this playlist?') && del.mutate()}><Trash2 className="h-4 w-4" />Delete</button>} />
      {p.items.length === 0 ? <EmptyState title="This playlist is empty" message="Add titles from any title page using the Playlist button." action={<Link className="btn-outline" href="/browse">Browse</Link>} /> : (
        <ol className="space-y-2">
          {p.items.map((c, i) => (
            <li key={c.id} className="card flex items-center gap-4 p-3">
              <span className="w-6 text-center font-display text-xl text-zinc-500">{i + 1}</span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={c.posterUrl ?? ''} alt="" className="h-20 w-14 rounded object-cover" />
              <div className="min-w-0 flex-1"><Link href={`/title/${c.slug}`} className="font-medium text-white hover:underline">{c.title}</Link><p className="text-xs text-zinc-500">{c.type === 'SERIES' ? 'Series' : 'Movie'} · {c.releaseYear} · {c.tier === 'PREMIUM' ? 'Premium' : 'Free'}</p></div>
              <div className="flex items-center gap-1">
                <button aria-label={`Move ${c.title} up`} disabled={i === 0 || reorder.isPending} onClick={() => move(i, -1)} className="rounded p-2 text-zinc-400 hover:bg-white/10 disabled:opacity-30"><ArrowUp className="h-4 w-4" /></button>
                <button aria-label={`Move ${c.title} down`} disabled={i === p.items.length - 1 || reorder.isPending} onClick={() => move(i, 1)} className="rounded p-2 text-zinc-400 hover:bg-white/10 disabled:opacity-30"><ArrowDown className="h-4 w-4" /></button>
                <Link aria-label={`Open ${c.title}`} href={`/title/${c.slug}`} className="rounded p-2 text-zinc-400 hover:bg-white/10"><Play className="h-4 w-4" /></Link>
                <button aria-label={`Remove ${c.title}`} onClick={() => remove.mutate(c.id)} className="rounded p-2 text-zinc-400 hover:bg-white/10 hover:text-red-300"><X className="h-4 w-4" /></button>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
export default function Page({ params }: { params: Promise<{ id: string }> }) { const { id } = use(params); return <RequireAuth><PlaylistView id={id} /></RequireAuth>; }
