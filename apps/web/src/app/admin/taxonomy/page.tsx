'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { api, errorMessage } from '@/lib/api';
import type { Category, Genre } from '@/lib/types';
import { PageHeader, Spinner } from '@/components/ui';
import { useToast } from '@/components/toast';

function TaxonomyPanel({ kind }: { kind: 'genres' | 'categories' }) {
  const toast = useToast(); const qc = useQueryClient();
  const [name, setName] = useState(''); const [edit, setEdit] = useState<{ id: string; name: string } | null>(null);
  const list = useQuery({ queryKey: [kind], queryFn: () => api<(Genre & Category)[]>(`/catalog/${kind}`).then((r) => r.data) });
  const done = (msg: string) => { toast('success', msg); qc.invalidateQueries({ queryKey: [kind] }); };
  const create = useMutation({ mutationFn: () => api(`/admin/catalog/${kind}`, { method: 'POST', body: { name } }), onSuccess: () => { setName(''); done('Created'); }, onError: (e) => toast('error', errorMessage(e)) });
  const update = useMutation({ mutationFn: () => api(`/admin/catalog/${kind}/${edit!.id}`, { method: 'PATCH', body: { name: edit!.name } }), onSuccess: () => { setEdit(null); done('Renamed'); }, onError: (e) => toast('error', errorMessage(e)) });
  const remove = useMutation({ mutationFn: (id: string) => api(`/admin/catalog/${kind}/${id}`, { method: 'DELETE' }), onSuccess: () => done('Deleted'), onError: (e) => toast('error', errorMessage(e)) });
  return (
    <section className="card p-6" aria-label={kind}>
      <h2 className="mb-4 font-display text-xl capitalize text-white">{kind}</h2>
      <form className="mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim().length >= 2) create.mutate(); else toast('error', 'Name must be at least 2 characters'); }}>
        <label className="sr-only" htmlFor={`new-${kind}`}>New {kind}</label>
        <input id={`new-${kind}`} className="input" placeholder={`New ${kind === 'genres' ? 'genre' : 'category'}`} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        <button className="btn-primary" disabled={create.isPending}><Plus className="h-4 w-4" />Add</button>
      </form>
      {list.isLoading ? <Spinner /> : (
        <ul className="divide-y divide-white/5">
          {list.data?.map((g) => (
            <li key={g.id} className="flex items-center gap-3 py-2.5">
              {edit?.id === g.id ? (
                <form className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); update.mutate(); }}>
                  <input aria-label="Name" className="input py-1" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} autoFocus />
                  <button className="btn-primary btn-sm">Save</button><button type="button" className="btn-outline btn-sm" onClick={() => setEdit(null)}>Cancel</button>
                </form>
              ) : (<>
                <span className="flex-1 text-sm text-white">{g.name} <span className="text-xs text-zinc-500">/{g.slug}{g.titleCount !== undefined ? ` · ${g.titleCount} titles` : ''}</span></span>
                <button aria-label={`Rename ${g.name}`} className="rounded p-1.5 text-zinc-400 hover:bg-white/10" onClick={() => setEdit({ id: g.id, name: g.name })}><Pencil className="h-4 w-4" /></button>
                <button aria-label={`Delete ${g.name}`} className="rounded p-1.5 text-zinc-400 hover:bg-white/10 hover:text-red-300" onClick={() => confirm(`Delete “${g.name}”? Titles keep their other genres.`) && remove.mutate(g.id)}><Trash2 className="h-4 w-4" /></button>
              </>)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function Taxonomy() {
  return (
    <div>
      <PageHeader title="Genres & categories" subtitle="Metadata used for browsing, filters and recommendations" />
      <div className="grid gap-6 lg:grid-cols-2"><TaxonomyPanel kind="genres" /><TaxonomyPanel kind="categories" /></div>
    </div>
  );
}
