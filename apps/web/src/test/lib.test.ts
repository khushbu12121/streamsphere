import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, errorMessage, tokenStore } from '@/lib/api';
import { fmtClock, fmtDuration, fmtMoney } from '@/lib/format';
import { contentFormSchema, toPayload } from '@/components/content-form';
import { registerSchema } from '@/components/auth-forms';

vi.mock('next/navigation', () => ({ useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({}) }));

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('api client', () => {
  afterEach(() => { vi.restoreAllMocks(); tokenStore.set(null); });

  it('sends bearer + idempotency headers and returns the envelope', async () => {
    tokenStore.set('abc');
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(200, { data: { ok: true } }));
    const r = await api('/subscriptions/checkout', { method: 'POST', body: { planCode: 'X' }, idempotencyKey: 'k-12345678' });
    expect(r.data).toEqual({ ok: true });
    const [, init] = f.mock.calls[0];
    expect((init!.headers as any).authorization).toBe('Bearer abc');
    expect((init!.headers as any)['idempotency-key']).toBe('k-12345678');
  });

  it('refreshes once on TOKEN_EXPIRED and retries the request', async () => {
    tokenStore.set('old');
    const f = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json(401, { error: { code: 'TOKEN_EXPIRED', message: 'expired' } }))
      .mockResolvedValueOnce(json(200, { data: { accessToken: 'new', user: {} } }))
      .mockResolvedValueOnce(json(200, { data: [1] }));
    const r = await api('/library/favorites');
    expect(r.data).toEqual([1]);
    expect(f).toHaveBeenCalledTimes(3);
    expect(tokenStore.get()).toBe('new');
  });

  it('throws ApiError with code/details and formats validation messages', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(400, { error: { code: 'BAD_REQUEST', message: 'Validation failed', details: [{ path: 'title', message: 'Required' }] } }));
    const err = await api('/x').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(400);
    expect(errorMessage(err)).toBe('Validation failed: title — Required');
  });
});

describe('formatters', () => {
  it('formats durations, clocks and money', () => {
    expect(fmtDuration(16)).toBe('16s');
    expect(fmtDuration(5400)).toBe('1h 30m');
    expect(fmtClock(75)).toBe('1:15');
    expect(fmtMoney(19900, 'INR')).toContain('199');
  });
});

describe('form schemas', () => {
  it('episodes require season and episode numbers', () => {
    const r = contentFormSchema.safeParse({ type: 'EPISODE', title: 'Ep', synopsis: '', maturityRating: 'U', tier: 'FREE', genreIds: [], featured: false, seasonNumber: '', episodeNumber: '' });
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => i.path[0])).toEqual(expect.arrayContaining(['seasonNumber', 'episodeNumber']));
  });
  it('maps form values to the API payload', () => {
    const v = contentFormSchema.parse({ type: 'MOVIE', title: 'T', synopsis: 's', releaseYear: '2024', maturityRating: 'U', tier: 'FREE', cast: 'A, B ,', genreIds: ['g'], featured: true, categoryId: '' });
    expect(toPayload(v)).toMatchObject({ releaseYear: 2024, cast: ['A', 'B'], categoryId: null, featured: true });
  });
  it('registration enforces password strength', () => {
    expect(registerSchema.safeParse({ displayName: 'x', email: 'a@b.co', password: 'password' }).success).toBe(false);
    expect(registerSchema.safeParse({ displayName: 'x', email: 'a@b.co', password: 'passw0rd' }).success).toBe(true);
  });
});
