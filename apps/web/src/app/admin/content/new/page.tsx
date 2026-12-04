'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import type { Content } from '@/lib/types';
import { ContentForm, toPayload } from '@/components/content-form';
import { PageHeader } from '@/components/ui';
import { useToast } from '@/components/toast';

export default function NewContent() {
  const router = useRouter(); const toast = useToast();
  return (
    <div>
      <Link href="/admin/content" className="text-sm text-zinc-400 hover:text-white">← Content</Link>
      <PageHeader title="New title" subtitle="Titles start as drafts. Upload media, then publish." />
      <ContentForm submitLabel="Create draft" onSubmit={async (v) => {
        const r = await api<Content>('/admin/catalog/content', { method: 'POST', body: { type: v.type, ...toPayload(v) } });
        toast('success', 'Draft created — next, upload media');
        router.push(`/admin/content/${r.data.id}`);
      }} />
    </div>
  );
}
