'use client';
import { usePathname } from 'next/navigation';
import { Logo } from './logo';

export function Footer() {
  const path = usePathname();
  if (path?.startsWith('/watch') || path?.startsWith('/admin')) return null;
  return (
    <footer className="mt-20 border-t border-white/5 px-4 py-10 text-sm text-zinc-500 sm:px-8">
      <div className="mx-auto flex max-w-[1600px] flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <Logo />
        <p>All titles, artwork and media are original, synthetic demo content. Payments run in a sandbox — no real charges.</p>
      </div>
    </footer>
  );
}
