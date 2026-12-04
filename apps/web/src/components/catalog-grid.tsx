'use client';
import type { Content } from '@/lib/types';
import { ContentCard } from './content-card';
import { Skeleton } from './ui';

export function CatalogGrid({ items, loading }: { items?: Content[]; loading?: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7">
      {loading ? Array.from({ length: 14 }, (_, i) => <div key={i}><Skeleton className="aspect-[2/3]" /><Skeleton className="mt-2 h-3 w-2/3" /></div>)
        : items?.map((c) => <ContentCard key={c.id} item={c} size="lg" />)}
    </div>
  );
}
