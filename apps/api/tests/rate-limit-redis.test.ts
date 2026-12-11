import request from 'supertest';
import { createApp } from '../src/app';
import { Redis } from '../src/common/redis';
import { createPrismaClient } from '../src/db/client';
import { fakeUpstash } from './helpers/fake-upstash';
import { testEnv } from './helpers/app';
import { getTestDatabaseUrl } from './setup/test-env';

const db = createPrismaClient(getTestDatabaseUrl());
afterAll(() => db.$disconnect());

const login = (app: ReturnType<typeof createApp>) =>
  request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'nobody@x.dev', password: 'wrong-password-1' });
const env = () => testEnv({ AUTH_RATE_LIMIT_MAX: '2' });

it('counts login attempts in Redis, shared by every server instance', async () => {
  const up = fakeUpstash();
  const redis = new Redis('https://x', 't', up.fetchFn);
  const one = createApp(env(), { prisma: db, redis });
  const two = createApp(env(), { prisma: db, redis }); // a second instance, same Redis

  expect((await login(one)).status).toBe(401);
  expect((await login(two)).status).toBe(401);
  const blocked = await login(one);
  expect(blocked.status).toBe(429); // the limit of 2 was reached across both instances
  expect(blocked.body.error.code).toBe('RATE_LIMITED');
  expect([...up.data.keys()].some((k) => k.startsWith('devflow:rl:credentials:'))).toBe(true);
});

it('still rate limits (in memory) when Redis is down', async () => {
  const up = fakeUpstash();
  up.setDown(true);
  const app = createApp(env(), { prisma: db, redis: new Redis('https://x', 't', up.fetchFn) });
  expect((await login(app)).status).toBe(401);
  expect((await login(app)).status).toBe(401);
  expect((await login(app)).status).toBe(429);
});

it('works with no Redis configured at all', async () => {
  const app = createApp(env(), { prisma: db, redis: null });
  await login(app);
  await login(app);
  expect((await login(app)).status).toBe(429);
});
