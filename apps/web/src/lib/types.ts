export type Role = 'VIEWER' | 'CONTENT_EDITOR' | 'MEDIA_OPS' | 'SUBSCRIPTION_SUPPORT' | 'ADMIN';
export interface User { id: string; email: string; displayName: string; role: Role; avatarColor: string; permissions: string[] }
export interface Genre { id: string; name: string; slug: string; titleCount?: number }
export interface Category { id: string; name: string; slug: string; description?: string }
export interface Content {
  id: string; type: 'MOVIE' | 'SERIES' | 'EPISODE'; title: string; slug: string; synopsis: string; releaseYear: number | null;
  maturityRating: string; tier: 'FREE' | 'PREMIUM'; status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED'; durationSec: number | null;
  posterUrl: string | null; backdropUrl: string | null; featured: boolean; publishedAt: string | null; updatedAt: string; version: number;
  parentId: string | null; seasonNumber: number | null; episodeNumber: number | null; cast: string[]; director: string | null;
  category: Category | null; genres: Genre[]; popularity: number; episodeCount: number; hasMedia: boolean;
  episodes?: Content[]; isFavorite?: boolean; progress?: { contentId: string; positionSec: number; durationSec: number; completed: boolean }[];
  series?: { id: string; title: string; slug: string }; assets?: any[];
  reasons?: string[]; seriesTitle?: string; seriesSlug?: string;
}
export interface PageMeta { page: number; pageSize: number; total: number; totalPages: number; [k: string]: unknown }
export interface Plan { id: string; code: string; name: string; description: string; priceCents: number; currency: string; intervalDays: number; maxStreams: number; includesPremium: boolean; maxQuality: string }
export interface Entitlement { planCode: string; planName: string; includesPremium: boolean; maxStreams: number; maxQuality: string; subscriptionId: string | null; subscriptionStatus: string | null; currentPeriodEnd: string | null; autoRenew: boolean }
export interface Subscription { id: string; status: string; autoRenew: boolean; currentPeriodStart: string; currentPeriodEnd: string; cancelledAt: string | null; isEntitled: boolean; plan?: { code: string; name: string; priceCents: number; currency: string; maxStreams: number }; user?: { email: string; displayName: string } }
export interface PlaybackGrant {
  sessionId: string; token: string; tokenExpiresAt: string; sessionExpiresAt: string; heartbeatIntervalSec: number; resumePositionSec: number;
  content: { id: string; title: string; type: string; tier: string; durationSec: number | null; parentId: string | null };
  renditions: { label: string; width: number; height: number; url: string }[];
}
export interface Asset { id: string; contentId: string; contentTitle?: string; status: string; originalFilename: string; mimeType: string; sizeBytes: number | null; expectedSize: number; checksumSha256: string | null; durationSec: number | null; width: number | null; height: number | null; videoCodec: string | null; audioCodec: string | null; thumbnailUrl: string | null; error: string | null; createdAt: string; renditions?: any[]; jobs?: Job[] }
export interface Job { id: string; assetId: string; status: string; attempts: number; maxAttempts: number; lastError: string | null; result: any; startedAt: string | null; finishedAt: string | null; createdAt: string; contentTitle?: string; originalFilename?: string }
