'use client';
import { AuthShell } from '@/components/auth-shell';
import { RegisterForm } from '@/components/auth-forms';

export default function RegisterPage() {
  return <AuthShell title="Create your account" subtitle="Free titles are on us. Upgrade anytime."><RegisterForm /></AuthShell>;
}
