'use client';
import { useMutation } from '@tanstack/react-query';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { Job } from '@/lib/types';
import { useToast } from '@/components/toast';

export function JobActions({ job, onChange }: { job: Job; onChange: () => void }) {
  const { can } = useAuth(); const toast = useToast();
  const m = useMutation({
    mutationFn: (action: 'retry' | 'cancel') => api(`/media/jobs/${job.id}/${action}`, { method: 'POST' }),
    onSuccess: (_r, a) => { toast('success', a === 'retry' ? 'Job re-queued' : 'Job cancelled'); onChange(); },
    onError: (e) => toast('error', errorMessage(e)),
  });
  if (!can('jobs:manage')) return null;
  return (
    <div className="flex justify-end gap-2">
      {job.status === 'FAILED' && <button className="btn-primary btn-sm" disabled={m.isPending} onClick={() => m.mutate('retry')}>Retry</button>}
      {job.status === 'QUEUED' && <button className="btn-outline btn-sm" disabled={m.isPending} onClick={() => m.mutate('cancel')}>Cancel</button>}
    </div>
  );
}
