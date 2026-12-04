'use client';
import { Suspense } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import clsx from 'clsx';
import { SlidersHorizontal } from 'lucide-react';
import { api } from '@/lib/api';
import type { Category, Content, Genre, PageMeta } from '@/lib/types';
import { CatalogGrid } from '@/components/catalog-grid';
import { EmptyState, ErrorState, PageLoader, Pagination } from '@/components/ui';

function Browse() {
  const sp = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const params = Object.fromEntries(sp.entries());
  const set = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
    if (!('page' in patch)) next.delete('page');
    router.replace(`${path}?${next.toString()}`, { scroll: false });
  };
  const genres = useQuery({ queryKey: ['genres'], queryFn: () => api<Genre[]>('/catalog/genres').then((r) => r.data) });
  const cats = useQuery({ queryKey: ['categories'], queryFn: () => api<Category[]>('/catalog/categories').then((r) => r.data) });
  const qs = new URLSearchParams({ pageSize: '28', ...params }).toString();
  const list = useQuery({ queryKey: ['browse', qs], placeholderData: keepPreviousData, queryFn: () => api<Content[]>(`/catalog/content?${qs}`) });
  const title = params.type === 'MOVIE' ? 'Movies' : params.type === 'SERIES' ? 'Series' : 'Browse the catalog';

  return (
    <div className="mx-auto max-w-[1600px] px-4 pt-24 sm:px-8">
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="font-display text-3xl text-white sm:text-4xl">{title}</h1>
          <p className="mt-1 text-sm text-zinc-400">{list.data?.meta ? `${list.data.meta.total} titles` : ' '}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 text-zinc-500" aria-hidden />
          <label className="sr-only" htmlFor="f-type">Type</label>
          <select id="f-type" className="input w-auto py-1.5" value={params.type ?? ''} onChange={(e) => set({ type: e.target.value || undefined })}>
            <option value="">Movies & series</option><option value="MOVIE">Movies</option><option value="SERIES">Series</option>
          </select>
          <label className="sr-only" htmlFor="f-cat">Category</label>
          <select id="f-cat" className="input w-auto py-1.5" value={params.category ?? ''} onChange={(e) => set({ category: e.target.value || undefined })}>
            <option value="">All categories</option>
            {cats.data?.map((c) => <option key={c.id} value={c.slug}>{c.name}</option>)}
          </select>
          <label className="sr-only" htmlFor="f-tier">Access</label>
          <select id="f-tier" className="input w-auto py-1.5" value={params.tier ?? ''} onChange={(e) => set({ tier: e.target.value || undefined })}>
            <option value="">Free & Premium</option><option value="FREE">Free to watch</option><option value="PREMIUM">Premium</option>
          </select>
          <label className="sr-only" htmlFor="f-sort">Sort</label>
          <select id="f-sort" className="input w-auto py-1.5" value={params.sort ?? 'recent'} onChange={(e) => set({ sort: e.target.value })}>
            <option value="recent">Recently added</option><option value="popular">Most popular</option><option value="trending">Trending</option><option value="year">Release year</option><option value="title">A–Z</option>
          </select>
        </div>
      </div>
      <div className="scrollbar-none mb-8 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Genres">
        <button className={clsx('chip shrink-0', !params.genre && 'chip-active')} onClick={() => set({ genre: undefined })} aria-pressed={!params.genre}>All genres</button>
        {genres.data?.map((g) => (
          <button key={g.id} className={clsx('chip shrink-0', params.genre === g.slug && 'chip-active')} aria-pressed={params.genre === g.slug} onClick={() => set({ genre: params.genre === g.slug ? undefined : g.slug })}>{g.name}</button>
        ))}
      </div>
      {list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} />
        : list.data && list.data.data.length === 0 ? <EmptyState title="No titles match these filters" message="Try a different genre or clear the filters." action={<button className="btn-outline" onClick={() => router.replace(path!)}>Clear filters</button>} />
        : <CatalogGrid items={list.data?.data} loading={list.isLoading} />}
      <Pagination meta={list.data?.meta as PageMeta} onPage={(p) => set({ page: String(p) })} />
    </div>
  );
}

export default function BrowsePage() {
  return <Suspense fallback={<PageLoader />}><Browse /></Suspense>;
}
