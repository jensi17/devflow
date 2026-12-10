import { execSync } from 'node:child_process';
import path from 'node:path';
import { Client } from 'pg';
import { getTestDatabaseUrl } from './test-env';

/** Runs once before all tests: ensure the test database exists and has the latest migrations. */
export default async function globalSetup(): Promise<void> {
  const testUrl = getTestDatabaseUrl();
  const dbName = new URL(testUrl).pathname.slice(1);

  // Connect to the maintenance database to create the test database if it is missing.
  const adminUrl = new URL(testUrl);
  adminUrl.pathname = '/postgres';
  const admin = new Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
    if (exists.rowCount === 0) {
      // Identifier cannot be parameterised; dbName comes from our own env, quote defensively.
      await admin.query(`CREATE DATABASE "${dbName.replace(/"/g, '""')}"`);
    }
  } finally {
    await admin.end();
  }

  execSync('pnpm exec prisma migrate deploy', {
    cwd: path.resolve(__dirname, '../..'),
    env: { ...process.env, DATABASE_URL: testUrl },
    stdio: 'pipe',
  });
}
