import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import { createPrismaClient, type PrismaClient } from '../src/db/client';
import { testEnv } from './helpers/app';
import { getTestDatabaseUrl } from './setup/test-env';

const db = createPrismaClient(getTestDatabaseUrl());
afterAll(() => db.$disconnect());

describe('production configuration', () => {
  const good = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://u:p@db.example.com/app',
    JWT_ACCESS_SECRET: 'q8Zr3vLx9TnKc2WmP7sYdA4hBj6GfEu1',
    FRONTEND_ORIGIN: 'https://app.example.com',
    API_PUBLIC_URL: 'https://api.example.com',
    TRUST_PROXY: 'true',
  };

  it('accepts a correct production setup', () => {
    expect(() => loadEnv(good)).not.toThrow();
  });

  it.each([
    ['an http frontend origin', { FRONTEND_ORIGIN: 'http://app.example.com' }, 'FRONTEND_ORIGIN'],
    [
      'a localhost frontend origin',
      { FRONTEND_ORIGIN: 'http://localhost:3000' },
      'FRONTEND_ORIGIN',
    ],
    ['an http API URL', { API_PUBLIC_URL: 'http://api.example.com' }, 'API_PUBLIC_URL'],
    ['the default API URL', { API_PUBLIC_URL: undefined }, 'API_PUBLIC_URL'],
    ['no trusted proxy', { TRUST_PROXY: 'false' }, 'TRUST_PROXY'],
    [
      'a placeholder secret',
      { JWT_ACCESS_SECRET: 'change-me-change-me-change-me-change-me' },
      'JWT_ACCESS_SECRET',
    ],
    [
      'a repetitive secret',
      { JWT_ACCESS_SECRET: 'abababababababababababababababab' },
      'JWT_ACCESS_SECRET',
    ],
  ])('refuses to start with %s', (_label, override, mentioned) => {
    expect(() => loadEnv({ ...good, ...override } as NodeJS.ProcessEnv)).toThrow(mentioned);
  });

  it('does not apply these rules in development or test', () => {
    expect(() =>
      loadEnv({
        ...good,
        NODE_ENV: 'development',
        FRONTEND_ORIGIN: 'http://localhost:3000',
        TRUST_PROXY: 'false',
      }),
    ).not.toThrow();
  });

  it('a random secret is never mistaken for a placeholder', () => {
    for (let i = 0; i < 200; i++) {
      const secret = randomBytes(24).toString('base64');
      expect(() => loadEnv({ ...good, JWT_ACCESS_SECRET: secret })).not.toThrow();
    }
  });
});

describe('health probes', () => {
  const app = createApp(testEnv(), { prisma: db });

  it('liveness does not need the database', async () => {
    const broken = {
      $queryRaw: () => Promise.reject(new Error('db down')),
    } as unknown as PrismaClient;
    const res = await request(createApp(testEnv(), { prisma: broken })).get('/api/v1/health');
    expect(res.status).toBe(200);
  });

  it('readiness is 200 with a working database', async () => {
    const res = await request(app).get('/api/v1/health/ready');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ status: 'ready', database: 'up' });
  });

  it('readiness is 503 when the database is unreachable, without leaking why', async () => {
    const broken = {
      $queryRaw: () => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.5:5432')),
    } as unknown as PrismaClient;
    const res = await request(createApp(testEnv(), { prisma: broken })).get('/api/v1/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('NOT_READY');
    expect(JSON.stringify(res.body)).not.toContain('10.0.0.5');
  });
});

describe('response headers', () => {
  const app = createApp(testEnv(), { prisma: db });

  it('gives every request its own id and ignores one sent by the client', async () => {
    const a = await request(app).get('/api/v1/health').set('X-Request-Id', 'attacker-chosen');
    const b = await request(app).get('/api/v1/health');
    expect(a.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.headers['x-request-id']).not.toBe('attacker-chosen');
    expect(a.headers['x-request-id']).not.toBe(b.headers['x-request-id']);
  });

  it('forbids caching of API responses, including errors', async () => {
    expect((await request(app).get('/api/v1/health')).headers['cache-control']).toBe('no-store');
    expect((await request(app).get('/api/v1/workspaces')).headers['cache-control']).toBe(
      'no-store',
    );
    expect((await request(app).get('/api/v1/nope')).headers['cache-control']).toBe('no-store');
  });

  it('keeps the security headers from helmet', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['strict-transport-security']).toBeDefined();
  });
});

describe('general rate limit', () => {
  const app = createApp(testEnv({ API_RATE_LIMIT_MAX: '3' }), { prisma: db });

  it('blocks a client that sends too many requests, but never the health probes', async () => {
    for (let i = 0; i < 3; i++)
      expect((await request(app).get('/api/v1/workspaces')).status).toBe(401);
    const blocked = await request(app).get('/api/v1/workspaces');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    for (let i = 0; i < 6; i++) expect((await request(app).get('/api/v1/health')).status).toBe(200);
    expect((await request(app).get('/api/v1/health/ready')).status).toBe(200);
  });

  it('never throttles GitHub webhook deliveries', async () => {
    for (let i = 0; i < 8; i++) {
      const res = await request(app)
        .post('/api/v1/webhooks/github/00000000-0000-4000-8000-000000000000')
        .set('Content-Type', 'application/json')
        .send('{}');
      expect(res.status).not.toBe(429);
    }
  });
});
