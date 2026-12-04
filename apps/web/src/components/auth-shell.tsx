import type { ReactNode } from 'react';

export function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden px-4 py-24">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/api/v1/media/artwork/orbit-of-ashes/backdrop.svg" alt="" className="absolute inset-0 h-full w-full object-cover opacity-30" />
      <div className="absolute inset-0 bg-gradient-to-b from-ink-900/60 via-ink-900/90 to-ink-900" />
      <div className="card relative w-full max-w-md p-8 shadow-card">
        <h1 className="font-display text-3xl text-white">{title}</h1>
        <p className="mb-6 mt-1 text-sm text-zinc-400">{subtitle}</p>
        {children}
      </div>
    </div>
  );
}
