'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { Content } from '@/lib/types';
import { Hero } from '@/components/hero';
import { ContentRow } from '@/components/content-row';
import { ErrorState, Skeleton } from '@/components/ui';

interface Home { featured: Content[]; trending: Content[]; popular: Content[]; recentlyAdded: Content[]; genreRows: { slug: string; name: string; items: Content[] }[] }

export default function HomePage() {
  const { user, ready } = useAuth();
  const home = useQuery({ queryKey: ['home'], queryFn: () => api<Home>('/catalog/home').then((r) => r.data) });
  const reco = useQuery({ queryKey: ['reco', user?.id ?? 'anon'], enabled: ready, queryFn: () => api<{ strategy: string; items: Content[] }>('/recommendations?limit=14').then((r) => r.data) });
  const cw = useQuery({ queryKey: ['continue'], enabled: Boolean(user), queryFn: () => api<(Content & { progress: { positionSec: number; durationSec: number } })[]>('/playback/continue-watching').then((r) => r.data) });

  if (home.isError) return <div className="px-8 pt-28"><ErrorState error={home.error} onRetry={() => home.refetch()} /></div>;
  return (
    <div className="pb-10">
      {home.isLoading ? <Skeleton className="h-[78vh] w-full rounded-none" /> : <Hero items={home.data!.featured} />}
      <div className="relative z-10 -mt-16 space-y-10">
        {user && <ContentRow title="Continue watching" subtitle={`Pick up where you left off, ${user.displayName.split(' ')[0]}`} items={cw.data} loading={cw.isLoading} progressFor={(c: any) => c.progress} />}
        <ContentRow title={reco.data?.strategy === 'personalized' ? 'Recommended for you' : 'Top picks to start with'} subtitle={reco.data?.strategy === 'personalized' ? 'Based on what you watch' : undefined} items={reco.data?.items} loading={reco.isLoading} />
        <ContentRow title="Trending this week" items={home.data?.trending} loading={home.isLoading} href="/browse?sort=trending" />
        <ContentRow title="Popular on StreamSphere" items={home.data?.popular} loading={home.isLoading} href="/browse?sort=popular" />
        <ContentRow title="Recently added" items={home.data?.recentlyAdded} loading={home.isLoading} href="/browse?sort=recent" />
        {home.data?.genreRows.map((g) => <ContentRow key={g.slug} title={g.name} items={g.items} href={`/browse?genre=${g.slug}`} />)}
      </div>
    </div>
  );
}
