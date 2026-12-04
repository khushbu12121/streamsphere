/**
 * Fetch wrapper for the StreamSphere API (same-origin via Next.js rewrites).
 * - Keeps the short-lived access token in memory only (never localStorage).
 * - On 401 TOKEN_EXPIRED it transparently refreshes once using the httpOnly refresh cookie.
 */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: any, public requestId?: string) { super(message); }
}

let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;
let onAuthLost: (() => void) | null = null;

export const tokenStore = {
  get: () => accessToken,
  set: (t: string | null) => { accessToken = t; },
  onLost: (fn: () => void) => { onAuthLost = fn; },
};

let refreshInFlight: Promise<any | null> | null = null;

export function refreshSession(): Promise<any | null> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      const res = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });

      if (!res.ok) {
        accessToken = null;
        return null;
      }

      const json = await res.json();
      accessToken = json.data.accessToken;
      return json.data;
    })().finally(() => {
      refreshInFlight = null;
    });
  }

  return refreshInFlight;
}

type Opts = Omit<RequestInit, 'body'> & { body?: unknown; raw?: boolean; idempotencyKey?: string };

export async function api<T = any>(path: string, opts: Opts = {}, retried = false): Promise<{ data: T; meta?: any }> {
  const headers: Record<string, string> = { ...(opts.headers as Record<string, string>) };
  let body: BodyInit | undefined;
  if (opts.body instanceof FormData || opts.body instanceof Blob || opts.body instanceof ArrayBuffer) body = opts.body as BodyInit;
  else if (opts.body !== undefined) { body = JSON.stringify(opts.body); headers['content-type'] = 'application/json'; }
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;
  const res = await fetch(`/api/v1${path}`, { ...opts, headers, body, credentials: 'include' });
  if (res.status === 204) return { data: undefined as T };
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = json?.error ?? {};
    if (res.status === 401 && !retried && ['TOKEN_EXPIRED', 'UNAUTHORIZED'].includes(err.code) && accessToken) {
      refreshing ??= refreshSession().then((r) => Boolean(r)).finally(() => { refreshing = null; });
      if (await refreshing) return api<T>(path, opts, true);
      onAuthLost?.();
    }
    throw new ApiError(res.status, err.code ?? 'HTTP_ERROR', err.message ?? `Request failed (${res.status})`, err.details, err.requestId);
  }
  return json;
}

export const newIdempotencyKey = (prefix = 'req') => `${prefix}-${crypto.randomUUID()}`;

export function errorMessage(e: unknown) {
  if (e instanceof ApiError) {
    if (e.code === 'BAD_REQUEST' && Array.isArray(e.details) && e.details.length) return `${e.message}: ${e.details.map((d: any) => `${d.path || 'field'} — ${d.message}`).join('; ')}`;
    return e.message;
  }
  return e instanceof Error ? e.message : 'Something went wrong';
}
