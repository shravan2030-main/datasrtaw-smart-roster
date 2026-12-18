import type { DbClient, DbPool } from './types';

const TRANSIENT_PG_CODES = new Set(['40001', '40P01']);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function withTransaction<T>(
  pool: DbPool,
  fn: (client: DbClient) => Promise<T>,
  maxTransientRetries = 2,
): Promise<T> {
  let attempt = 0;

  while (true) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback errors if connection already broken
      }
      const pgCode = (err as { code?: string } | null)?.code;
      if (pgCode && TRANSIENT_PG_CODES.has(pgCode) && attempt < maxTransientRetries) {
        attempt++;
        const backoffMs = 25 * attempt + Math.floor(Math.random() * 25);
        await sleep(backoffMs);
        continue;
      }
      throw err;
    } finally {
      client.release();
    }
  }
}

export async function acquirePeriodLock(client: DbClient, lockKey: string): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [lockKey]);
}
