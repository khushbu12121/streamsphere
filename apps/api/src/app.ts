import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yaml';
import { config } from './lib/config.js';
import { logger } from './lib/logger.js';
import { pool } from './lib/db.js';
import { metricsMiddleware, renderMetrics } from './lib/metrics.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { authRouter } from './modules/auth.js';
import { adminCatalogRouter, catalogRouter } from './modules/catalog.js';
import { mediaRouter, publicMediaRouter } from './modules/media.js';
import { adminSubscriptionRouter, paymentWebhookRouter, subscriptionRouter } from './modules/subscriptions.js';
import { adminPlaybackRouter, playbackRouter, streamRouter } from './modules/playback.js';
import { libraryRouter } from './modules/library.js';
import { usersRouter } from './modules/users.js';
import { adminInsightsRouter, dependencyStatus, recommendationsRouter } from './modules/insights.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const specPath = [path.resolve(here, '../openapi.yaml'), path.resolve(here, '../../openapi.yaml')].find((p) => fs.existsSync(p));

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    const incoming = req.header('x-request-id');
    req.id = incoming && /^[A-Za-z0-9_-]{6,64}$/.test(incoming) ? incoming : crypto.randomUUID();
    res.setHeader('x-request-id', req.id);
    next();
  });
  app.use(pinoHttp({ logger, genReqId: (req: any) => req.id, autoLogging: { ignore: (req: any) => req.url === '/health' || req.url?.startsWith('/api/v1/playback/stream') === true } }));
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' }, contentSecurityPolicy: false }));
  app.use(cors({ origin: config.CORS_ORIGINS.split(','), credentials: true }));
  app.use(metricsMiddleware);

  // Raw-body webhook must be mounted before the JSON parser.
  app.use('/api/v1/payments', paymentWebhookRouter);
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'streamsphere-api', time: new Date().toISOString() }));
  app.get('/ready', async (_req, res) => {
    const deps = await dependencyStatus();
    const ready = deps.database.ok && deps.storage.ok;
    res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'degraded', dependencies: deps });
  });
  app.get('/metrics', (_req, res) => res.type('text/plain').send(renderMetrics()));

  if (specPath) {
    const spec = YAML.parse(fs.readFileSync(specPath, 'utf8'));
    app.get('/api/v1/openapi.json', (_req, res) => res.json(spec));
    app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: 'StreamSphere API' }));
  }

  const v1 = express.Router();
  v1.use('/auth', authRouter);
  v1.use('/catalog', catalogRouter);
  v1.use('/subscriptions', subscriptionRouter);
  v1.use('/playback', streamRouter); // token-authenticated, no bearer header (used by <video src>)
  v1.use('/playback', playbackRouter);
  v1.use('/media', publicMediaRouter);
  v1.use('/media', mediaRouter);
  v1.use('/library', libraryRouter);
  v1.use('/recommendations', recommendationsRouter);
  v1.use('/admin/catalog', adminCatalogRouter);
  v1.use('/admin/subscriptions', adminSubscriptionRouter);
  v1.use('/admin/playback', adminPlaybackRouter);
  v1.use('/admin/users', usersRouter);
  v1.use('/admin', adminInsightsRouter);
  app.use('/api/v1', v1);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

export async function closeApp() {
  await pool.end();
}
