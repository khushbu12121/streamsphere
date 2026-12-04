'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Activity, Clapperboard, Cog, CreditCard, Crown, Film, MonitorPlay, Users } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { PageHeader, StatCard, StatusBadge } from '@/components/ui';

export default function AdminHome() {
  const { user, can } = useAuth();
  const overview = useQuery({ queryKey: ['overview', 30], enabled: can('analytics:read'), queryFn: () => api<any>('/admin/analytics/overview?days=30').then((r) => r.data) });
  const status = useQuery({ queryKey: ['system-status'], enabled: can('analytics:read'), refetchInterval: 15000, queryFn: () => api<any>('/admin/system/status').then((r) => r.data) });
  const k = overview.data?.kpis;
  const tasks = [
    { perm: 'content:write', href: '/admin/content/new', icon: Clapperboard, title: 'Create a title', text: 'Add a movie, series or episode with metadata and artwork.' },
    { perm: 'media:upload', href: '/admin/media', icon: Film, title: 'Upload media', text: 'Upload a video, then watch validation & transcoding progress.' },
    { perm: 'jobs:manage', href: '/admin/jobs', icon: Cog, title: 'Processing jobs', text: 'Retry failed jobs, cancel queued work, recover stuck jobs.' },
    { perm: 'subscriptions:manage', href: '/admin/subscriptions', icon: CreditCard, title: 'Subscriber support', text: 'Grant, extend or expire subscriptions; inspect history.' },
    { perm: 'sessions:manage', href: '/admin/sessions', icon: MonitorPlay, title: 'Live playback', text: 'See active streams and revoke suspicious sessions.' },
    { perm: 'users:manage', href: '/admin/users', icon: Users, title: 'Users & roles', text: 'Create staff accounts and change roles.' },
  ].filter((t) => can(t.perm));
  return (
    <div>
      <PageHeader title={`Hello, ${user!.displayName.split(' ')[0]}`} subtitle="Here is what is happening on StreamSphere" />
      {k && (
        <div className="mb-8 grid grid-cols-2 gap-4 xl:grid-cols-4">
          <StatCard label="Paying subscribers" value={k.paying_subscribers} icon={<Crown className="h-4 w-4 text-gold" />} />
          <StatCard label="Live streams" value={k.live_sessions} icon={<Activity className="h-4 w-4 text-emerald-400" />} hint="Heartbeat within 2 minutes" />
          <StatCard label="Published titles" value={k.published_titles} icon={<Clapperboard className="h-4 w-4" />} />
          <StatCard label="Registered users" value={k.total_users} icon={<Users className="h-4 w-4" />} />
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="grid gap-4 sm:grid-cols-2 lg:col-span-2">
          {tasks.map((t) => (
            <Link key={t.href} href={t.href} className="card group p-5 transition hover:border-white/20">
              <t.icon className="mb-3 h-6 w-6 text-brand" />
              <h2 className="font-medium text-white group-hover:text-brand-soft">{t.title}</h2>
              <p className="mt-1 text-sm text-zinc-400">{t.text}</p>
            </Link>
          ))}
        </div>
        {status.data && (
          <div className="card p-5" aria-label="System status">
            <h2 className="mb-4 font-display text-lg text-white">System status</h2>
            <ul className="space-y-3 text-sm">
              {Object.entries<any>(status.data.dependencies).map(([name, d]) => (
                <li key={name} className="flex items-center justify-between"><span className="capitalize text-zinc-300">{name.replace(/([A-Z])/g, ' $1')}</span><span className="flex items-center gap-2 text-xs text-zinc-500">{d.latencyMs} ms <StatusBadge status={d.ok ? 'READY' : 'FAILED'} /></span></li>
              ))}
            </ul>
            <p className="mt-4 text-xs text-zinc-500">Storage: {status.data.storageDriver} · Queue: {status.data.queueMode}</p>
          </div>
        )}
      </div>
    </div>
  );
}
