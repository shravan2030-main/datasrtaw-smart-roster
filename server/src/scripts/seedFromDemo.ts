import fs from 'node:fs';
import { loadEnv } from '../config/env';
import { runMigrations } from '../db/migrate';
import { createPgPool } from '../db/pool';
import type { RosterDatabaseState } from '../../../src/types/roster';
import { seedDatabaseFromState } from './seedDataLoader';
import { verifyDatabaseIntegrity } from './verifyDatabase';

const env = loadEnv();
const db = createPgPool(env);
const snapshotPath = process.argv[2];

try {
  await runMigrations(db);
  const state = snapshotPath
    ? (JSON.parse(fs.readFileSync(snapshotPath, 'utf-8')) as RosterDatabaseState)
    : undefined;
  const seeded = await seedDatabaseFromState(db, state);
  const report = await verifyDatabaseIntegrity(db);
  console.log('Seeded roster period:', seeded.rosterPeriodId);
  console.log('Verification report:', JSON.stringify(report, null, 2));
  if (!report.passed) {
    process.exitCode = 1;
  }
} finally {
  await db.end();
}
