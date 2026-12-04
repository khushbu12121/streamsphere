/** Minimal Prometheus-format metrics (no extra dependency). Exposed at GET /metrics. */
import type { NextFunction, Request, Response } from 'express';

const counters = new Map<string, number>();
const durations = new Map<string, { sum: number; count: number }>();
const buckets = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];
const hist = new Map<string, number[]>();

export function inc(name: string, labels: Record<string, string | number> = {}, by = 1) {
  const key = `${name}{${Object.entries(labels).map(([k, v]) => `${k}="${v}"`).join(',')}}`;
  counters.set(key, (counters.get(key) ?? 0) + by);
}

export function metricsMiddleware(req: Request, res: Response, next: NextFunction) {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const route = (req.route?.path ? `${req.baseUrl}${req.route.path}` : 'unmatched').replace(/[^a-zA-Z0-9/:_-]/g, '');
    const sec = Number(process.hrtime.bigint() - start) / 1e9;
    inc('http_requests_total', { method: req.method, route, status: res.statusCode });
    const d = durations.get(route) ?? { sum: 0, count: 0 };
    d.sum += sec; d.count++; durations.set(route, d);
    const h = hist.get(route) ?? buckets.map(() => 0);
    buckets.forEach((b, i) => { if (sec <= b) h[i]++; });
    hist.set(route, h);
  });
  next();
}

export function renderMetrics() {
  const lines = ['# TYPE http_requests_total counter'];
  for (const [k, v] of counters) lines.push(`${k} ${v}`);
  lines.push('# TYPE http_request_duration_seconds histogram');
  for (const [route, d] of durations) {
    const h = hist.get(route)!;
    buckets.forEach((b, i) => lines.push(`http_request_duration_seconds_bucket{route="${route}",le="${b}"} ${h[i]}`));
    lines.push(`http_request_duration_seconds_bucket{route="${route}",le="+Inf"} ${d.count}`);
    lines.push(`http_request_duration_seconds_sum{route="${route}"} ${d.sum.toFixed(4)}`);
    lines.push(`http_request_duration_seconds_count{route="${route}"} ${d.count}`);
  }
  lines.push(`process_resident_memory_bytes ${process.memoryUsage().rss}`);
  lines.push(`process_uptime_seconds ${Math.round(process.uptime())}`);
  return lines.join('\n') + '\n';
}
