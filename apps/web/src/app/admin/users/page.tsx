'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Search, UserPlus } from 'lucide-react';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, fmtDateTime, ROLE_LABEL } from '@/lib/format';
import { EmptyState, ErrorState, FieldError, Modal, PageHeader, Pagination, Spinner, StatusBadge } from '@/components/ui';
import { useToast } from '@/components/toast';

const ROLES = ['VIEWER', 'CONTENT_EDITOR', 'MEDIA_OPS', 'SUBSCRIPTION_SUPPORT', 'ADMIN'] as const;
const schema = z.object({ email: z.string().email('Valid email required'), displayName: z.string().trim().min(1, 'Required').max(80), role: z.enum(ROLES), password: z.string().min(8, 'At least 8 characters') });

export default function Users() {
  const { can, user: me } = useAuth(); const toast = useToast(); const qc = useQueryClient();
  const [f, setF] = useState({ q: '', role: '', page: 1 });
  const [detail, setDetail] = useState<string | null>(null);
  const [create, setCreate] = useState(false);
  const qs = new URLSearchParams(Object.entries({ q: f.q, role: f.role, page: String(f.page), pageSize: '20' }).filter(([, v]) => v)).toString();
  const list = useQuery({ queryKey: ['users', qs], placeholderData: keepPreviousData, queryFn: () => api<any[]>(`/admin/users?${qs}`) });
  const d = useQuery({ queryKey: ['user', detail], enabled: Boolean(detail), queryFn: () => api<any>(`/admin/users/${detail}`).then((r) => r.data) });
  const update = useMutation({ mutationFn: ({ id, body }: { id: string; body: object }) => api(`/admin/users/${id}`, { method: 'PATCH', body }), onSuccess: () => { toast('success', 'User updated — their existing sessions were invalidated'); qc.invalidateQueries({ queryKey: ['users'] }); }, onError: (e) => toast('error', errorMessage(e)) });
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { role: 'CONTENT_EDITOR' } });
  const add = useMutation({ mutationFn: (v: z.infer<typeof schema>) => api('/admin/users', { method: 'POST', body: v }), onSuccess: () => { toast('success', 'User created'); setCreate(false); form.reset(); qc.invalidateQueries({ queryKey: ['users'] }); }, onError: (e) => toast('error', errorMessage(e)) });
  const manage = can('users:manage');
  return (
    <div>
      <PageHeader title="Users & roles" subtitle={manage ? 'Role and status changes take effect immediately' : 'Read-only view for support'} actions={manage && <button className="btn-primary btn-sm" onClick={() => setCreate(true)}><UserPlus className="h-4 w-4" />New user</button>} />
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative min-w-[220px] flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" /><input aria-label="Search users" className="input pl-9" placeholder="Search email or name…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value, page: 1 })} /></div>
        <select aria-label="Role" className="input w-auto" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value, page: 1 })}><option value="">All roles</option>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
      </div>
      {list.isError ? <ErrorState error={list.error} /> : list.isLoading ? <Spinner /> : list.data!.data.length === 0 ? <EmptyState title="No users found" /> : (
        <div className="card overflow-x-auto"><table className="table-base">
          <thead><tr><th>User</th><th>Role</th><th>Plan</th><th>Status</th><th>Joined</th><th /></tr></thead>
          <tbody>{list.data!.data.map((u) => (
            <tr key={u.id}>
              <td><button className="text-left text-white hover:underline" onClick={() => setDetail(u.id)}>{u.displayName}</button><p className="text-xs text-zinc-500">{u.email}</p></td>
              <td>{manage && u.id !== me!.id ? (
                <select aria-label={`Role for ${u.email}`} className="input w-auto py-1 text-xs" value={u.role} onChange={(e) => confirm(`Change ${u.email} to ${ROLE_LABEL[e.target.value]}?`) && update.mutate({ id: u.id, body: { role: e.target.value } })}>
                  {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>) : <span className="text-xs">{ROLE_LABEL[u.role]}</span>}</td>
              <td className="text-xs">{u.planName}{u.subscriptionStatus ? ` · ${u.subscriptionStatus.toLowerCase()}` : ''}</td>
              <td><StatusBadge status={u.status} /></td><td className="text-xs">{fmtDate(u.createdAt)}</td>
              <td className="text-right">{manage && u.id !== me!.id && <button className="btn-outline btn-sm" onClick={() => update.mutate({ id: u.id, body: { status: u.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' } })}>{u.status === 'ACTIVE' ? 'Disable' : 'Enable'}</button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <Pagination meta={list.data?.meta} onPage={(p) => setF({ ...f, page: p })} />

      <Modal open={Boolean(detail)} onClose={() => setDetail(null)} title={d.data?.displayName ?? 'User'} wide>
        {d.isLoading ? <Spinner /> : d.data && (
          <div className="space-y-5 text-sm">
            <p className="text-zinc-400">{d.data.email} · {ROLE_LABEL[d.data.role]} · Entitlement: <span className="text-white">{d.data.entitlement.planName}</span> ({d.data.entitlement.maxStreams} streams)</p>
            <div><p className="label">Subscriptions</p>{d.data.subscriptions.length === 0 ? <p className="text-zinc-500">None</p> : d.data.subscriptions.map((s: any) => <p key={s.id} className="text-zinc-300">{s.planName} <StatusBadge status={s.status} /> <span className="text-xs text-zinc-500">until {fmtDate(s.currentPeriodEnd)}</span></p>)}</div>
            <div><p className="label">Recent playback</p>{d.data.sessions.length === 0 ? <p className="text-zinc-500">None</p> : d.data.sessions.slice(0, 6).map((s: any) => <p key={s.id} className="text-zinc-300">{s.title} on {s.deviceName} <StatusBadge status={s.status} /> <span className="text-xs text-zinc-500">{fmtDateTime(s.startedAt)}</span></p>)}</div>
            <div><p className="label">Devices</p>{d.data.devices.map((x: any) => <p key={x.id} className="text-zinc-300">{x.name} {x.revokedAt && <StatusBadge status="REVOKED" />}</p>)}</div>
          </div>
        )}
      </Modal>
      <Modal open={create} onClose={() => setCreate(false)} title="New user">
        <form className="space-y-4" noValidate onSubmit={form.handleSubmit((v) => add.mutate(v))}>
          <div><label className="label" htmlFor="u-name">Name</label><input id="u-name" className="input" {...form.register('displayName')} /><FieldError message={form.formState.errors.displayName?.message} /></div>
          <div><label className="label" htmlFor="u-email">Email</label><input id="u-email" className="input" {...form.register('email')} /><FieldError message={form.formState.errors.email?.message} /></div>
          <div><label className="label" htmlFor="u-role">Role</label><select id="u-role" className="input" {...form.register('role')}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></div>
          <div><label className="label" htmlFor="u-pw">Temporary password</label><input id="u-pw" type="password" className="input" {...form.register('password')} /><FieldError message={form.formState.errors.password?.message} /></div>
          <div className="flex justify-end gap-2"><button type="button" className="btn-outline" onClick={() => setCreate(false)}>Cancel</button><button className="btn-primary" disabled={add.isPending}>Create user</button></div>
        </form>
      </Modal>
    </div>
  );
}
