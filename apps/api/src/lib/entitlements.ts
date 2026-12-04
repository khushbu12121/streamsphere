import { one, pool, type Db } from './db.js';

export interface Entitlement {
  planCode: string;
  planName: string;
  includesPremium: boolean;
  maxStreams: number;
  maxQuality: string;
  subscriptionId: string | null;
  subscriptionStatus: string | null;
  currentPeriodEnd: string | null;
  autoRenew: boolean;
}

/**
 * Single source of truth for "what may this user watch right now?".
 * A subscription grants access only while status is ACTIVE or CANCELLED (cancelled = no renewal,
 * access until period end) AND current_period_end is in the future. This is evaluated against the
 * database clock on every playback authorization, token refresh and media byte request, so an
 * expired subscriber cannot ride on a previously issued token or URL.
 */
export async function getEntitlement(userId: string, db: Db = pool): Promise<Entitlement> {
  const sub = await one(
    `SELECT s.id, s.status, s.current_period_end, s.auto_renew, p.code, p.name, p.includes_premium, p.max_streams, p.max_quality
     FROM subscriptions s JOIN plans p ON p.id = s.plan_id
     WHERE s.user_id = $1 AND s.status IN ('ACTIVE','CANCELLED') AND s.current_period_end > now()
     ORDER BY s.current_period_end DESC LIMIT 1`, [userId], db);
  if (sub) {
    return {
      planCode: sub.code, planName: sub.name, includesPremium: sub.includes_premium, maxStreams: sub.max_streams, maxQuality: sub.max_quality,
      subscriptionId: sub.id, subscriptionStatus: sub.status, currentPeriodEnd: sub.current_period_end, autoRenew: sub.auto_renew,
    };
  }
  const free = await one(`SELECT code, name, includes_premium, max_streams, max_quality FROM plans WHERE code='FREE'`, [], db);
  return {
    planCode: 'FREE', planName: free?.name ?? 'Free', includesPremium: false, maxStreams: free?.max_streams ?? 1, maxQuality: free?.max_quality ?? '480p',
    subscriptionId: null, subscriptionStatus: null, currentPeriodEnd: null, autoRenew: false,
  };
}

export function canWatch(ent: Entitlement, tier: 'FREE' | 'PREMIUM') {
  return tier === 'FREE' || ent.includesPremium;
}
