'use client';
import { Suspense } from 'react';
import { AuthShell } from '@/components/auth-shell';
import { LoginForm } from '@/components/auth-forms';
import { PageLoader } from '@/components/ui';

export default function LoginPage() {
  return <AuthShell title="Welcome back" subtitle="Sign in to keep watching."><Suspense fallback={<PageLoader />}><LoginForm /></Suspense></AuthShell>;
}
