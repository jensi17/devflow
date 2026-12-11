import type { Express } from 'express';
import { createApp } from '../../src/app';
import { loadEnv, type Env } from '../../src/config/env';
import { createPrismaClient, type PrismaClient } from '../../src/db/client';
import { getTestDatabaseUrl } from '../setup/test-env';

/** Test-only values. The secret is long enough to pass validation but is never used outside tests. */
export function testEnv(overrides: Record<string, string> = {}): Env {
  return loadEnv({
    NODE_ENV: 'test',
    DATABASE_URL: getTestDatabaseUrl(),
    JWT_ACCESS_SECRET: 'test-only-secret-test-only-secret-test-only-secret',
    AUTH_RATE_LIMIT_MAX: '1000', // effectively off; the rate-limit test overrides this
    API_RATE_LIMIT_MAX: '1000000',
    ...overrides,
  });
}

export interface TestApp {
  app: Express;
  prisma: PrismaClient;
  env: Env;
}

export function buildTestApp(overrides: Record<string, string> = {}): TestApp {
  const env = testEnv(overrides);
  const prisma = createPrismaClient(env.DATABASE_URL);
  return { app: createApp(env, { prisma }), prisma, env };
}
