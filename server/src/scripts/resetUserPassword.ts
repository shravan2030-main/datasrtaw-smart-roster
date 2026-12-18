import { loadEnv } from '../config/env';
import { createPgPool } from '../db/pool';
import { resetUserPasswordExplicit } from './seedDataLoader';

const email = process.env.RESET_USER_EMAIL ?? '';
const newPassword = process.env.RESET_NEW_PASSWORD ?? '';
const authorizedBy = process.env.RESET_AUTHORIZED_BY ?? 'cli-administrator';
const confirmationCode = process.env.CONFIRM_PASSWORD_RESET ?? '';

if (!email || !newPassword) {
  console.error(
    'Usage: RESET_USER_EMAIL=... RESET_NEW_PASSWORD=... CONFIRM_PASSWORD_RESET=CONFIRM_PASSWORD_RESET npm run reset-password',
  );
  process.exit(1);
}

const env = loadEnv();
const db = createPgPool(env);
try {
  const result = await resetUserPasswordExplicit(db, {
    email,
    newPassword,
    authorizedBy,
    confirmationCode,
  });
  console.log('Password reset completed for user:', result.userId, result.email);
} finally {
  await db.end();
}
