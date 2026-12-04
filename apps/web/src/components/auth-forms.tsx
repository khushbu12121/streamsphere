'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/api';
import { FieldError } from './ui';

export const loginSchema = z.object({
  email: z.string().min(1, 'Email is required').email('Enter a valid email'),
  password: z.string().min(1, 'Password is required'),
});
export const registerSchema = z.object({
  displayName: z.string().trim().min(1, 'Your name is required').max(80),
  email: z.string().email('Enter a valid email'),
  password: z.string().min(8, 'At least 8 characters').regex(/[A-Za-z]/, 'Include a letter').regex(/[0-9]/, 'Include a number'),
});

const DEMO = [
  ['Premium viewer', 'viewer@streamsphere.dev', 'Viewer@123'], ['Free viewer', 'free@streamsphere.dev', 'Viewer@123'], ['Expired viewer', 'expired@streamsphere.dev', 'Viewer@123'],
  ['Content editor', 'editor@streamsphere.dev', 'Editor@123'], ['Media ops', 'mediaops@streamsphere.dev', 'MediaOps@123'], ['Support', 'support@streamsphere.dev', 'Support@123'], ['Admin', 'admin@streamsphere.dev', 'Admin@123'],
];

export function LoginForm() {
  const { login } = useAuth();
  const router = useRouter();
  const next = useSearchParams().get('next');
  const [error, setError] = useState<string | null>(null);
  const form = useForm<z.infer<typeof loginSchema>>({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } });
  const submit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      const u = await login(v.email, v.password);
      router.replace(next && next.startsWith('/') && !next.startsWith('//') ? next : u.role === 'VIEWER' ? '/' : '/admin');
    } catch (e) { setError(errorMessage(e)); }
  });
  return (
    <div>
      <form onSubmit={submit} noValidate className="space-y-4" aria-label="Sign in">
        {error && <div role="alert" className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200">{error}</div>}
        <div>
          <label className="label" htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="email" className="input" aria-invalid={Boolean(form.formState.errors.email)} {...form.register('email')} />
          <FieldError message={form.formState.errors.email?.message} />
        </div>
        <div>
          <label className="label" htmlFor="password">Password</label>
          <input id="password" type="password" autoComplete="current-password" className="input" aria-invalid={Boolean(form.formState.errors.password)} {...form.register('password')} />
          <FieldError message={form.formState.errors.password?.message} />
        </div>
        <button type="submit" className="btn-primary w-full py-2.5" disabled={form.formState.isSubmitting}>{form.formState.isSubmitting ? 'Signing in…' : 'Sign in'}</button>
        <p className="text-center text-sm text-zinc-400">New here? <Link href="/register" className="text-white hover:underline">Create an account</Link></p>
      </form>
      <div className="mt-8 border-t border-white/5 pt-5">
        <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-zinc-500">Demo accounts</p>
        <div className="grid grid-cols-2 gap-2">
          {DEMO.map(([label, email, pw]) => (
            <button key={email} type="button" className="rounded-md border border-white/10 px-2 py-1.5 text-left text-xs text-zinc-300 transition hover:border-white/30 hover:text-white"
              onClick={() => { form.setValue('email', email); form.setValue('password', pw); }}>{label}</button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function RegisterForm() {
  const { register: signup } = useAuth();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<z.infer<typeof registerSchema>>({ resolver: zodResolver(registerSchema), defaultValues: { displayName: '', email: '', password: '' } });
  const submit = form.handleSubmit(async (v) => {
    setError(null);
    try { await signup(v.email, v.password, v.displayName); router.replace('/'); } catch (e) { setError(errorMessage(e)); }
  });
  const e = form.formState.errors;
  return (
    <form onSubmit={submit} noValidate className="space-y-4" aria-label="Create account">
      {error && <div role="alert" className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200">{error}</div>}
      <div><label className="label" htmlFor="displayName">Name</label><input id="displayName" className="input" {...form.register('displayName')} /><FieldError message={e.displayName?.message} /></div>
      <div><label className="label" htmlFor="email">Email</label><input id="email" type="email" className="input" autoComplete="email" {...form.register('email')} /><FieldError message={e.email?.message} /></div>
      <div><label className="label" htmlFor="password">Password</label><input id="password" type="password" autoComplete="new-password" className="input" {...form.register('password')} /><FieldError message={e.password?.message} /></div>
      <button type="submit" className="btn-primary w-full py-2.5" disabled={form.formState.isSubmitting}>{form.formState.isSubmitting ? 'Creating…' : 'Create account'}</button>
      <p className="text-center text-sm text-zinc-400">Already have an account? <Link href="/login" className="text-white hover:underline">Sign in</Link></p>
    </form>
  );
}
