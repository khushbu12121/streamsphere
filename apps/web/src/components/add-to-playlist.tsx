'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ListPlus, Plus } from 'lucide-react';
import { api, errorMessage } from '@/lib/api';
import { Modal, Spinner, FieldError } from './ui';
import { useToast } from './toast';

const schema = z.object({ name: z.string().trim().min(1, 'Name is required').max(80, 'Max 80 characters') });

export function AddToPlaylist({ contentId, title }: { contentId: string; title: string }) {
  const [open, setOpen] = useState(false);
  const toast = useToast();
  const qc = useQueryClient();
  const lists = useQuery({ queryKey: ['playlists'], enabled: open, queryFn: () => api<{ id: string; name: string; itemCount: number }[]>('/library/playlists').then((r) => r.data) });
  const add = useMutation({
    mutationFn: (playlistId: string) => api(`/library/playlists/${playlistId}/items`, { method: 'POST', body: { contentId } }),
    onSuccess: () => { toast('success', `Added “${title}” to playlist`); qc.invalidateQueries({ queryKey: ['playlists'] }); setOpen(false); },
    onError: (e) => toast('error', errorMessage(e)),
  });
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });
  const create = useMutation({
    mutationFn: async (v: z.infer<typeof schema>) => { const p = await api<{ id: string }>('/library/playlists', { method: 'POST', body: v }); await add.mutateAsync(p.data.id); },
    onSuccess: () => form.reset(),
    onError: (e) => toast('error', errorMessage(e)),
  });
  return (
    <>
      <button className="btn-ghost" onClick={() => setOpen(true)}><ListPlus className="h-5 w-5" />Playlist</button>
      <Modal open={open} onClose={() => setOpen(false)} title="Add to playlist">
        {lists.isLoading ? <Spinner /> : (
          <ul className="mb-4 space-y-1">
            {lists.data?.length === 0 && <li className="text-sm text-zinc-400">You have no playlists yet — create one below.</li>}
            {lists.data?.map((p) => (
              <li key={p.id}><button disabled={add.isPending} onClick={() => add.mutate(p.id)} className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm hover:bg-white/5"><span className="text-zinc-100">{p.name}</span><span className="text-xs text-zinc-500">{p.itemCount} titles</span></button></li>
            ))}
          </ul>
        )}
        <form onSubmit={form.handleSubmit((v) => create.mutate(v))} className="border-t border-white/5 pt-4">
          <label className="label" htmlFor="pl-name">New playlist</label>
          <div className="flex gap-2">
            <input id="pl-name" className="input" placeholder="e.g. Weekend watchlist" {...form.register('name')} />
            <button className="btn-primary" disabled={create.isPending}><Plus className="h-4 w-4" />Create</button>
          </div>
          <FieldError message={form.formState.errors.name?.message} />
        </form>
      </Modal>
    </>
  );
}
