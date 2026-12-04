import os from 'node:os';
import path from 'node:path';

const tmp = path.join(os.tmpdir(), 'streamsphere-test');
Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://streamsphere:streamsphere@localhost:5432/streamsphere_test',
  QUEUE_MODE: 'inline',
  STORAGE_DRIVER: 'local',
  STORAGE_LOCAL_ROOT: path.join(tmp, 'storage'),
  WORK_DIR: path.join(tmp, 'work'),
  CACHE_ENABLED: 'false',
  MEDIA_SERVICE_URL: 'http://127.0.0.1:18765',
  MEDIA_SERVICE_TOKEN: 'test-internal-token',
  ANALYTICS_TIMEOUT_MS: '1500',
  MEDIA_SERVICE_TIMEOUT_MS: '5000',
  PLAYBACK_TOKEN_TTL_SEC: '60',
  PAYMENT_WEBHOOK_SECRET: 'test-webhook-secret',
  MAX_UPLOAD_MB: '5',
});
