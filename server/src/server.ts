import { createApp } from './app';
import { loadEnv } from './config/env';
import { createLogger } from './config/logger';
import { createPgPool } from './db/pool';

const env = loadEnv();
const logger = createLogger(env.NODE_ENV);
const db = createPgPool(env);
const app = createApp(db, env, logger);

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'DataStraw Roster API listening');
});

async function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down API gracefully');
  const forceTimer = setTimeout(() => {
    logger.warn('Forced shutdown after timeout waiting for active connections');
    process.exit(1);
  }, 10_000);
  forceTimer.unref();

  server.close(async () => {
    await db.end();
    clearTimeout(forceTimer);
    process.exit(0);
  });
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
