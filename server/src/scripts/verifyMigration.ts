import { loadEnv } from '../config/env';
import { createPgPool } from '../db/pool';
import { verifyDatabaseIntegrity } from './verifyDatabase';

const env = loadEnv();
const db = createPgPool(env);

try {
  const report = await verifyDatabaseIntegrity(db);
  console.log(JSON.stringify(report, null, 2));
  if (!report.passed) {
    process.exitCode = 1;
  }
} finally {
  await db.end();
}
