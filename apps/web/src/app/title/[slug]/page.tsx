'use client';
import Link from 'next/link';
import { use, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Check, Crown, Lock, Play, Plus, RotateCcw } from 'lucide-react';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { Content, Entitlement } from '@/lib/types';
import { fmtDuration } from '@/lib/format';
import { ContentRow } from '@/components/content-row';
import { AddToPlaylist } from '@/components/add-to-playlist';
import { ErrorState, PageLoader } from '@/components/ui';
import { useToast } from '@/components/toast';

export default function TitlePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const { user } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['title', slug, user?.id], queryFn: () => api<Content>(`/catalog/content/${slug}`).then((r) => r.data) });
  const ent = useQuery({ queryKey: ['entitlement', user?.id], enabled: Boolean(user), queryFn: () => api<{ entitlement: Entitlement }>('/subscriptions/me').then((r) => r.data.entitlement) });
  const c = q.data;
  const similar = useQuery({ queryKey: ['similar', c?.genres[0]?.slug], enabled: Boolean(c?.genres[0]), queryFn: () => api<Content[]>(`/catalog/content?genre=${c!.genres[0].slug}&sort=popular&pageSize=14`).then((r) => r.data.filter((x) => x.id !== c!.id)) });
  const seasons = useMemo(() => [...new Set((c?.episodes ?? []).map((e) => e.seasonNumber!))], [c]);
  const [season, setSeason] = useState<number | null>(null);
  const fav = useMutation({
    mutationFn: () => api(`/library/favorites/${c!.id}`, { method: c!.isFavorite ? 'DELETE' : 'PUT' }),
    onSuccess: () => { toast('success', c!.isFavorite ? 'Removed from My List' : 'Added to My List'); qc.invalidateQueries({ queryKey: ['title', slug] }); qc.invalidateQueries({ queryKey: ['favorites'] }); },
    onError: (e) => toast('error', errorMessage(e)),
  });

  if (q.isLoading) return <PageLoader />;
  if (q.isError || !c) return <div className="px-8 pt-28"><ErrorState error={q.error} /></div>;

  const progressOf = (id: string) => c.progress?.find((p) => p.contentId === id);
  const locked = (tier: string) => tier === 'PREMIUM' && !(ent.data?.includesPremium);
  const activeSeason = season ?? seasons[0];
  const nextEpisode = c.episodes?.find((e) => { const p = progressOf(e.id); return p && !p.completed; }) ?? c.episodes?.[0];
  const playTarget = c.type === 'SERIES' ? nextEpisode : c;
  const resume = playTarget && progressOf(playTarget.id);
  const playLocked = playTarget ? locked(playTarget.tier) : true;

  return (
    <div>
      <section className="relative min-h-[72vh] w-full overflow-hidden">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={c.backdropUrl ?? `/api/v1/media/artwork/${c.slug}/backdrop.svg`} alt="" className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-r from-ink-900 via-ink-900/80 to-ink-900/10" />
        <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-ink-900 to-transparent" />
        <div className="relative mx-auto flex min-h-[72vh] max-w-[1600px] items-end gap-10 px-4 pb-14 pt-28 sm:px-8">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={c.posterUrl ?? `/api/v1/media/artwork/${c.slug}/poster.svg`} alt={`${c.title} poster`} className="hidden w-56 rounded-xl shadow-card ring-1 ring-white/10 lg:block" />
          <div className="max-w-2xl">
            {c.series && <Link href={`/title/${c.series.slug}`} className="text-sm text-zinc-400 hover:text-white">{c.series.title}</Link>}
            <h1 className="font-display text-4xl leading-tight text-white sm:text-5xl">{c.title}</h1>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-zinc-300">
              {c.tier === 'PREMIUM' ? <span className="inline-flex items-center gap-1 font-semibold text-gold"><Crown className="h-4 w-4" />Premium</span> : <span className="font-semibold text-sky-300">Free to watch</span>}
              {c.releaseYear && <span>· {c.releaseYear}</span>}
              <span className="rounded border border-white/30 px-1.5 text-xs">{c.maturityRating}</span>
              {c.type === 'SERIES' ? <span>{seasons.length} season{seasons.length > 1 ? 's' : ''} · {c.episodeCount} episodes</span> : c.durationSec ? <span>{fmtDuration(c.durationSec)}</span> : null}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">{c.genres.map((g) => <Link key={g.id} href={`/browse?genre=${g.slug}`} className="chip">{g.name}</Link>)}</div>
            <p className="mt-5 text-base leading-relaxed text-zinc-300">{c.synopsis}</p>
            <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              {c.cast.length > 0 && <><dt className="text-zinc-500">Starring</dt><dd className="text-zinc-300">{c.cast.join(', ')}</dd></>}
              {c.director && <><dt className="text-zinc-500">Director</dt><dd className="text-zinc-300">{c.director}</dd></>}
              {c.category && <><dt className="text-zinc-500">Collection</dt><dd><Link className="text-zinc-300 hover:text-white" href={`/browse?category=${c.category.slug}`}>{c.category.name}</Link></dd></>}
            </dl>
            <div className="mt-7 flex flex-wrap gap-3">
              {!user ? (
                <Link href={`/login?next=/title/${c.slug}`} className="btn-light px-6 py-2.5 text-base"><Play className="h-5 w-5 fill-current" />Sign in to watch</Link>
              ) : playLocked ? (
                <Link href="/subscription" className="btn-primary px-6 py-2.5 text-base"><Lock className="h-5 w-5" />Upgrade to Premium to watch</Link>
              ) : playTarget ? (
                <Link href={`/watch/${playTarget.id}`} className="btn-light px-6 py-2.5 text-base">
                  {resume && !resume.completed ? <><RotateCcw className="h-5 w-5" />Resume{c.type === 'SERIES' ? ` S${playTarget.seasonNumber}:E${playTarget.episodeNumber}` : ''}</> : <><Play className="h-5 w-5 fill-current" />Play{c.type === 'SERIES' ? ` S${playTarget.seasonNumber}:E${playTarget.episodeNumber}` : ''}</>}
                </Link>
              ) : null}
              {user && c.type !== 'EPISODE' && (
                <button className="btn-ghost" onClick={() => fav.mutate()} disabled={fav.isPending} aria-pressed={c.isFavorite}>
                  {c.isFavorite ? <Check className="h-5 w-5" /> : <Plus className="h-5 w-5" />}My List
                </button>
              )}
              {user && <AddToPlaylist contentId={c.id} title={c.title} />}
            </div>
          </div>
        </div>
      </section>

      {c.type === 'SERIES' && (
        <section className="mx-auto max-w-[1600px] px-4 sm:px-8" aria-label="Episodes">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-2xl text-white">Episodes</h2>
            {seasons.length > 1 && (
              <select aria-label="Season" className="input w-auto" value={activeSeason} onChange={(e) => setSeason(Number(e.target.value))}>
                {seasons.map((s) => <option key={s} value={s}>Season {s}</option>)}
              </select>
            )}
          </div>
          <ol className="divide-y divide-white/5 overflow-hidden rounded-xl border border-white/5">
            {c.episodes?.filter((e) => e.seasonNumber === activeSeason).map((e) => {
              const p = progressOf(e.id); const isLocked = !user || locked(e.tier);
              return (
                <li key={e.id}>
                  <Link href={!user ? `/login?next=/title/${c.slug}` : isLocked ? '/subscription' : `/watch/${e.id}`} className="group flex items-center gap-4 bg-ink-850 px-4 py-4 transition hover:bg-ink-800 sm:px-6">
                    <span className="w-8 text-center font-display text-2xl text-zinc-500">{e.episodeNumber}</span>
                    <div className="relative hidden h-20 w-36 shrink-0 overflow-hidden rounded-md bg-ink-700 sm:block">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={e.backdropUrl ?? `/api/v1/media/artwork/${c.slug}/backdrop.svg`} alt="" className="h-full w-full object-cover opacity-80" />
                      <span className="absolute inset-0 flex items-center justify-center opacity-0 transition group-hover:opacity-100">{isLocked ? <Lock className="h-6 w-6" /> : <Play className="h-6 w-6 fill-current" />}</span>
                      {p && <span className="absolute inset-x-0 bottom-0 h-1 bg-white/20"><span className="block h-full bg-brand" style={{ width: `${Math.min(100, (p.positionSec / (p.durationSec || 1)) * 100)}%` }} /></span>}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className="truncate font-medium text-white">{e.title}</h3>
                        <span className={clsx('rounded px-1.5 py-0.5 text-[10px] font-bold uppercase', e.tier === 'FREE' ? 'bg-sky-500/15 text-sky-300' : 'bg-gold/15 text-gold')}>{e.tier === 'FREE' ? 'Free' : 'Premium'}</span>
                      </div>
                      <p className="line-clamp-2 text-sm text-zinc-400">{e.synopsis}</p>
                    </div>
                    <span className="hidden text-sm text-zinc-500 sm:block">{fmtDuration(e.durationSec)}</span>
                  </Link>
                </li>
              );
            })}
          </ol>
        </section>
      )}
      <div className="mt-12"><ContentRow title="More like this" items={similar.data} loading={similar.isLoading} /></div>
    </div>
  );
}
