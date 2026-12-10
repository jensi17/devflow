import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Env } from '../config/env';
import { fail } from './response';

const WINDOW_MS = 15 * 60 * 1000;

function limiter(limit: number): RequestHandler {
  return rateLimit({
    windowMs: WINDOW_MS,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json(fail('RATE_LIMITED', 'Too many attempts. Try again later.'));
    },
  });
}

/**
 * In-memory limiters (per process). Phase 8 swaps the store for Upstash Redis, with this
 * in-memory version kept as the fallback when Redis is unavailable.
 */
export function createAuthLimiters(env: Env): {
  credentials: RequestHandler;
  refresh: RequestHandler;
} {
  return {
    credentials: limiter(env.AUTH_RATE_LIMIT_MAX), // login + register: the brute-force targets
    refresh: limiter(env.AUTH_RATE_LIMIT_MAX * 3),
  };
}
