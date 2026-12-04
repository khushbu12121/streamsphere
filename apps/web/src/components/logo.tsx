import Link from 'next/link';

export function Logo({ className = '' }: { className?: string }) {
  return (
    <Link href="/" className={`group inline-flex items-center gap-2 ${className}`} aria-label="StreamSphere home">
      <svg viewBox="0 0 32 32" className="h-7 w-7" aria-hidden>
        <defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f2777b" /><stop offset="1" stopColor="#b3262b" /></linearGradient></defs>
        <circle cx="16" cy="16" r="14" fill="url(#lg)" />
        <ellipse cx="16" cy="16" rx="14" ry="5.5" fill="none" stroke="#0b0b10" strokeOpacity=".45" strokeWidth="1.5" />
        <path d="M13 10.5v11l9-5.5z" fill="#fff" />
      </svg>
      <span className="font-display text-xl tracking-tight text-white">Stream<span className="text-brand">Sphere</span></span>
    </Link>
  );
}
