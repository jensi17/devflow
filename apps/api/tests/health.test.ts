import request from 'supertest';
import { loadEnv } from '../src/config/env';
import { buildTestApp } from './helpers/app';

const { app, prisma } = buildTestApp();

afterAll(async () => {
  await prisma.$disconnect();
});

describe('GET /api/v1/health', () => {
  it('returns 200 with the standard success shape', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('ok');
  });

  it('returns the standard error shape for unknown routes', async () => {
    const res = await request(app).get('/api/v1/nope');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      success: false,
      message: 'Route not found',
      error: { code: 'NOT_FOUND' },
    });
  });

  it('rejects request bodies over the size limit', async () => {
    const big = { data: 'x'.repeat(200 * 1024) };
    const res = await request(app).post('/api/v1/health').send(big);
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('sends security headers', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('loadEnv', () => {
  const valid = {
    DATABASE_URL: 'postgresql://u:p@localhost:5433/db',
    JWT_ACCESS_SECRET: 'x'.repeat(32),
  };

  it('throws a readable error for an invalid PORT', () => {
    expect(() => loadEnv({ ...valid, PORT: 'abc' })).toThrow(/Invalid environment configuration/);
  });

  it('rejects a JWT secret shorter than 32 characters without echoing it', () => {
    const weak = 'short-secret';
    expect(() => loadEnv({ ...valid, JWT_ACCESS_SECRET: weak })).toThrow(/JWT_ACCESS_SECRET/);
    try {
      loadEnv({ ...valid, JWT_ACCESS_SECRET: weak });
    } catch (err) {
      expect((err as Error).message).not.toContain(weak);
    }
  });

  it('requires DATABASE_URL', () => {
    expect(() => loadEnv({ JWT_ACCESS_SECRET: valid.JWT_ACCESS_SECRET })).toThrow(/DATABASE_URL/);
  });
});
