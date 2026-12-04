'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, refreshSession, tokenStore } from './api';
import type { Role, User } from './types';

interface AuthCtx {
  user: User | null;
  ready: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (email: string, password: string, displayName: string) => Promise<User>;
  logout: () => Promise<void>;
  setUser: (u: User) => void;
  can: (perm: string) => boolean;
  hasRole: (...roles: Role[]) => boolean;
}
const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const qc = useQueryClient();

  useEffect(() => {
    tokenStore.onLost(() => { setUser(null); tokenStore.set(null); });
    refreshSession().then((r) => setUser(r?.user ?? null)).catch(() => setUser(null)).finally(() => setReady(true));
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api<{ user: User; accessToken: string }>('/auth/login', { method: 'POST', body: { email, password } });
    tokenStore.set(r.data.accessToken); setUser(r.data.user); qc.clear();
    return r.data.user;
  }, [qc]);
  const register = useCallback(async (email: string, password: string, displayName: string) => {
    const r = await api<{ user: User; accessToken: string }>('/auth/register', { method: 'POST', body: { email, password, displayName } });
    tokenStore.set(r.data.accessToken); setUser(r.data.user); qc.clear();
    return r.data.user;
  }, [qc]);
  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    tokenStore.set(null); setUser(null); qc.clear();
  }, [qc]);

  const value = useMemo<AuthCtx>(() => ({
    user, ready, login, register, logout, setUser,
    can: (perm) => Boolean(user?.permissions.includes(perm)),
    hasRole: (...roles) => Boolean(user && roles.includes(user.role)),
  }), [user, ready, login, register, logout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth must be used inside AuthProvider');
  return c;
}
