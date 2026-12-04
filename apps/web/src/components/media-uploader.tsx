'use client';
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { UploadCloud } from 'lucide-react';
import { api, errorMessage, tokenStore } from '@/lib/api';

import { useToast } from './toast';

const ACCEPT: Record<string, string> = { 'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/webm': '.webm', 'video/x-matroska': '.mkv' };

/** Three-step upload: initiate (server validates type/size) → PUT bytes with progress → complete (enqueues processing). */
export function MediaUploader({ contentId, onDone }: { contentId: string; onDone?: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [stage, setStage] = useState('');
  const toast = useToast(); const qc = useQueryClient();

  const putWithProgress = (url: string, file: File) => new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    const t = tokenStore.get(); if (t) xhr.setRequestHeader('authorization', `Bearer ${t}`);
    xhr.upload.onprogress = (e) => e.lengthComputable && setProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error(JSON.parse(xhr.responseText || '{}')?.error?.message ?? `Upload failed (${xhr.status})`)));
    xhr.onerror = () => reject(new Error('Network error during upload'));
    xhr.send(file);
  });

  const start = async (file: File) => {
    try {
      const mime = file.type || (file.name.endsWith('.mkv') ? 'video/x-matroska' : '');
      setStage('Validating'); setProgress(0);
      const init = await api<{ asset: { id: string }; upload: { url: string } }>('/media/uploads', { method: 'POST', body: { contentId, filename: file.name, mimeType: mime, sizeBytes: file.size } });
      setStage('Uploading');
      await putWithProgress(init.data.upload.url, file);
      setStage('Queuing for processing');
      await api(`/media/uploads/${init.data.asset.id}/complete`, { method: 'POST' });
      toast('success', 'Upload complete — processing has started');
      qc.invalidateQueries({ queryKey: ['admin-title'] }); qc.invalidateQueries({ queryKey: ['assets'] });
      onDone?.();
    } catch (e) {
      toast('error', errorMessage(e));
    } finally {
      setProgress(null); setStage(''); if (input.current) input.current.value = '';
    }
  };

  return (
    <div className="rounded-lg border border-dashed border-white/15 p-5 text-center">
      <UploadCloud className="mx-auto mb-2 h-8 w-8 text-zinc-500" />
      {progress === null ? (
        <>
          <p className="text-sm text-zinc-300">Upload a video file (MP4, MOV, WebM, MKV)</p>
          <p className="mb-3 text-xs text-zinc-500">The server validates the type, size and file signature, then transcodes renditions.</p>
          <label className="btn-outline btn-sm cursor-pointer">Choose file<input ref={input} type="file" accept={Object.keys(ACCEPT).join(',')} className="sr-only" data-testid="video-input" onChange={(e) => e.target.files?.[0] && start(e.target.files[0])} /></label>
        </>
      ) : (
        <div role="status" aria-live="polite">
          <p className="mb-2 text-sm text-zinc-300">{stage}… {stage === 'Uploading' && `${progress}%`}</p>
          <div className="mx-auto h-2 max-w-sm overflow-hidden rounded-full bg-white/10"><div className="h-full bg-brand transition-all" style={{ width: `${progress}%` }} /></div>
        </div>
      )}
    </div>
  );
}
