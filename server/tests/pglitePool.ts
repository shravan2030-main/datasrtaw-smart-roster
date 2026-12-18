import { PGlite } from '@electric-sql/pglite';
import type { DbClient, DbPool, QueryResult } from '../src/db/types';

/**
 * Real in-process PostgreSQL (WebAssembly PGlite) pool adapter for running
 * SQL migrations, constraints, transactions, and Supertest integration suites
 * without requiring a Docker daemon or external RDS instance.
 */
export async function createPglitePool(): Promise<DbPool> {
  const pg = new PGlite({
    parsers: {
      1082: (val: string) => val,
    },
  });
  await pg.waitReady;

  // Serialize pooled transactions safely on single-connection PGlite instance
  let lockQueue: Promise<void> = Promise.resolve();

  async function execQuery<T = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<T>> {
    // Multi-statement SQL scripts (like migrations) use pg.exec when no params are passed
    if ((!params || params.length === 0) && text.trim().includes(';')) {
      await pg.exec(text);
      return { rows: [], rowCount: 0 };
    }
    const res = await pg.query<T>(text, params);
    return {
      rows: res.rows,
      rowCount: res.affectedRows ?? res.rows.length,
    };
  }

  return {
    query: execQuery,
    async connect(): Promise<DbClient> {
      let releaseLock!: () => void;
      const myTurn = lockQueue;
      lockQueue = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      await myTurn;

      return {
        query: execQuery,
        release() {
          releaseLock();
        },
      };
    },
    async end(): Promise<void> {
      await pg.close();
    },
  };
}
