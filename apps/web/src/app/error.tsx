'use client';
export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return <div role="alert" className="flex min-h-[70vh] flex-col items-center justify-center px-4 text-center"><h1 className="font-display text-2xl text-white">Something went wrong</h1><p className="mt-2 text-sm text-zinc-400">Please try again. If the problem continues, contact support.</p><button className="btn-primary mt-6" onClick={reset}>Try again</button></div>;
}
