import crypto from 'node:crypto';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import type { Logger } from 'pino';
import type { AppEnv } from './config/env';
import type { DbPool } from './db/types';
import { NotFoundError } from './errors/AppError';
import { createErrorHandler } from './middleware/errorHandler';
import { createApiRouter } from './routes/api';

export function createApp(db: DbPool, env: AppEnv, logger: Logger) {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(',').map((s) => s.trim()),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());

  app.use((req, res, next) => {
    const candidate = req.header('x-request-id');
    const id =
      candidate && /^[A-Za-z0-9_-]{8,64}$/.test(candidate) ? candidate : crypto.randomUUID();
    req.requestId = id;
    res.setHeader('x-request-id', id);
    next();
  });

  app.use(
    pinoHttp({
      logger,
      customProps: (req) => ({ requestId: req.requestId }),
    }),
  );

  app.use('/api/v1', createApiRouter(db, env));

  app.use((_req, _res, next) => {
    next(new NotFoundError('API endpoint not found'));
  });

  app.use(createErrorHandler(logger, env.NODE_ENV === 'production'));

  return app;
}
