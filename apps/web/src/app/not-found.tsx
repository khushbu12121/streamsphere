import Link from 'next/link';
export default function NotFound() {
  return <div className="flex min-h-[70vh] flex-col items-center justify-center px-4 text-center"><p className="font-display text-7xl text-brand">404</p><h1 className="mt-2 font-display text-2xl text-white">This page drifted out of orbit</h1><Link href="/" className="btn-primary mt-6">Back to home</Link></div>;
}
