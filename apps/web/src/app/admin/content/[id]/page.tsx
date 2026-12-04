'use client';
import Link from 'next/link';
import { use, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Plus, Trash2 } from 'lucide-react';
import { ApiError, api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { Content } from '@/lib/types';
import { fmtBytes, fmtDateTime, fmtDuration } from '@/lib/format';
import { ContentForm, toPayload } from '@/components/content-form';
import { MediaUploader } from '@/components/media-uploader';
import { ErrorState, Modal, PageHeader, PageLoader, StatusBadge } from '@/components/ui';
import { useToast } from '@/components/toast';

export default function EditContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can } = useAuth();
  const router = useRouter(); const toast = useToast(); const qc = useQueryClient();
  const [epOpen, setEpOpen] = useState(false);
  const q = useQuery({
    queryKey: ['admin-title', id], queryFn: () => api<Content>(`/admin/catalog/content/${id}`).then((r) => r.data),
    refetchInterval: (query) => (query.state.data?.assets?.some((a: any) => ['UPLOADED', 'PROCESSING'].includes(a.status)) ? 3000 : false),
  });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['admin-title', id] }); qc.invalidateQueries({ queryKey: ['admin-content'] }); };
  const transition = useMutation({
    mutationFn: (action: string) => api(`/admin/catalog/content/${id}/${action}`, { method: 'POST' }),
    onSuccess: (_r, a) => { toast('success', `Title ${a === 'publish' ? 'published' : a === 'archive' ? 'archived' : 'moved to draft'}`); refresh(); },
    onError: (e) => toast('error', errorMessage(e)),
  });
  const del = useMutation({ mutationFn: () => api(`/admin/catalog/content/${id}`, { method: 'DELETE' }), onSuccess: () => { toast('success', 'Deleted'); router.push('/admin/content'); }, onError: (e) => toast('error', errorMessage(e)) });

  if (q.isLoading) return <PageLoader />;
  if (q.isError) return <ErrorState error={q.error} />;
  const c = q.data!;
  return (
    <div>
      <Link href={c.parentId ? `/admin/content/${c.parentId}` : '/admin/content'} className="text-sm text-zinc-400 hover:text-white">← {c.parentId ? 'Series' : 'Content'}</Link>
      <PageHeader title={c.title} subtitle={`${c.type} · v${c.version} · /${c.slug}`} actions={<>
        <StatusBadge status={c.status} className="self-center" />
        {c.status === 'PUBLISHED' && <Link href={c.type === 'EPISODE' ? `/watch/${c.id}` : `/title/${c.slug}`} className="btn-outline btn-sm"><ExternalLink className="h-4 w-4" />View</Link>}
        {can('content:publish') && (c.status === 'PUBLISHED'
          ? <button className="btn-outline btn-sm" onClick={() => transition.mutate('unpublish')}>Unpublish</button>
          : <button className="btn-primary btn-sm" onClick={() => transition.mutate('publish')} disabled={transition.isPending}>Publish</button>)}
        {can('content:publish') && c.status !== 'ARCHIVED' && <button className="btn-outline btn-sm" onClick={() => transition.mutate('archive')}>Archive</button>}
        {can('content:write') && c.status !== 'PUBLISHED' && <button className="btn-danger btn-sm" onClick={() => confirm('Delete this title permanently?') && del.mutate()}><Trash2 className="h-4 w-4" />Delete</button>}
      </>} />

      <ContentForm key={c.version} initial={c} fixedType={c.type === 'EPISODE' ? 'EPISODE' : undefined} submitLabel="Save changes" disabled={!can('content:write')}
        onSubmit={async (v) => {
          try {
            await api(`/admin/catalog/content/${id}`, { method: 'PATCH', body: { version: c.version, ...toPayload(v) } });
            toast('success', 'Saved'); refresh();
          } catch (e) {
            if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') { toast('error', 'Someone else edited this title. Reloaded the latest version — please re-apply your change.'); refresh(); return; }
            throw e;
          }
        }} />

      {c.type !== 'SERIES' ? (
        <section className="card mt-6 p-6" aria-label="Media">
          <h2 className="mb-4 font-display text-xl text-white">Media</h2>
          {can('media:upload') && <MediaUploader contentId={c.id} onDone={refresh} />}
          {c.assets && c.assets.length > 0 && (
            <div className="mt-5 overflow-x-auto"><table className="table-base">
              <thead><tr><th>File</th><th>Status</th><th>Duration</th><th>Resolution</th><th>Size</th><th>Uploaded</th></tr></thead>
              <tbody>{c.assets.map((a: any) => (
                <tr key={a.id}>
                  <td><Link className="text-white hover:underline" href={`/admin/media/${a.id}`}>{a.originalFilename}</Link>{a.error && <p className="text-xs text-red-300">{a.error}</p>}</td>
                  <td><StatusBadge status={a.status} /></td><td>{fmtDuration(a.durationSec)}</td><td>{a.width ? `${a.width}×${a.height}` : '—'}</td><td>{fmtBytes(a.sizeBytes)}</td><td>{fmtDateTime(a.createdAt)}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </section>
      ) : (
        <section className="card mt-6 p-6" aria-label="Episodes">
          <div className="mb-4 flex items-center justify-between"><h2 className="font-display text-xl text-white">Episodes</h2>{can('content:write') && <button className="btn-primary btn-sm" onClick={() => setEpOpen(true)}><Plus className="h-4 w-4" />Add episode</button>}</div>
          <table className="table-base"><thead><tr><th>#</th><th>Title</th><th>Tier</th><th>Status</th><th>Media</th></tr></thead>
            <tbody>{c.episodes?.map((e) => (
              <tr key={e.id}><td>S{e.seasonNumber}·E{e.episodeNumber}</td><td><Link className="text-white hover:underline" href={`/admin/content/${e.id}`}>{e.title}</Link></td><td><StatusBadge status={e.tier} /></td><td><StatusBadge status={e.status} /></td><td>{e.hasMedia ? <span className="text-emerald-300">Ready</span> : <span className="text-zinc-500">None</span>}</td></tr>
            ))}</tbody></table>
          {c.episodes?.length === 0 && <p className="py-4 text-sm text-zinc-400">No episodes yet.</p>}
          <Modal open={epOpen} onClose={() => setEpOpen(false)} title="Add episode" wide>
            <ContentForm fixedType="EPISODE" initial={{ tier: c.tier, maturityRating: c.maturityRating, releaseYear: c.releaseYear }} submitLabel="Create episode" onSubmit={async (v) => {
              const r = await api<Content>('/admin/catalog/content', { method: 'POST', body: { type: 'EPISODE', parentId: c.id, ...toPayload(v), posterUrl: c.posterUrl, backdropUrl: c.backdropUrl } });
              toast('success', 'Episode created'); setEpOpen(false); router.push(`/admin/content/${r.data.id}`);
            }} />
          </Modal>
        </section>
      )}
    </div>
  );
}
