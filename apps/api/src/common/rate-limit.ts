import type { RequestHandler } from 'express';
import {
  MemoryStore,
  rateLimit,
  type ClientRateLimitInfo,
  type Options,
  type Store,
} from 'express-rate-limit';
import type { Env } from '../config/env';
import type { Redis } from './redis';
import { fail } from './response';

const WINDOW_MS = 15 * 60 * 1000;

/**
 * Counts hits in Redis so the limit is shared by every server instance and survives restarts.
 * If Redis is missing or fails, that hit is counted in memory instead (per process): a weaker
 * limit is better than no limit, and better than failing logins because Redis is down.
 */
export class RedisStore implements Store {
  readonly localKeys = false;
  private windowMs = WINDOW_MS;
  private readonly memory = new MemoryStore();

  constructor(
    private readonly redis: Redis,
    private readonly keyPrefix: string,
  ) {}

  init(options: Options): void {
    this.windowMs = options.windowMs;
    this.memory.init(options);
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    const k = `${this.keyPrefix}${key}`;
    try {
      // INCR creates the key at 1. PEXPIRE ... NX sets the window only if none is set yet, so
      // later hits do not extend it. PTTL then tells us when the window ends.
      const [hits, , ttl] = await this.redis.pipeline([
        ['INCR', k],
        ['PEXPIRE', k, this.windowMs, 'NX'],
        ['PTTL', k],
      ]);
      const ms = typeof ttl === 'number' && ttl > 0 ? ttl : this.windowMs;
      return { totalHits: Number(hits), resetTime: new Date(Date.now() + ms) };
    } catch {
      return this.memory.increment(key);
    }
  }

  async decrement(key: string): Promise<void> {
    try {
      await this.redis.command(['DECR', `${this.keyPrefix}${key}`]);
    } catch {
      await this.memory.decrement(key);
    }
  }

  async resetKey(key: string): Promise<void> {
    try {
      await this.redis.command(['DEL', `${this.keyPrefix}${key}`]);
    } catch {
      // The memory copy below is all we can reset now.
    }
    await this.memory.resetKey(key);
  }
}

function limiter(limit: number, store?: Store): RequestHandler {
  return rateLimit({
    windowMs: WINDOW_MS,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    store,
    handler: (_req, res) => {
      res.status(429).json(fail('RATE_LIMITED', 'Too many attempts. Try again later.'));
    },
  });
}

/**
 * A broad per-IP limit over the API. It does not replace the strict auth limiters; it stops one
 * client from hammering every other endpoint. It is mounted AFTER the health probes and the
 * GitHub webhook route in app.ts, so neither is ever throttled (order matters there).
 */
export function createGeneralLimiter(env: Env, redis: Redis | null = null): RequestHandler {
  return limiter(
    env.API_RATE_LIMIT_MAX,
    redis ? new RedisStore(redis, 'devflow:rl:general:') : undefined,
  );
}

/** Redis-backed when Upstash is configured, in-memory otherwise. */
export function createAuthLimiters(
  env: Env,
  redis: Redis | null = null,
): { credentials: RequestHandler; refresh: RequestHandler } {
  const store = (name: string) =>
    redis ? new RedisStore(redis, `devflow:rl:${name}:`) : undefined;
  return {
    credentials: limiter(env.AUTH_RATE_LIMIT_MAX, store('credentials')), // login + register
    refresh: limiter(env.AUTH_RATE_LIMIT_MAX * 3, store('refresh')),
  };
}
