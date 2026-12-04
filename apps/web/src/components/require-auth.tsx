'use client';
import { useEffect, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import type { Role } from '@/lib/types';
import { PageLoader } from './ui';

/** Client-side route guard for UX. Authorization is always enforced again by the API. */
export function RequireAuth({ children, roles }: { children: ReactNode; roles?: Role[] }) {
  const { user, ready } = useAuth();
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    if (ready && !user) router.replace(`/login?next=${encodeURIComponent(path ?? '/')}`);
  }, [ready, user, router, path]);
  if (!ready || !user) return <PageLoader label="Checking your session…" />;
  if (roles && !roles.includes(user.role)) {
    return (
      <div className="mx-auto flex min-h-[50vh] max-w-md flex-col items-center justify-center text-center">
        <ShieldAlert className="mb-3 h-10 w-10 text-brand" />
        <h1 className="font-display text-2xl text-white">Access restricted</h1>
        <p className="mt-2 text-sm text-zinc-400">Your role doesn&apos;t include access to this area.</p>
      </div>
    );
  }
  return <>{children}</>;
}
