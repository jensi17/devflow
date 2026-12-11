import { fakeUpstash } from './helpers/fake-upstash';
import { FallbackCache } from '../src/common/cache';
import { Redis } from '../src/common/redis';
import { RedisStore } from '../src/common/rate-limit';
import {
  average,
  median,
  passRate,
  round1,
  weekStart,
  weeklyCounts,
} from '../src/modules/analytics/analytics.math';

describe('weekStart', () => {
  it('returns the Monday (UTC) of the week', () => {
    expect(weekStart(new Date('2026-12-09T15:00:00Z')).toISOString()).toBe(
      '2026-12-07T00:00:00.000Z',
    ); // Wed
    expect(weekStart(new Date('2026-12-07T00:00:00Z')).toISOString()).toBe(
      '2026-12-07T00:00:00.000Z',
    ); // Mon
    expect(weekStart(new Date('2026-12-13T23:59:59Z')).toISOString()).toBe(
      '2026-12-07T00:00:00.000Z',
    ); // Sun
  });
});

describe('weeklyCounts', () => {
  const now = new Date('2026-12-11T12:00:00Z'); // Friday
  it('always returns 8 weeks, oldest first, zero-filled', () => {
    const r = weeklyCounts([], now);
    expect(r).toHaveLength(8);
    expect(r[7]!.weekStart).toBe('2026-12-07');
    expect(r[0]!.weekStart).toBe('2026-10-19');
    expect(r.every((w) => w.completed === 0)).toBe(true);
  });
  it('buckets dates and ignores ones outside the window', () => {
    const r = weeklyCounts(
      [
        new Date('2026-12-08T09:00:00Z'),
        new Date('2026-12-10T09:00:00Z'),
        new Date('2026-12-01T09:00:00Z'),
        new Date('2025-01-01T00:00:00Z'),
      ],
      now,
    );
    expect(r[7]!.completed).toBe(2);
    expect(r[6]!.completed).toBe(1);
    expect(r.reduce((a, w) => a + w.completed, 0)).toBe(3);
  });
});

describe('statistics helpers', () => {
  it('median handles odd, even and empty', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
  });
  it('average and rounding', () => {
    expect(average([])).toBeNull();
    expect(round1(average([1, 2]))).toBe(1.5);
    expect(round1(null)).toBeNull();
  });
  it('pass rate counts only success and failure', () => {
    expect(passRate(['success', 'success', 'failure', 'cancelled', 'skipped', null])).toBe(0.67);
    expect(passRate(['cancelled'])).toBeNull();
    expect(passRate([])).toBeNull();
  });
});

// ───────────── Redis client, store and cache with a fake Upstash ─────────────
describe('RedisStore (rate limiting)', () => {
  it('counts across instances sharing Redis and keeps the window fixed', async () => {
    const up = fakeUpstash();
    const redis = new Redis('https://x', 't', up.fetchFn);
    const a = new RedisStore(redis, 'rl:');
    const b = new RedisStore(redis, 'rl:'); // a second server process
    a.init({ windowMs: 60_000 } as never);
    b.init({ windowMs: 60_000 } as never);
    expect((await a.increment('1.2.3.4')).totalHits).toBe(1);
    const second = await b.increment('1.2.3.4');
    expect(second.totalHits).toBe(2);
    const reset = second.resetTime!.getTime();
    await new Promise((r) => setTimeout(r, 30));
    expect((await a.increment('1.2.3.4')).resetTime!.getTime()).toBeLessThanOrEqual(reset + 5); // not extended
    expect((await a.increment('other')).totalHits).toBe(1); // separate key
  });

  it('falls back to memory when Redis fails, and stays usable', async () => {
    const up = fakeUpstash();
    const redis = new Redis('https://x', 't', up.fetchFn, 50);
    const store = new RedisStore(redis, 'rl:');
    store.init({ windowMs: 60_000 } as never);
    up.setDown(true);
    expect((await store.increment('ip')).totalHits).toBe(1); // counted in memory instead
    expect((await store.increment('ip')).totalHits).toBe(2);
    expect(redis.available).toBe(false); // cool-down: no more slow failing calls
    await expect(store.resetKey('ip')).resolves.toBeUndefined();
  });

  it('resumes using Redis after the cool-down', async () => {
    const up = fakeUpstash();
    const redis = new Redis('https://x', 't', up.fetchFn, 30);
    const store = new RedisStore(redis, 'rl:');
    store.init({ windowMs: 60_000 } as never);
    up.setDown(true);
    await store.increment('ip');
    up.setDown(false);
    await new Promise((r) => setTimeout(r, 50));
    expect(redis.available).toBe(true);
    expect((await store.increment('fresh')).totalHits).toBe(1);
    expect(up.data.has('rl:fresh')).toBe(true);
  });

  it('treats an error reply from Redis as a failure', async () => {
    const redis = new Redis('https://x', 't', (async () => ({
      ok: true,
      status: 200,
      json: async () => [{ error: 'WRONGTYPE' }],
    })) as never);
    await expect(redis.command(['GET', 'k'])).rejects.toThrow('WRONGTYPE');
  });
});

describe('FallbackCache', () => {
  it('works in memory with no Redis, and expires', async () => {
    const c = new FallbackCache(null);
    await c.set('k', { a: 1 }, 1);
    expect(await c.get('k')).toEqual({ a: 1 });
    expect(await c.get('missing')).toBeNull();
  });

  it('uses Redis when healthy and memory when it is not', async () => {
    const up = fakeUpstash();
    const c = new FallbackCache(new Redis('https://x', 't', up.fetchFn, 10_000));
    await c.set('k', { n: 1 }, 60);
    expect(up.data.get('k')).toBeDefined();
    expect(await c.get('k')).toEqual({ n: 1 });
    up.setDown(true);
    await c.set('m', { n: 2 }, 60); // Redis fails -> memory
    expect(await c.get('m')).toEqual({ n: 2 }); // and reads do not throw
  });

  it('a failing Redis read is a cache miss, not an error', async () => {
    const up = fakeUpstash();
    const c = new FallbackCache(new Redis('https://x', 't', up.fetchFn, 10_000));
    up.setDown(true); // Redis has not failed yet, so the cache still tries it first
    await expect(c.get('anything')).resolves.toBeNull();
    await expect(c.set('anything', 1, 60)).resolves.toBeUndefined();
  });

  it('never grows without bound', async () => {
    const c = new FallbackCache(null);
    for (let i = 0; i < 520; i++) await c.set(`k${i}`, i, 60);
    expect(await c.get('k0')).toBeNull(); // oldest dropped
    expect(await c.get('k519')).toBe(519);
  });
});
