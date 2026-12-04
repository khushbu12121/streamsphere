'use client';
import clsx from 'clsx';
import { AlertTriangle, ChevronLeft, ChevronRight, Inbox, Loader2, X } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { errorMessage } from '@/lib/api';

export const Spinner = ({ className }: { className?: string }) => <Loader2 className={clsx('h-5 w-5 animate-spin text-zinc-400', className)} aria-label="Loading" />;

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx('relative overflow-hidden rounded-md bg-white/[0.05]', className)}><div className="absolute inset-0 -translate-x-full animate-[shimmer_1.6s_infinite] bg-gradient-to-r from-transparent via-white/[0.05] to-transparent" /></div>;
}

export function PageLoader({ label = 'Loading…' }: { label?: string }) {
  return <div className="flex min-h-[40vh] items-center justify-center gap-3 text-sm text-zinc-400"><Spinner />{label}</div>;
}

export function EmptyState({ title, message, action, icon }: { title: string; message?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/10 px-6 py-14 text-center">
      <div className="mb-3 text-zinc-500">{icon ?? <Inbox className="h-8 w-8" />}</div>
      <h3 className="font-display text-lg text-zinc-100">{title}</h3>
      {message && <p className="mt-1 max-w-md text-sm text-zinc-400">{message}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center justify-center rounded-xl border border-red-500/20 bg-red-500/5 px-6 py-10 text-center">
      <AlertTriangle className="mb-2 h-7 w-7 text-red-400" />
      <p className="text-sm text-red-200">{errorMessage(error)}</p>
      {onRetry && <button className="btn-outline btn-sm mt-4" onClick={onRetry}>Try again</button>}
    </div>
  );
}

const STATUS_COLORS: Record<string, string> = {
  PUBLISHED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25', ACTIVE: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25',
  READY: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25', SUCCEEDED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25',
  DRAFT: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/25', ENDED: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/25', UPLOADING: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/25',
  QUEUED: 'bg-sky-500/15 text-sky-300 border-sky-500/25', UPLOADED: 'bg-sky-500/15 text-sky-300 border-sky-500/25', PENDING: 'bg-sky-500/15 text-sky-300 border-sky-500/25',
  RUNNING: 'bg-amber-500/15 text-amber-300 border-amber-500/25', PROCESSING: 'bg-amber-500/15 text-amber-300 border-amber-500/25', CANCELLED: 'bg-amber-500/15 text-amber-300 border-amber-500/25', WARN: 'bg-amber-500/15 text-amber-300 border-amber-500/25',
  FAILED: 'bg-red-500/15 text-red-300 border-red-500/25', EXPIRED: 'bg-red-500/15 text-red-300 border-red-500/25', REVOKED: 'bg-red-500/15 text-red-300 border-red-500/25', SECURITY: 'bg-red-500/15 text-red-300 border-red-500/25', DISABLED: 'bg-red-500/15 text-red-300 border-red-500/25',
  ARCHIVED: 'bg-violet-500/15 text-violet-300 border-violet-500/25', PREMIUM: 'bg-gold/15 text-gold border-gold/30', FREE: 'bg-sky-500/15 text-sky-300 border-sky-500/25', INFO: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/25',
};
export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return <span className={clsx('inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide', STATUS_COLORS[status] ?? 'border-white/10 text-zinc-300', className)}>{status.replace(/_/g, ' ')}</span>;
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className={clsx('card max-h-[90vh] w-full animate-fadein overflow-y-auto p-6 shadow-card', wide ? 'max-w-2xl' : 'max-w-md')} onMouseDown={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-display text-xl text-white">{title}</h2>
          <button aria-label="Close dialog" onClick={onClose} className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white"><X className="h-5 w-5" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Pagination({ meta, onPage }: { meta?: { page: number; totalPages: number; total: number }; onPage: (p: number) => void }) {
  if (!meta || meta.totalPages <= 1) return null;
  return (
    <nav className="mt-6 flex items-center justify-between text-sm text-zinc-400" aria-label="Pagination">
      <span>Page {meta.page} of {meta.totalPages} · {meta.total} results</span>
      <div className="flex gap-2">
        <button className="btn-outline btn-sm" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></button>
        <button className="btn-outline btn-sm" disabled={meta.page >= meta.totalPages} onClick={() => onPage(meta.page + 1)} aria-label="Next page"><ChevronRight className="h-4 w-4" /></button>
      </div>
    </nav>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="font-display text-2xl text-white sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-zinc-400">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function StatCard({ label, value, hint, icon }: { label: string; value: ReactNode; hint?: string; icon?: ReactNode }) {
  return (
    <div className="card p-5">
      <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-zinc-500">{label}{icon}</div>
      <div className="mt-2 font-display text-3xl text-white">{value}</div>
      {hint && <div className="mt-1 text-xs text-zinc-500">{hint}</div>}
    </div>
  );
}

export function FieldError({ message }: { message?: string }) {
  return message ? <p className="mt-1 text-xs text-red-400" role="alert">{message}</p> : null;
}
