/** HTTP client for the FastAPI media/analytics service, with timeouts and an internal token. */
import { config } from './config.js';
import { AppError } from './errors.js';

export async function callMediaService<T>(path: string, body: unknown, timeoutMs = config.MEDIA_SERVICE_TIMEOUT_MS): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${config.MEDIA_SERVICE_URL}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-token': config.MEDIA_SERVICE_TOKEN },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new AppError(res.status >= 500 ? 502 : 422, json?.error?.code ?? 'MEDIA_SERVICE_ERROR', json?.error?.message ?? `Media service responded ${res.status}`, json?.error?.details);
    }
    return json as T;
  } catch (err: any) {
    if (err instanceof AppError) throw err;
    if (err.name === 'AbortError') throw new AppError(504, 'MEDIA_SERVICE_TIMEOUT', 'Media service timed out');
    throw new AppError(503, 'MEDIA_SERVICE_UNAVAILABLE', 'Media service unavailable');
  } finally {
    clearTimeout(timer);
  }
}
