import request from 'supertest';
import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';

const app = createApp(loadEnv({ NODE_ENV: 'test' }));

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
});

describe('loadEnv', () => {
  it('throws a readable error for an invalid PORT', () => {
    expect(() => loadEnv({ PORT: 'abc' })).toThrow(/Invalid environment configuration/);
  });
});
