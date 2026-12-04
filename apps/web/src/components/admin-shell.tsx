'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import clsx from 'clsx';
import type { ReactNode } from 'react';
import { BarChart3, Clapperboard, Cog, CreditCard, FileClock, Film, LayoutDashboard, MonitorPlay, Tags, Users } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { ROLE_LABEL } from '@/lib/format';
import { RequireAuth } from './require-auth';

const NAV = [
  { href: '/admin', label: 'Overview', icon: LayoutDashboard, perm: null },
  { href: '/admin/content', label: 'Content', icon: Clapperboard, perm: 'content:read-drafts' },
  { href: '/admin/taxonomy', label: 'Genres & categories', icon: Tags, perm: 'taxonomy:write' },
  { href: '/admin/media', label: 'Media assets', icon: Film, perm: 'media:read' },
  { href: '/admin/jobs', label: 'Processing jobs', icon: Cog, perm: 'media:read' },
  { href: '/admin/subscriptions', label: 'Subscriptions', icon: CreditCard, perm: 'subscriptions:manage' },
  { href: '/admin/sessions', label: 'Playback sessions', icon: MonitorPlay, perm: 'sessions:manage' },
  { href: '/admin/users', label: 'Users & roles', icon: Users, perm: 'users:read' },
  { href: '/admin/analytics', label: 'Analytics', icon: BarChart3, perm: 'analytics:read' },
  { href: '/admin/audit', label: 'Audit & system', icon: FileClock, perm: 'audit:read' },
];

export function AdminShell({ children }: { children: ReactNode }) {
  return <RequireAuth roles={['CONTENT_EDITOR', 'MEDIA_OPS', 'SUBSCRIPTION_SUPPORT', 'ADMIN']}><Shell>{children}</Shell></RequireAuth>;
}

function Shell({ children }: { children: ReactNode }) {
  const { user, can } = useAuth();
  const path = usePathname();
  const items = NAV.filter((n) => !n.perm || can(n.perm));
  return (
    <div className="mx-auto flex max-w-[1600px] gap-8 px-4 pb-16 pt-20 sm:px-8">
      <aside className="sticky top-20 hidden h-[calc(100vh-6rem)] w-60 shrink-0 flex-col lg:flex" aria-label="Admin navigation">
        <p className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-500">Console</p>
        <p className="mb-4 px-3 text-xs text-brand">{ROLE_LABEL[user!.role]}</p>
        <nav className="space-y-0.5">
          {items.map((n) => {
            const active = n.href === '/admin' ? path === '/admin' : path?.startsWith(n.href);
            return <Link key={n.href} href={n.href} aria-current={active ? 'page' : undefined} className={clsx('flex items-center gap-3 rounded-md px-3 py-2 text-sm transition', active ? 'bg-white/10 font-medium text-white' : 'text-zinc-400 hover:bg-white/5 hover:text-white')}><n.icon className="h-4 w-4" />{n.label}</Link>;
          })}
        </nav>
      </aside>
      <div className="min-w-0 flex-1">
        <nav className="scrollbar-none -mx-4 mb-6 flex gap-2 overflow-x-auto px-4 lg:hidden" aria-label="Admin sections">
          {items.map((n) => <Link key={n.href} href={n.href} className={clsx('chip shrink-0', (n.href === '/admin' ? path === '/admin' : path?.startsWith(n.href)) && 'chip-active')}>{n.label}</Link>)}
        </nav>
        {children}
      </div>
    </div>
  );
}
