import type { Redis } from './redis';

/** A small cache for derived data that is cheap to recompute and fine to be a minute stale. */
export interface Cache {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, ttlSeconds: number): Promise<void>;
}

/**
 * Redis when configured and healthy, otherwise this process's memory. Reads and writes never
 * throw: a cache problem must never break the request, the caller just recomputes.
 */
export class FallbackCache implements Cache {
  private readonly memory = new Map<string, { value: string; expiresAt: number }>();
  private static readonly MAX_ENTRIES = 500;

  constructor(private readonly redis: Redis | null) {}

  async get<T>(key: string): Promise<T | null> {
    if (this.redis?.available) {
      try {
        const raw = await this.redis.command(['GET', key]);
        return typeof raw === 'string' ? (JSON.parse(raw) as T) : null;
      } catch {
        // fall through to memory
      }
    }
    const hit = this.memory.get(key);
    if (!hit) return null;
    if (hit.expiresAt <= Date.now()) {
      this.memory.delete(key);
      return null;
    }
    return JSON.parse(hit.value) as T;
  }

  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    const json = JSON.stringify(value);
    if (this.redis?.available) {
      try {
        await this.redis.command(['SET', key, json, 'EX', ttlSeconds]);
        return;
      } catch {
        // fall through to memory
      }
    }
    if (this.memory.size >= FallbackCache.MAX_ENTRIES) {
      // Drop the oldest entry (Map keeps insertion order) so memory cannot grow without bound.
      const oldest = this.memory.keys().next().value;
      if (oldest !== undefined) this.memory.delete(oldest);
    }
    this.memory.set(key, { value: json, expiresAt: Date.now() + ttlSeconds * 1000 });
  }
}
