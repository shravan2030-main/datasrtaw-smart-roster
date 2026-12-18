import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DbClient, DbPool, Queryable } from './types';

const MIGRATION_LOCK_KEY = 'datastraw_schema_migrations';

export function resolveMigrationsDir(): string {
  const candidates = [
    path.resolve(process.cwd(), 'supabase', 'migrations'),
    path.resolve(process.cwd(), '..', 'supabase', 'migrations'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  throw new Error('Could not locate supabase/migrations directory');
}

function isPool(db: DbPool | Queryable): db is DbPool {
  return typeof (db as DbPool).connect === 'function';
}

export async function runMigrations(
  db: DbPool | Queryable,
  dirOverride?: string,
): Promise<string[]> {
  const dir = dirOverride ?? resolveMigrationsDir();
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  const pooledClient: DbClient | null = isPool(db) ? await db.connect() : null;
  const client: Queryable = pooledClient ?? db;
  let lockHeld = false;

  try {
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [MIGRATION_LOCK_KEY]);
    lockHeld = true;

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id TEXT PRIMARY KEY,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const appliedRes = await client.query<{ id: string; checksum: string }>(
      'SELECT id, checksum FROM schema_migrations',
    );
    const appliedMap = new Map(appliedRes.rows.map((r) => [r.id, r.checksum]));
    const newlyApplied: string[] = [];

    for (const file of files) {
      const sql = fs.readFileSync(path.join(dir, file), 'utf-8');
      const checksum = crypto.createHash('sha256').update(sql).digest('hex');

      const existingChecksum = appliedMap.get(file);
      if (existingChecksum !== undefined) {
        if (existingChecksum !== checksum) {
          throw new Error(
            `Migration checksum mismatch for '${file}': file content changed after application`,
          );
        }
        continue;
      }

      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (id, checksum) VALUES ($1, $2)', [
          file,
          checksum,
        ]);
        await client.query('COMMIT');
        newlyApplied.push(file);
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Ignore rollback failure on broken connection
        }
        throw new Error(
          `Migration '${file}' failed and was rolled back: ${(err as Error).message}`,
        );
      }
    }

    return newlyApplied;
  } finally {
    if (lockHeld) {
      try {
        await client.query('SELECT pg_advisory_unlock(hashtext($1))', [MIGRATION_LOCK_KEY]);
      } catch {
        // Ignore unlock error if connection dropped
      }
    }
    if (pooledClient) {
      pooledClient.release();
    }
  }
}
