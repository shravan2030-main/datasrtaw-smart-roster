import fs from 'node:fs';
import type tls from 'node:tls';
import pg from 'pg';
import type { AppEnv } from '../config/env';
import type { DbClient, DbPool, QueryResult } from './types';

const { Pool } = pg;

export const PG_DATE_OID = 1082;
let pgDateParserConfigured = false;

/**
 * Prevents node-postgres from parsing SQL DATE (OID 1082) into local-midnight
 * JS Date objects, keeping YYYY-MM-DD calendar dates invariant across server timezones.
 */
export function configurePgDateParser(): void {
  if (!pgDateParserConfigured) {
    pg.types.setTypeParser(PG_DATE_OID, (val: string) => val);
    pgDateParserConfigured = true;
  }
}

export function buildPgSslConfig(env: AppEnv): tls.ConnectionOptions | undefined {
  if (env.NODE_ENV === 'production' && !env.PG_SSL) {
    throw new Error('PG_SSL=true is required for production PostgreSQL connections');
  }
  if (!env.PG_SSL) {
    return undefined;
  }

  let ca: string | undefined;
  if (env.PG_CA_CERT_PATH) {
    if (!fs.existsSync(env.PG_CA_CERT_PATH)) {
      throw new Error(`Invalid PG_CA_CERT_PATH: file not found at ${env.PG_CA_CERT_PATH}`);
    }
    const content = fs.readFileSync(env.PG_CA_CERT_PATH, 'utf-8').trim();
    if (!content.includes('BEGIN CERTIFICATE')) {
      throw new Error(`Invalid PG_CA_CERT_PATH: missing PEM certificate header in ${env.PG_CA_CERT_PATH}`);
    }
    ca = content;
  } else if (env.PG_CA_CERT && env.PG_CA_CERT.trim().length > 0) {
    const content = env.PG_CA_CERT.replace(/\\n/g, '\n').trim();
    if (!content.includes('BEGIN CERTIFICATE')) {
      throw new Error('Invalid PG_CA_CERT: missing PEM certificate header');
    }
    ca = content;
  }

  return {
    rejectUnauthorized: true,
    ...(ca ? { ca } : {}),
  };
}

export function createPgPool(env: AppEnv): DbPool {
  configurePgDateParser();
  const ssl = buildPgSslConfig(env);

  const pool = new Pool({
    connectionString: env.DATABASE_URL,
    max: env.PG_POOL_MAX,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000,
    ssl,
  });

  return {
    query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<QueryResult<T>> {
      return pool.query(text, params) as unknown as Promise<QueryResult<T>>;
    },
    async connect(): Promise<DbClient> {
      const client = await pool.connect();
      return {
        query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<QueryResult<T>> {
          return client.query(text, params) as unknown as Promise<QueryResult<T>>;
        },
        release() {
          client.release();
        },
      };
    },
    end() {
      return pool.end();
    },
  };
}
