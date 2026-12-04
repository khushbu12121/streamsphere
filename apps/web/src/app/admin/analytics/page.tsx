'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle } from 'lucide-react';
import { api } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { ErrorState, PageHeader, PageLoader, StatCard } from '@/components/ui';

// Single-series charts only: one brand hue (validated against the dark surface), titles name the series.
const MARK = '#e5484d';
const AXIS = { stroke: '#6b6b7b', fontSize: 11, tickLine: false, axisLine: false } as const;
const GRID = <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />;
const TIP = { contentStyle: { background: '#15151d', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 8, fontSize: 12, color: '#e7e7ee' }, cursor: { fill: 'rgba(255,255,255,0.04)' } };

function Panel({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return <section className="card p-5" aria-label={title}><h2 className="font-display text-lg text-white">{title}</h2>{subtitle && <p className="mb-3 text-xs text-zinc-500">{subtitle}</p>}<div className="mt-3 h-64">{children}</div></section>;
}

export default function Analytics() {
  const [days, setDays] = useState(30);
  const [tableView, setTableView] = useState(false);
  const q = useQuery({ queryKey: ['overview', days], queryFn: () => api<any>(`/admin/analytics/overview?days=${days}`).then((r) => r.data) });
  if (q.isLoading) return <PageLoader />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data; const v = d.viewing;
  const revenue = d.revenue.map((r: any) => ({ day: r.day.slice(5), amount: r.cents / 100 }));
  const totalRevenue = d.revenue.reduce((s: number, r: any) => s + r.cents, 0);
  return (
    <div>
      <PageHeader title="Analytics" subtitle="Viewing analytics computed by the FastAPI service from watch history" actions={
        <div className="flex gap-1" role="group" aria-label="Time range">{[7, 30, 90].map((n) => <button key={n} aria-pressed={days === n} className={`chip ${days === n ? 'chip-active' : ''}`} onClick={() => setDays(n)}>{n} days</button>)}</div>} />
      {d.degraded && <div role="alert" className="mb-6 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"><AlertTriangle className="h-4 w-4" />The analytics service is unavailable — showing database KPIs only. Viewing charts will return when it recovers.</div>}
      <div className="mb-6 grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard label="Active viewers" value={v?.active_viewers ?? '—'} hint={`${days}-day window`} />
        <StatCard label="Watch time" value={v ? `${Math.round(v.total_watch_minutes)} min` : '—'} hint={v ? `${v.avg_minutes_per_viewer} min per viewer` : undefined} />
        <StatCard label="Paying subscribers" value={d.kpis.paying_subscribers} />
        <StatCard label="Sandbox revenue" value={fmtMoney(totalRevenue)} hint={`${days}-day window`} />
      </div>
      {v && (
        <div className="grid gap-6 xl:grid-cols-2">
          <Panel title="Daily active viewers" subtitle="Unique viewers per day">
            <ResponsiveContainer><LineChart data={v.daily} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>{GRID}<XAxis dataKey="day" {...AXIS} tickFormatter={(x) => x.slice(5)} /><YAxis {...AXIS} allowDecimals={false} /><Tooltip {...TIP} cursor={{ stroke: 'rgba(255,255,255,0.25)' }} /><Line type="linear" dataKey="active_viewers" name="Active viewers" stroke={MARK} strokeWidth={2} dot={false} activeDot={{ r: 5, strokeWidth: 2, stroke: '#101016' }} /></LineChart></ResponsiveContainer>
          </Panel>
          <Panel title="Watch time by genre" subtitle="Minutes watched">
            <ResponsiveContainer><BarChart data={v.genres.slice(0, 10)} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>{GRID}<XAxis dataKey="genre" {...AXIS} interval={0} angle={-30} textAnchor="end" height={50} /><YAxis {...AXIS} /><Tooltip {...TIP} /><Bar dataKey="watch_minutes" name="Minutes" fill={MARK} radius={[4, 4, 0, 0]} maxBarSize={28} /></BarChart></ResponsiveContainer>
          </Panel>
          <section className="card p-5 xl:col-span-2" aria-label="Content performance">
            <div className="flex items-center justify-between"><h2 className="font-display text-lg text-white">Most-watched content</h2><button className="btn-outline btn-sm" onClick={() => setTableView((t) => !t)} aria-pressed={tableView}>{tableView ? 'Chart view' : 'Table view'}</button></div>
            {tableView ? (
              <table className="table-base mt-3"><thead><tr><th>Title</th><th>Unique viewers</th><th>Views</th><th>Watch minutes</th><th>Avg completion</th></tr></thead>
                <tbody>{v.top_content.map((t: any) => <tr key={t.content_id}><td className="text-white">{t.title}</td><td>{t.unique_viewers}</td><td>{t.views}</td><td>{t.watch_minutes}</td><td>{Math.round(t.avg_completion * 100)}%</td></tr>)}</tbody></table>
            ) : (
              <div className="mt-3 h-80"><ResponsiveContainer><BarChart layout="vertical" data={v.top_content} margin={{ top: 0, right: 16, left: 40, bottom: 0 }}><CartesianGrid stroke="rgba(255,255,255,0.06)" horizontal={false} /><XAxis type="number" {...AXIS} allowDecimals={false} /><YAxis type="category" dataKey="title" {...AXIS} width={150} /><Tooltip {...TIP} formatter={(val: any, _n, p: any) => [`${val} viewers · ${Math.round(p.payload.avg_completion * 100)}% avg completion`, 'Unique viewers']} /><Bar dataKey="unique_viewers" name="Unique viewers" fill={MARK} radius={[0, 4, 4, 0]} maxBarSize={18} /></BarChart></ResponsiveContainer></div>
            )}
          </section>
        </div>
      )}
      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Panel title="Sandbox revenue per day" subtitle="Succeeded payments (INR)">
          <ResponsiveContainer><BarChart data={revenue} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>{GRID}<XAxis dataKey="day" {...AXIS} /><YAxis {...AXIS} /><Tooltip {...TIP} formatter={(x: any) => [fmtMoney(x * 100), 'Revenue']} /><Bar dataKey="amount" fill={MARK} radius={[4, 4, 0, 0]} maxBarSize={22} /></BarChart></ResponsiveContainer>
        </Panel>
        <Panel title="Subscribers by plan" subtitle="Currently entitled">
          <ResponsiveContainer><BarChart data={d.plans} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>{GRID}<XAxis dataKey="name" {...AXIS} /><YAxis {...AXIS} allowDecimals={false} /><Tooltip {...TIP} /><Bar dataKey="subscribers" name="Subscribers" fill={MARK} radius={[4, 4, 0, 0]} maxBarSize={48} /></BarChart></ResponsiveContainer>
        </Panel>
      </div>
    </div>
  );
}
