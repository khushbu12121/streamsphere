'use client';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQuery } from '@tanstack/react-query';
import { ImagePlus } from 'lucide-react';
import { api, errorMessage } from '@/lib/api';
import type { Category, Content, Genre } from '@/lib/types';
import { FieldError } from './ui';
import { useToast } from './toast';

export const contentFormSchema = z.object({
  type: z.enum(['MOVIE', 'SERIES', 'EPISODE']),
  title: z.string().trim().min(1, 'Title is required').max(200),
  synopsis: z.string().max(4000, 'Max 4000 characters'),
  releaseYear: z.union([z.coerce.number().int().min(1888, 'Too early').max(2100, 'Too late'), z.literal('')]).optional(),
  maturityRating: z.string().min(1).max(20),
  tier: z.enum(['FREE', 'PREMIUM']),
  director: z.string().max(120).optional(),
  cast: z.string().max(1000).optional(),
  categoryId: z.string().optional(),
  genreIds: z.array(z.string()).max(10, 'Pick at most 10 genres'),
  featured: z.boolean(),
  posterUrl: z.string().optional(),
  backdropUrl: z.string().optional(),
  seasonNumber: z.union([z.coerce.number().int().min(1), z.literal('')]).optional(),
  episodeNumber: z.union([z.coerce.number().int().min(1), z.literal('')]).optional(),
}).superRefine((v, ctx) => {
  if (v.type === 'EPISODE' && !v.seasonNumber) ctx.addIssue({ code: 'custom', path: ['seasonNumber'], message: 'Season is required' });
  if (v.type === 'EPISODE' && !v.episodeNumber) ctx.addIssue({ code: 'custom', path: ['episodeNumber'], message: 'Episode is required' });
});
export type ContentFormInput = z.input<typeof contentFormSchema>;
export type ContentFormValues = z.output<typeof contentFormSchema>;

export function toPayload(v: ContentFormValues) {
  return {
    title: v.title, synopsis: v.synopsis, releaseYear: v.releaseYear === '' || v.releaseYear === undefined ? null : v.releaseYear,
    maturityRating: v.maturityRating, tier: v.tier, director: v.director || null,
    cast: (v.cast ?? '').split(',').map((s) => s.trim()).filter(Boolean), categoryId: v.categoryId || null, genreIds: v.genreIds, featured: v.featured,
    posterUrl: v.posterUrl || null, backdropUrl: v.backdropUrl || null,
    ...(v.type === 'EPISODE' ? { seasonNumber: Number(v.seasonNumber), episodeNumber: Number(v.episodeNumber) } : {}),
  };
}

export function ContentForm({ initial, fixedType, onSubmit, submitLabel, disabled }: {
  initial?: Partial<Content>; fixedType?: 'EPISODE'; onSubmit: (v: ContentFormValues) => Promise<void>; submitLabel: string; disabled?: boolean;
}) {
  const toast = useToast();
  const genres = useQuery({ queryKey: ['genres'], queryFn: () => api<Genre[]>('/catalog/genres').then((r) => r.data) });
  const cats = useQuery({ queryKey: ['categories'], queryFn: () => api<Category[]>('/catalog/categories').then((r) => r.data) });
  const form = useForm<ContentFormInput, unknown, ContentFormValues>({
    resolver: zodResolver(contentFormSchema),
    defaultValues: {
      type: fixedType ?? initial?.type ?? 'MOVIE', title: initial?.title ?? '', synopsis: initial?.synopsis ?? '', releaseYear: initial?.releaseYear ?? '',
      maturityRating: initial?.maturityRating ?? 'U/A 13+', tier: initial?.tier ?? 'PREMIUM', director: initial?.director ?? '', cast: initial?.cast?.join(', ') ?? '',
      categoryId: initial?.category?.id ?? '', genreIds: initial?.genres?.map((g) => g.id) ?? [], featured: initial?.featured ?? false,
      posterUrl: initial?.posterUrl ?? '', backdropUrl: initial?.backdropUrl ?? '', seasonNumber: initial?.seasonNumber ?? '', episodeNumber: initial?.episodeNumber ?? '',
    },
  });
  const [uploading, setUploading] = useState<string | null>(null);
  const e = form.formState.errors;
  const type = form.watch('type');
  const poster = form.watch('posterUrl');

  const uploadImage = async (field: 'posterUrl' | 'backdropUrl', file?: File) => {
    if (!file) return;
    setUploading(field);
    try {
      const fd = new FormData(); fd.append('file', file);
      const r = await api<{ url: string }>('/media/images', { method: 'POST', body: fd });
      form.setValue(field, r.data.url, { shouldDirty: true });
      toast('success', 'Image uploaded');
    } catch (err) { toast('error', errorMessage(err)); } finally { setUploading(null); }
  };

  return (
    <form onSubmit={form.handleSubmit(async (v) => { try { await onSubmit(v); } catch (err) { toast('error', errorMessage(err)); } })} noValidate className="grid gap-6 lg:grid-cols-[1fr_260px]" aria-label="Content details">
      <fieldset disabled={disabled} className="card grid gap-4 p-6 sm:grid-cols-2">
        {!fixedType && !initial?.id && (
          <div className="sm:col-span-2"><span className="label">Type</span>
            <div className="flex gap-2">{(['MOVIE', 'SERIES'] as const).map((t) => (
              <label key={t} className={`chip cursor-pointer ${type === t ? 'chip-active' : ''}`}><input type="radio" value={t} className="sr-only" {...form.register('type')} />{t === 'MOVIE' ? 'Movie' : 'Series'}</label>
            ))}</div>
          </div>
        )}
        <div className="sm:col-span-2"><label className="label" htmlFor="title">Title</label><input id="title" className="input" {...form.register('title')} /><FieldError message={e.title?.message} /></div>
        {type === 'EPISODE' && <>
          <div><label className="label" htmlFor="season">Season</label><input id="season" type="number" min={1} className="input" {...form.register('seasonNumber')} /><FieldError message={e.seasonNumber?.message} /></div>
          <div><label className="label" htmlFor="episode">Episode</label><input id="episode" type="number" min={1} className="input" {...form.register('episodeNumber')} /><FieldError message={e.episodeNumber?.message} /></div>
        </>}
        <div className="sm:col-span-2"><label className="label" htmlFor="synopsis">Synopsis</label><textarea id="synopsis" rows={4} className="input" {...form.register('synopsis')} /><FieldError message={e.synopsis?.message} /></div>
        <div><label className="label" htmlFor="year">Release year</label><input id="year" type="number" className="input" {...form.register('releaseYear')} /><FieldError message={e.releaseYear?.message as string} /></div>
        <div><label className="label" htmlFor="rating">Maturity rating</label>
          <select id="rating" className="input" {...form.register('maturityRating')}>{['U', 'U/A 7+', 'U/A 13+', 'U/A 16+', 'A'].map((r) => <option key={r}>{r}</option>)}</select></div>
        <div><label className="label" htmlFor="tier">Access tier</label>
          <select id="tier" className="input" {...form.register('tier')}><option value="PREMIUM">Premium (subscribers)</option><option value="FREE">Free</option></select></div>
        {type !== 'EPISODE' && <div><label className="label" htmlFor="category">Category</label>
          <select id="category" className="input" {...form.register('categoryId')}><option value="">None</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>}
        {type !== 'EPISODE' && <>
          <div><label className="label" htmlFor="director">Director</label><input id="director" className="input" {...form.register('director')} /></div>
          <div><label className="label" htmlFor="cast">Cast (comma separated)</label><input id="cast" className="input" {...form.register('cast')} /></div>
          <fieldset className="sm:col-span-2"><legend className="label">Genres</legend>
            <div className="flex flex-wrap gap-2">{genres.data?.map((g) => (
              <label key={g.id} className="chip cursor-pointer has-[:checked]:border-brand has-[:checked]:bg-brand/15 has-[:checked]:text-white"><input type="checkbox" value={g.id} className="sr-only" {...form.register('genreIds')} />{g.name}</label>
            ))}</div><FieldError message={e.genreIds?.message} />
          </fieldset>
          <label className="flex items-center gap-2 text-sm text-zinc-300 sm:col-span-2"><input type="checkbox" className="h-4 w-4 accent-[#e5484d]" {...form.register('featured')} />Feature on the home page hero</label>
        </>}
        <div className="flex justify-end sm:col-span-2"><button type="submit" className="btn-primary" disabled={form.formState.isSubmitting || disabled}>{form.formState.isSubmitting ? 'Saving…' : submitLabel}</button></div>
      </fieldset>
      {type !== 'EPISODE' && (
        <div className="card space-y-4 p-4">
          <p className="label">Artwork</p>
          <div className="aspect-[2/3] overflow-hidden rounded-lg bg-ink-700">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {poster ? <img src={poster} alt="Poster preview" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center text-xs text-zinc-500">Generated automatically if empty</div>}
          </div>
          {(['posterUrl', 'backdropUrl'] as const).map((f) => (
            <label key={f} className="btn-outline btn-sm w-full cursor-pointer"><ImagePlus className="h-4 w-4" />{uploading === f ? 'Uploading…' : `Upload ${f === 'posterUrl' ? 'poster' : 'backdrop'}`}<input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(ev) => uploadImage(f, ev.target.files?.[0])} /></label>
          ))}
        </div>
      )}
    </form>
  );
}
