import { z } from 'zod';

const bool = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().default('postgres://streamsphere:streamsphere@localhost:5432/streamsphere'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  JWT_ACCESS_SECRET: z.string().min(16).default('dev-access-secret-change-me-please'),
  JWT_ACCESS_TTL_SEC: z.coerce.number().default(900),
  REFRESH_TTL_DAYS: z.coerce.number().default(14),
  PLAYBACK_TOKEN_SECRET: z.string().min(16).default('dev-playback-secret-change-me-please'),
  PLAYBACK_TOKEN_TTL_SEC: z.coerce.number().min(10).default(300),
  PLAYBACK_SESSION_MAX_HOURS: z.coerce.number().default(6),
  PLAYBACK_IDLE_TIMEOUT_SEC: z.coerce.number().default(90),
  STORAGE_DRIVER: z.enum(['local', 'minio']).default('local'),
  STORAGE_LOCAL_ROOT: z.string().default('./.data/storage'),
  WORK_DIR: z.string().default('./.data/work'),
  MINIO_ENDPOINT: z.string().default('localhost'),
  MINIO_PORT: z.coerce.number().default(9000),
  MINIO_USE_SSL: bool,
  MINIO_ACCESS_KEY: z.string().default('minioadmin'),
  MINIO_SECRET_KEY: z.string().default('minioadmin'),
  MINIO_BUCKET: z.string().default('streamsphere-media'),
  MAX_UPLOAD_MB: z.coerce.number().default(200),
  UPLOAD_URL_TTL_MIN: z.coerce.number().default(30),
  MEDIA_SERVICE_URL: z.string().default('http://localhost:8000'),
  MEDIA_SERVICE_TOKEN: z.string().default('dev-internal-token'),
  MEDIA_SERVICE_TIMEOUT_MS: z.coerce.number().default(120000),
  ANALYTICS_TIMEOUT_MS: z.coerce.number().default(2500),
  QUEUE_MODE: z.enum(['bullmq', 'inline']).default('bullmq'),
  WORKER_CONCURRENCY: z.coerce.number().default(1),
  PAYMENT_WEBHOOK_SECRET: z.string().default('dev-webhook-secret'),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().default(1025),
  MAIL_FROM: z.string().default('StreamSphere <no-reply@streamsphere.local>'),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  CACHE_ENABLED: bool,
  EXPIRY_SWEEP_INTERVAL_SEC: z.coerce.number().default(60),
  LOG_LEVEL: z.string().default('info'),
});

export const config = schema.parse(process.env);

if (config.NODE_ENV === 'production') {
  for (const key of ['JWT_ACCESS_SECRET', 'PLAYBACK_TOKEN_SECRET', 'PAYMENT_WEBHOOK_SECRET', 'MEDIA_SERVICE_TOKEN'] as const) {
    if (String(config[key]).startsWith('dev-')) throw new Error(`${key} must be set to a strong secret in production`);
  }
}
export type Config = typeof config;
