import type { Env } from '../config/env';
import { logger } from '../config/logger';

type Command = (string | number)[];

/**
 * A tiny client for Upstash's REST API (one HTTPS POST per call), so there is no TCP connection
 * to manage and no extra dependency. https://upstash.com/docs/redis/features/restapi
 *
 * It is deliberately fail-soft: after an error it stays "down" for a cool-down period and every
 * call during that time fails immediately, so a Redis outage costs requests nothing but a
 * fallback to memory, not a timeout each. Callers decide what the fallback is.
 */
export class Redis {
  private downUntil = 0;

  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly cooldownMs = 30_000,
    private readonly timeoutMs = 1_500,
  ) {}

  get available(): boolean {
    return Date.now() >= this.downUntil;
  }

  /** Runs several commands in one round trip. Throws if Redis is unreachable or errors. */
  async pipeline(commands: Command[]): Promise<unknown[]> {
    if (!this.available) throw new Error('Redis is in cool-down');
    try {
      const res = await this.fetchFn(`${this.url}/pipeline`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(commands),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) throw new Error(`Redis HTTP ${res.status}`);
      const items = (await res.json()) as { result?: unknown; error?: string }[];
      const failed = items.find((i) => i.error);
      if (failed) throw new Error(`Redis error: ${failed.error}`);
      return items.map((i) => i.result);
    } catch (err) {
      this.downUntil = Date.now() + this.cooldownMs;
      logger.warn(
        { reason: err instanceof Error ? err.message : 'unknown', cooldownMs: this.cooldownMs },
        'Redis unavailable, falling back to in-memory state',
      );
      throw err;
    }
  }

  async command(command: Command): Promise<unknown> {
    return (await this.pipeline([command]))[0];
  }
}

/** Returns a client when Upstash is configured, otherwise null (AWAITING CONFIG). */
export function createRedis(env: Env, fetchFn?: typeof fetch): Redis | null {
  if (!env.UPSTASH_REDIS_REST_URL || !env.UPSTASH_REDIS_REST_TOKEN) return null;
  return new Redis(
    env.UPSTASH_REDIS_REST_URL.replace(/\/$/, ''),
    env.UPSTASH_REDIS_REST_TOKEN,
    fetchFn,
  );
}
