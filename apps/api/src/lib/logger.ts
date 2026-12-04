import pino from 'pino';
import { config } from './config.js';

export const logger = pino({
  level: config.NODE_ENV === 'test' ? 'silent' : config.LOG_LEVEL,
  base: { service: 'streamsphere-api' },
  redact: { paths: ['req.headers.authorization', 'req.headers.cookie', '*.password', '*.token', 'token'], censor: '[redacted]' },
});
