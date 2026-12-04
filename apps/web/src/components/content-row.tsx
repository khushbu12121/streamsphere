'use client';
import Link from 'next/link';
import { useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Content } from '@/lib/types';
import { ContentCard, ContentCardSkeleton } from './content-card';

export function ContentRow({ title, items, loading, href, subtitle, progressFor }: {
  title: string; items?: Content[]; loading?: boolean; href?: string; subtitle?: string;
  progressFor?: (c: Content) => { positionSec: number; durationSec: number } | undefined;
}) {
  const ref = useRef<HTMLDivElement>(null);
  if (!loading && (!items || items.length === 0)) return null;
  const scroll = (dir: number) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.85, behavior: 'smooth' });
  return (
    <section className="group/row relative" aria-label={title}>
      <div className="mb-3 flex items-end justify-between px-4 sm:px-8">
        <div>
          <h2 className="font-display text-xl text-white sm:text-2xl">{title}</h2>
          {subtitle && <p className="text-xs text-zinc-500">{subtitle}</p>}
        </div>
        {href && <Link href={href} className="text-xs font-semibold uppercase tracking-wider text-zinc-400 hover:text-white">See all</Link>}
      </div>
      <div className="relative">
        <button aria-label={`Scroll ${title} left`} onClick={() => scroll(-1)} className="absolute left-0 top-0 z-10 hidden h-[calc(100%-2.5rem)] w-10 items-center justify-center bg-gradient-to-r from-ink-900 to-transparent opacity-0 transition group-hover/row:opacity-100 sm:flex"><ChevronLeft className="h-7 w-7" /></button>
        <div ref={ref} className="scrollbar-none flex snap-x gap-3 overflow-x-auto scroll-smooth px-4 pb-2 sm:gap-4 sm:px-8">
          {loading ? Array.from({ length: 8 }, (_, i) => <ContentCardSkeleton key={i} />) : items!.map((c) => <ContentCard key={c.id} item={c} progress={progressFor?.(c)} />)}
        </div>
        <button aria-label={`Scroll ${title} right`} onClick={() => scroll(1)} className="absolute right-0 top-0 z-10 hidden h-[calc(100%-2.5rem)] w-10 items-center justify-center bg-gradient-to-l from-ink-900 to-transparent opacity-0 transition group-hover/row:opacity-100 sm:flex"><ChevronRight className="h-7 w-7" /></button>
      </div>
    </section>
  );
}
