'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { LogOut, MonitorSmartphone } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { api, errorMessage, tokenStore } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { getDeviceId } from '@/lib/device';
import { fmtDateTime, relTime, ROLE_LABEL } from '@/lib/format';
import { RequireAuth } from '@/components/require-auth';
import { FieldError, PageHeader, Spinner, StatusBadge } from '@/components/ui';
import { useToast } from '@/components/toast';

const profileSchema = z.object({ displayName: z.string().trim().min(1, 'Name is required').max(80), avatarColor: z.string().regex(/^#[0-9a-fA-F]{6}$/) });
const pwSchema = z.object({
  currentPassword: z.string().min(1, 'Required'),
  newPassword: z.string().min(8, 'At least 8 characters').regex(/[A-Za-z]/, 'Include a letter').regex(/[0-9]/, 'Include a number'),
  confirm: z.string(),
}).refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'Passwords do not match' });
const COLORS = ['#e5484d', '#f59e0b', '#38bdf8', '#a78bfa', '#34d399', '#fb7185', '#fbbf24', '#2dd4bf'];

function Account() {
  const { user, setUser, logout } = useAuth();
  const toast = useToast(); const qc = useQueryClient(); const router = useRouter();
  const devices = useQuery({ queryKey: ['devices'], queryFn: () => api<any[]>('/playback/devices').then((r) => r.data) });
  const sessions = useQuery({ queryKey: ['my-sessions'], queryFn: () => api<any[]>('/playback/sessions').then((r) => r.data) });
  const pf = useForm<z.infer<typeof profileSchema>>({ resolver: zodResolver(profileSchema), values: { displayName: user!.displayName, avatarColor: user!.avatarColor } });
  const pw = useForm<z.infer<typeof pwSchema>>({ resolver: zodResolver(pwSchema) });
  const save = useMutation({ mutationFn: (v: z.infer<typeof profileSchema>) => api('/auth/me', { method: 'PATCH', body: v }), onSuccess: (r) => { setUser(r.data); toast('success', 'Profile updated'); }, onError: (e) => toast('error', errorMessage(e)) });
  const change = useMutation({
    mutationFn: (v: z.infer<typeof pwSchema>) => api('/auth/change-password', { method: 'POST', body: { currentPassword: v.currentPassword, newPassword: v.newPassword } }),
    onSuccess: (r) => { tokenStore.set(r.data.accessToken); toast('success', 'Password changed. Other sessions were signed out.'); pw.reset(); },
    onError: (e) => toast('error', errorMessage(e)),
  });
  const revoke = useMutation({ mutationFn: ({ id, restore }: { id: string; restore?: boolean }) => api(`/playback/devices/${id}/${restore ? 'restore' : 'revoke'}`, { method: 'POST' }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['devices'] }); qc.invalidateQueries({ queryKey: ['my-sessions'] }); toast('success', 'Device updated'); } });
  const logoutAll = useMutation({ mutationFn: () => api('/auth/logout-all', { method: 'POST' }), onSuccess: async () => { await logout(); router.push('/login'); } });
  const thisDevice = typeof window !== 'undefined' ? getDeviceId() : '';

  return (
    <div className="mx-auto max-w-5xl px-4 pt-24 sm:px-8">
      <PageHeader title="Account" subtitle={`${user!.email} · ${ROLE_LABEL[user!.role]}`} />
      <div className="grid gap-6 lg:grid-cols-2">
        <form className="card space-y-4 p-6" onSubmit={pf.handleSubmit((v) => save.mutate(v))} noValidate aria-label="Profile">
          <h2 className="font-display text-xl text-white">Profile</h2>
          <div><label className="label" htmlFor="dn">Display name</label><input id="dn" className="input" {...pf.register('displayName')} /><FieldError message={pf.formState.errors.displayName?.message} /></div>
          <fieldset>
            <legend className="label">Avatar colour</legend>
            <div className="flex gap-2">{COLORS.map((c) => (
              <label key={c} className="cursor-pointer"><input type="radio" value={c} className="peer sr-only" {...pf.register('avatarColor')} /><span className="block h-8 w-8 rounded-full ring-offset-2 ring-offset-ink-850 peer-checked:ring-2 peer-checked:ring-white peer-focus-visible:ring-2 peer-focus-visible:ring-brand" style={{ background: c }} aria-label={c} /></label>
            ))}</div>
          </fieldset>
          <button className="btn-primary" disabled={save.isPending}>Save profile</button>
        </form>
        <form className="card space-y-4 p-6" onSubmit={pw.handleSubmit((v) => change.mutate(v))} noValidate aria-label="Change password">
          <h2 className="font-display text-xl text-white">Password</h2>
          <div><label className="label" htmlFor="cp">Current password</label><input id="cp" type="password" className="input" autoComplete="current-password" {...pw.register('currentPassword')} /><FieldError message={pw.formState.errors.currentPassword?.message} /></div>
          <div><label className="label" htmlFor="np">New password</label><input id="np" type="password" className="input" autoComplete="new-password" {...pw.register('newPassword')} /><FieldError message={pw.formState.errors.newPassword?.message} /></div>
          <div><label className="label" htmlFor="cf">Confirm new password</label><input id="cf" type="password" className="input" autoComplete="new-password" {...pw.register('confirm')} /><FieldError message={pw.formState.errors.confirm?.message} /></div>
          <button className="btn-outline" disabled={change.isPending}>Change password</button>
        </form>
      </div>

      <section className="card mt-6 p-6" aria-label="Devices">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-display text-xl text-white"><MonitorSmartphone className="h-5 w-5" />Devices</h2>
          <button className="btn-outline btn-sm" onClick={() => confirm('Sign out of every device, including this one?') && logoutAll.mutate()}><LogOut className="h-4 w-4" />Sign out everywhere</button>
        </div>
        {devices.isLoading ? <Spinner /> : devices.data?.length === 0 ? <p className="text-sm text-zinc-400">No devices have played anything yet.</p> : (
          <div className="overflow-x-auto"><table className="table-base">
            <thead><tr><th>Device</th><th>Last active</th><th>Status</th><th /></tr></thead>
            <tbody>{devices.data?.map((d) => (
              <tr key={d.id}>
                <td className="text-white">{d.name}{d.deviceKey === thisDevice && <span className="ml-2 text-xs text-brand">(this device)</span>}</td>
                <td>{relTime(d.lastSeenAt)}</td>
                <td>{d.revokedAt ? <StatusBadge status="REVOKED" /> : <StatusBadge status="ACTIVE" />}</td>
                <td className="text-right"><button className="btn-outline btn-sm" onClick={() => revoke.mutate({ id: d.id, restore: Boolean(d.revokedAt) })}>{d.revokedAt ? 'Allow again' : 'Sign out device'}</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      <section className="card mt-6 p-6" aria-label="Recent playback sessions">
        <h2 className="mb-4 font-display text-xl text-white">Recent playback sessions</h2>
        <div className="overflow-x-auto"><table className="table-base">
          <thead><tr><th>Title</th><th>Device</th><th>Started</th><th>Status</th></tr></thead>
          <tbody>{sessions.data?.map((s) => (
            <tr key={s.id}><td className="text-white">{s.title}</td><td>{s.deviceName}</td><td>{fmtDateTime(s.startedAt)}</td><td><StatusBadge status={s.status} />{s.revokeReason && <span className="ml-2 text-xs text-zinc-500">{s.revokeReason.replace(/_/g, ' ').toLowerCase()}</span>}</td></tr>
          ))}</tbody>
        </table>{sessions.data?.length === 0 && <p className="py-4 text-sm text-zinc-400">No playback yet.</p>}</div>
      </section>
    </div>
  );
}
export default function Page() { return <RequireAuth><Account /></RequireAuth>; }
