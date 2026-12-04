'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Bookmark, ListVideo, Plus } from 'lucide-react';
import { api, errorMessage } from '@/lib/api';
import type { Content } from '@/lib/types';
import { RequireAuth } from '@/components/require-auth';
import { CatalogGrid } from '@/components/catalog-grid';
import { EmptyState, ErrorState, FieldError, Modal, PageHeader, Skeleton } from '@/components/ui';
import { useToast } from '@/components/toast';

const schema = z.object({ name: z.string().trim().min(1, 'Name is required').max(80), description: z.string().max(300).optional() });

function MyList() {
  const favs = useQuery({ queryKey: ['favorites'], queryFn: () => api<Content[]>('/library/favorites').then((r) => r.data) });
  const lists = useQuery({ queryKey: ['playlists'], queryFn: () => api<{ id: string; name: string; description: string; itemCount: number; coverUrl: string | null }[]>('/library/playlists').then((r) => r.data) });
  const [open, setOpen] = useState(false);
  const toast = useToast(); const qc = useQueryClient();
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });
  const create = useMutation({
    mutationFn: (v: z.infer<typeof schema>) => api('/library/playlists', { method: 'POST', body: v }),
    onSuccess: () => { toast('success', 'Playlist created'); qc.invalidateQueries({ queryKey: ['playlists'] }); setOpen(false); form.reset(); },
    onError: (e) => toast('error', errorMessage(e)),
  });
  return (
    <div className="mx-auto max-w-[1600px] px-4 pt-24 sm:px-8">
      <PageHeader title="My List" subtitle="Saved titles and your playlists" actions={<button className="btn-primary" onClick={() => setOpen(true)}><Plus className="h-4 w-4" />New playlist</button>} />
      <section className="mb-12" aria-label="Playlists">
        <h2 className="mb-4 font-display text-xl text-white">Playlists</h2>
        {lists.isLoading ? <div className="grid grid-cols-2 gap-4 sm:grid-cols-4"><Skeleton className="h-28" /><Skeleton className="h-28" /></div>
          : lists.isError ? <ErrorState error={lists.error} />
          : lists.data!.length === 0 ? <EmptyState icon={<ListVideo className="h-8 w-8" />} title="No playlists yet" message="Group titles into playlists for movie nights and binges." />
          : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {lists.data!.map((p) => (
                <Link key={p.id} href={`/playlists/${p.id}`} className="card group flex items-center gap-4 p-3 transition hover:border-white/20">
                  <div className="h-24 w-16 shrink-0 overflow-hidden rounded-md bg-ink-700">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {p.coverUrl ? <img src={p.coverUrl} alt="" className="h-full w-full object-cover" /> : <ListVideo className="m-auto mt-8 h-6 w-6 text-zinc-600" />}
                  </div>
                  <div className="min-w-0"><p className="truncate font-medium text-white group-hover:text-brand-soft">{p.name}</p><p className="text-xs text-zinc-500">{p.itemCount} titles</p>{p.description && <p className="mt-1 line-clamp-2 text-xs text-zinc-400">{p.description}</p>}</div>
                </Link>
              ))}
            </div>
          )}
      </section>
      <section aria-label="Saved titles">
        <h2 className="mb-4 font-display text-xl text-white">Saved titles</h2>
        {favs.isError ? <ErrorState error={favs.error} /> : favs.data?.length === 0 ? <EmptyState icon={<Bookmark className="h-8 w-8" />} title="Your list is empty" message="Tap “My List” on any title to save it here." action={<Link href="/browse" className="btn-outline">Browse titles</Link>} /> : <CatalogGrid items={favs.data} loading={favs.isLoading} />}
      </section>
      <Modal open={open} onClose={() => setOpen(false)} title="New playlist">
        <form onSubmit={form.handleSubmit((v) => create.mutate(v))} className="space-y-4" noValidate>
          <div><label className="label" htmlFor="name">Name</label><input id="name" className="input" {...form.register('name')} /><FieldError message={form.formState.errors.name?.message} /></div>
          <div><label className="label" htmlFor="desc">Description</label><textarea id="desc" rows={3} className="input" {...form.register('description')} /></div>
          <div className="flex justify-end gap-2"><button type="button" className="btn-outline" onClick={() => setOpen(false)}>Cancel</button><button className="btn-primary" disabled={create.isPending}>Create</button></div>
        </form>
      </Modal>
    </div>
  );
}
export default function Page() { return <RequireAuth><MyList /></RequireAuth>; }
