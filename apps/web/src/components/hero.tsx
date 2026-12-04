'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import clsx from 'clsx';
import { Crown, Info, Play } from 'lucide-react';
import type { Content } from '@/lib/types';
import { fmtDuration } from '@/lib/format';

export function Hero({ items }: { items: Content[] }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (items.length < 2) return;
    const t = setInterval(() => setI((x) => (x + 1) % items.length), 9000);
    return () => clearInterval(t);
  }, [items.length]);
  const c = items[i];
  if (!c) return <div className="h-[70vh] bg-ink-850" />;
  return (
    <section className="relative h-[78vh] min-h-[520px] w-full overflow-hidden" aria-roledescription="carousel" aria-label="Featured titles">
      {items.map((it, idx) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={it.id} src={it.backdropUrl ?? `/api/v1/media/artwork/${it.slug}/backdrop.svg`} alt="" aria-hidden
          className={clsx('absolute inset-0 h-full w-full object-cover transition-opacity duration-1000', idx === i ? 'opacity-100' : 'opacity-0')} />
      ))}
      <div className="absolute inset-0 bg-gradient-to-r from-ink-900 via-ink-900/70 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 h-48 bg-gradient-to-t from-ink-900 to-transparent" />
      <div key={c.id} className="relative mx-auto flex h-full max-w-[1600px] animate-fadein flex-col justify-end px-4 pb-24 sm:px-8">
        <p className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.25em] text-brand">
          {c.category?.name ?? 'Featured'} {c.tier === 'PREMIUM' && <span className="inline-flex items-center gap-1 text-gold"><Crown className="h-3.5 w-3.5" />Premium</span>}
        </p>
        <h1 className="max-w-3xl font-display text-4xl leading-[1.05] text-white sm:text-6xl">{c.title}</h1>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-zinc-300">
          {c.releaseYear && <span>{c.releaseYear}</span>}
          <span className="rounded border border-white/30 px-1.5 text-xs">{c.maturityRating}</span>
          {c.type === 'SERIES' ? <span>{c.episodeCount} episodes</span> : c.durationSec ? <span>{fmtDuration(c.durationSec)}</span> : null}
          <span className="text-zinc-500">·</span>
          <span>{c.genres.map((g) => g.name).join(' · ')}</span>
        </div>
        <p className="mt-4 line-clamp-3 max-w-xl text-base text-zinc-300">{c.synopsis}</p>
        <div className="mt-6 flex gap-3">
          <Link href={c.type === 'SERIES' ? `/title/${c.slug}` : `/watch/${c.id}`} className="btn-light px-6 py-2.5 text-base"><Play className="h-5 w-5 fill-current" />Play</Link>
          <Link href={`/title/${c.slug}`} className="btn-ghost px-6 py-2.5 text-base"><Info className="h-5 w-5" />More info</Link>
        </div>
        {items.length > 1 && (
          <div className="mt-8 flex gap-2" role="tablist" aria-label="Choose featured title">
            {items.map((it, idx) => (
              <button key={it.id} role="tab" aria-selected={idx === i} aria-label={it.title} onClick={() => setI(idx)} className={clsx('h-1 rounded-full transition-all', idx === i ? 'w-8 bg-white' : 'w-4 bg-white/30 hover:bg-white/60')} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
