'use client';
import Link from 'next/link';
import clsx from 'clsx';
import { Crown, Play } from 'lucide-react';
import type { Content } from '@/lib/types';

export function ContentCard({ item, progress, size = 'md', priority }: { item: Content; progress?: { positionSec: number; durationSec: number }; size?: 'sm' | 'md' | 'lg'; priority?: boolean }) {
  const href = item.type === 'EPISODE' ? `/watch/${item.id}` : `/title/${item.slug}`;
  const pct = progress && progress.durationSec ? Math.min(100, (progress.positionSec / progress.durationSec) * 100) : 0;
  return (
    <Link href={href} className={clsx('group relative block shrink-0 snap-start', size === 'sm' && 'w-32 sm:w-36', size === 'md' && 'w-36 sm:w-44', size === 'lg' && 'w-full')} aria-label={`${item.seriesTitle ? `${item.seriesTitle}: ` : ''}${item.title}`}>
      <div className="relative aspect-[2/3] overflow-hidden rounded-lg bg-ink-800 shadow-card ring-1 ring-white/5 transition duration-300 group-hover:-translate-y-1 group-hover:ring-white/25">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={item.posterUrl ?? `/api/v1/media/artwork/${item.slug}/poster.svg`} alt="" loading={priority ? 'eager' : 'lazy'} className="h-full w-full object-cover transition duration-500 group-hover:scale-105" />
        {item.tier === 'PREMIUM' && <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-gold backdrop-blur"><Crown className="h-3 w-3" />Premium</span>}
        {item.type === 'SERIES' && <span className="absolute right-2 top-2 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-zinc-200">Series</span>}
        <div className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition group-hover:opacity-100">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/90 text-ink-950"><Play className="ml-0.5 h-5 w-5 fill-current" /></span>
        </div>
        {pct > 0 && <div className="absolute inset-x-0 bottom-0 h-1 bg-white/20"><div className="h-full bg-brand" style={{ width: `${pct}%` }} /></div>}
      </div>
      <div className="mt-2 px-0.5">
        <p className="truncate text-sm font-medium text-zinc-100">{item.seriesTitle ?? item.title}</p>
        <p className="truncate text-xs text-zinc-500">
          {item.seriesTitle ? `S${item.seasonNumber} · E${item.episodeNumber} ${item.title}` : [item.releaseYear, item.genres?.[0]?.name].filter(Boolean).join(' · ')}
        </p>
      </div>
    </Link>
  );
}

export function ContentCardSkeleton() {
  return <div className="w-36 shrink-0 sm:w-44"><div className="aspect-[2/3] animate-pulse rounded-lg bg-white/[0.05]" /><div className="mt-2 h-3 w-3/4 animate-pulse rounded bg-white/[0.05]" /></div>;
}
