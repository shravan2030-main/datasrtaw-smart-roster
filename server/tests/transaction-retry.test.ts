import { describe, expect, it, vi } from 'vitest';
import type { DbClient, DbPool } from '../src/db/types';
import { withTransaction } from '../src/db/transaction';

function makeMockPool(queriesFn: () => Promise<unknown>): DbPool {
  const client: DbClient = {
    query: vi.fn(async (sql: string) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
        return { rows: [], rowCount: 0 };
      }
      return await queriesFn();
    }) as unknown as DbClient['query'],
    release: vi.fn(),
  };

  return {
    query: vi.fn(async () => ({ rows: [], rowCount: 0 })) as unknown as DbPool['query'],
    connect: vi.fn(async () => client),
    end: vi.fn(async () => {}),
  };
}

describe('withTransaction bounded retry on transient PostgreSQL lock codes', () => {
  it('retries transient 40P01 deadlock errors and succeeds on subsequent attempt', async () => {
    let calls = 0;
    const pool = makeMockPool(async () => {
      calls++;
      if (calls === 1) {
        const err = new Error('deadlock detected') as Error & { code?: string };
        err.code = '40P01';
        throw err;
      }
      return { rows: [{ ok: true }], rowCount: 1 };
    });

    const result = await withTransaction(pool, async (c) => {
      const r = await c.query('SELECT 1');
      return r.rows[0];
    });
    expect(result).toEqual({ ok: true });
    expect(calls).toBe(2);
  });

  it('aborts after maxTransientRetries on persistent 40001 serialization failures', async () => {
    let calls = 0;
    const pool = makeMockPool(async () => {
      calls++;
      const err = new Error('could not serialize access') as Error & { code?: string };
      err.code = '40001';
      throw err;
    });

    await expect(
      withTransaction(
        pool,
        async (c) => {
          await c.query('SELECT 1');
        },
        2,
      ),
    ).rejects.toThrow(/serialize/i);
    expect(calls).toBe(3); // initial attempt + 2 retries
  });

  it('does not retry non-transient constraint errors like 23505', async () => {
    let calls = 0;
    const pool = makeMockPool(async () => {
      calls++;
      const err = new Error('duplicate key') as Error & { code?: string };
      err.code = '23505';
      throw err;
    });

    await expect(
      withTransaction(pool, async (c) => {
        await c.query('INSERT ...');
      }),
    ).rejects.toThrow(/duplicate key/);
    expect(calls).toBe(1);
  });
});
