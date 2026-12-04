'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { ChevronDown, Crown, History, LayoutDashboard, LogOut, Menu, Search, User as UserIcon, X } from 'lucide-react';
import { Logo } from './logo';
import { useAuth } from '@/lib/auth';
import { ROLE_LABEL } from '@/lib/format';

const LINKS = [
  { href: '/', label: 'Home' },
  { href: '/browse?type=MOVIE', label: 'Movies' },
  { href: '/browse?type=SERIES', label: 'Series' },
  { href: '/browse', label: 'Browse' },
  { href: '/my-list', label: 'My List', auth: true },
];

export function Navbar() {
  const { user, logout } = useAuth();
  const path = usePathname();
  const router = useRouter();
  const [scrolled, setScrolled] = useState(false);
  const [menu, setMenu] = useState(false);
  const [mobile, setMobile] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 20);
    on(); window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setMenu(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  useEffect(() => { setMobile(false); setMenu(false); }, [path]);
  if (path?.startsWith('/watch')) return null;

  const isStaff = user && user.role !== 'VIEWER';
  return (
    <header className={clsx('fixed inset-x-0 top-0 z-50 transition-colors duration-300', scrolled || mobile ? 'bg-ink-950/95 backdrop-blur border-b border-white/5' : 'bg-gradient-to-b from-black/80 to-transparent')}>
      <div className="mx-auto flex h-16 max-w-[1600px] items-center gap-6 px-4 sm:px-8">
        <Logo />
        <nav className="hidden items-center gap-5 md:flex" aria-label="Main">
          {LINKS.filter((l) => !l.auth || user).map((l) => (
            <Link key={l.href} href={l.href} className={clsx('text-sm transition hover:text-white', path === l.href.split('?')[0] && l.href !== '/browse?type=MOVIE' && l.href !== '/browse?type=SERIES' ? 'font-semibold text-white' : 'text-zinc-300')}>{l.label}</Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <button aria-label="Search" onClick={() => router.push('/search')} className="rounded-full p-2 text-zinc-300 transition hover:bg-white/10 hover:text-white"><Search className="h-5 w-5" /></button>
          {user ? (
            <div className="relative" ref={ref}>
              <button onClick={() => setMenu((m) => !m)} aria-haspopup="menu" aria-expanded={menu} className="flex items-center gap-2 rounded-full py-1 pl-1 pr-2 transition hover:bg-white/10">
                <span className="flex h-8 w-8 items-center justify-center rounded-full text-sm font-bold text-ink-950" style={{ background: user.avatarColor }}>{user.displayName[0]}</span>
                <ChevronDown className="hidden h-4 w-4 text-zinc-400 sm:block" />
              </button>
              {menu && (
                <div role="menu" className="card absolute right-0 mt-2 w-60 animate-fadein overflow-hidden p-1 shadow-card">
                  <div className="border-b border-white/5 px-3 py-2.5">
                    <p className="truncate text-sm font-semibold text-white">{user.displayName}</p>
                    <p className="truncate text-xs text-zinc-500">{user.email} · {ROLE_LABEL[user.role]}</p>
                  </div>
                  {isStaff && <MenuLink href="/admin" icon={<LayoutDashboard className="h-4 w-4" />}>Admin console</MenuLink>}
                  <MenuLink href="/account" icon={<UserIcon className="h-4 w-4" />}>Account & devices</MenuLink>
                  <MenuLink href="/subscription" icon={<Crown className="h-4 w-4" />}>Subscription</MenuLink>
                  <MenuLink href="/history" icon={<History className="h-4 w-4" />}>Watch history</MenuLink>
                  <button role="menuitem" onClick={async () => { await logout(); router.push('/'); }} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-zinc-300 hover:bg-white/5 hover:text-white"><LogOut className="h-4 w-4" />Sign out</button>
                </div>
              )}
            </div>
          ) : (
            <Link href={`/login?next=${encodeURIComponent(path ?? '/')}`} className="btn-primary btn-sm">Sign in</Link>
          )}
          <button className="rounded p-2 text-zinc-300 md:hidden" aria-label={mobile ? 'Close menu' : 'Open menu'} onClick={() => setMobile((m) => !m)}>{mobile ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}</button>
        </div>
      </div>
      {mobile && (
        <nav className="border-t border-white/5 px-4 pb-4 md:hidden" aria-label="Mobile">
          {LINKS.filter((l) => !l.auth || user).map((l) => <Link key={l.href} href={l.href} className="block py-2.5 text-zinc-200">{l.label}</Link>)}
          {isStaff && <Link href="/admin" className="block py-2.5 text-brand">Admin console</Link>}
        </nav>
      )}
    </header>
  );
}

function MenuLink({ href, icon, children }: { href: string; icon: React.ReactNode; children: React.ReactNode }) {
  return <Link role="menuitem" href={href} className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-zinc-300 hover:bg-white/5 hover:text-white">{icon}{children}</Link>;
}
