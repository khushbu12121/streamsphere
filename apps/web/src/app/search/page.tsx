'use client';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { Search as SearchIcon, X } from 'lucide-react';
import { api } from '@/lib/api';
import type { Content, Genre } from '@/lib/types';
import { CatalogGrid } from '@/components/catalog-grid';
import { EmptyState, ErrorState, PageLoader } from '@/components/ui';

function SearchView() {
  const sp = useSearchParams();
  const router = useRouter();
  const [q, setQ] = useState(sp.get('q') ?? '');
  const [debounced, setDebounced] = useState(q);
  useEffect(() => {
    const t = setTimeout(() => { setDebounced(q.trim()); router.replace(q.trim() ? `/search?q=${encodeURIComponent(q.trim())}` : '/search', { scroll: false }); }, 300);
    return () => clearTimeout(t);
  }, [q, router]);
  const res = useQuery({ queryKey: ['search', debounced], enabled: debounced.length > 0, placeholderData: keepPreviousData, queryFn: () => api<Content[]>(`/catalog/content?q=${encodeURIComponent(debounced)}&pageSize=40&sort=popular`) });
  const genres = useQuery({ queryKey: ['genres'], queryFn: () => api<Genre[]>('/catalog/genres').then((r) => r.data) });

  return (
    <div className="mx-auto max-w-[1600px] px-4 pt-24 sm:px-8">
      <div className="relative mx-auto mb-10 max-w-2xl">
        <SearchIcon className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-zinc-500" />
        <label htmlFor="search" className="sr-only">Search titles, people and genres</label>
        <input id="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} placeholder="Search titles, cast, directors…" className="input rounded-full py-3.5 pl-12 pr-12 text-base" />
        {q && <button aria-label="Clear search" onClick={() => setQ('')} className="absolute right-4 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"><X className="h-5 w-5" /></button>}
      </div>
      {!debounced ? (
        <div>
          <h2 className="mb-4 text-sm font-semibold uppercase tracking-wider text-zinc-500">Explore by genre</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {genres.data?.filter((g) => (g.titleCount ?? 0) > 0).map((g, i) => (
              <button key={g.id} onClick={() => router.push(`/browse?genre=${g.slug}`)} className="card group relative h-24 overflow-hidden p-4 text-left transition hover:border-white/20">
                <span className="absolute -right-4 -top-4 h-20 w-20 rounded-full opacity-30 blur-xl transition group-hover:opacity-60" style={{ background: ['#e5484d', '#f5c26b', '#38bdf8', '#a78bfa', '#34d399'][i % 5] }} />
                <span className="relative font-display text-lg text-white">{g.name}</span>
                <span className="relative block text-xs text-zinc-500">{g.titleCount} titles</span>
              </button>
            ))}
          </div>
        </div>
      ) : res.isError ? <ErrorState error={res.error} />
        : res.data && res.data.data.length === 0 ? <EmptyState title={`No results for “${debounced}”`} message="Check the spelling or try a cast member, director or genre." />
        : (<><p className="mb-4 text-sm text-zinc-400">{res.data ? `${res.data.meta.total} results for “${debounced}”` : 'Searching…'}</p><CatalogGrid items={res.data?.data} loading={res.isLoading} /></>)}
    </div>
  );
}

export default function SearchPage() {
  return <Suspense fallback={<PageLoader />}><SearchView /></Suspense>;
}
