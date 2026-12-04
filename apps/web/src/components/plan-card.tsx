'use client';
import clsx from 'clsx';
import { Check, Crown, Monitor } from 'lucide-react';
import type { Plan } from '@/lib/types';
import { fmtMoney } from '@/lib/format';

export function PlanCard({ plan, current, onChoose }: { plan: Plan; current: boolean; onChoose?: () => void }) {
  const premium = plan.includesPremium;
  return (
    <div className={clsx('card relative flex flex-col p-6', current && 'border-brand/60 ring-1 ring-brand/40', plan.code === 'PREMIUM_MONTHLY' && !current && 'border-gold/30')}>
      {plan.code === 'PREMIUM_MONTHLY' && <span className="absolute -top-3 left-6 rounded-full bg-gold px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-ink-950">Most popular</span>}
      <h3 className="flex items-center gap-2 font-display text-2xl text-white">{premium && <Crown className="h-5 w-5 text-gold" />}{plan.name}</h3>
      <p className="mt-1 text-sm text-zinc-400">{plan.description}</p>
      <p className="mt-5 font-display text-4xl text-white">{plan.priceCents === 0 ? 'Free' : fmtMoney(plan.priceCents, plan.currency)}<span className="text-base text-zinc-500">{plan.priceCents ? ` / ${plan.intervalDays} days` : ''}</span></p>
      <ul className="mt-5 flex-1 space-y-2 text-sm text-zinc-300">
        <li className="flex gap-2"><Check className="h-4 w-4 text-emerald-400" />{premium ? 'Entire catalog incl. Premium originals' : 'Free movies & pilot episodes'}</li>
        <li className="flex gap-2"><Monitor className="h-4 w-4 text-emerald-400" />{plan.maxStreams} screen{plan.maxStreams > 1 ? 's' : ''} at a time</li>
        <li className="flex gap-2"><Check className="h-4 w-4 text-emerald-400" />Up to {plan.maxQuality}</li>
      </ul>
      {onChoose && <button className={clsx('mt-6', current ? 'btn-outline' : premium ? 'btn-primary' : 'btn-outline')} disabled={current || !premium} onClick={onChoose} data-testid={`choose-${plan.code}`}>{current ? 'Current plan' : premium ? `Choose ${plan.name}` : 'Included'}</button>}
    </div>
  );
}
