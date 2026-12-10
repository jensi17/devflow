import path from 'node:path';
import dotenv from 'dotenv';
import { defineConfig } from 'prisma/config';

// The single .env lives at the repo root (two levels above apps/api).
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    // `prisma generate` does not connect, so it must work without DATABASE_URL (fresh clone, CI).
    // Commands that do connect (migrate, db seed) fail with a clear connection error if it is empty.
    url: process.env.DATABASE_URL ?? '',
  },
});
