import { loadEnv } from '../config/env';
import { runMigrations } from '../db/migrate';
import { createPgPool } from '../db/pool';

const env = loadEnv();
const db = createPgPool(env);
try {
  const applied = await runMigrations(db);
  console.log('Applied migrations:', applied);
} finally {
  await db.end();
}
