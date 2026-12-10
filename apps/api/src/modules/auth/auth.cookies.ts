import type { CookieOptions } from 'express';
import type { Env } from '../../config/env';

export const REFRESH_COOKIE = 'devflow_rt';

/**
 * - httpOnly: JavaScript (and therefore XSS) can never read the refresh token.
 * - path: the browser only sends it to /api/v1/auth/*, not to every API call.
 * - production: Secure, and SameSite=None because Vercel (frontend) and Render (API) are
 *   different sites. Locally both run on localhost, so Lax is enough.
 */
export function refreshCookieBase(env: Env): CookieOptions {
  const production = env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure: production,
    sameSite: production ? 'none' : 'lax',
    path: '/api/v1/auth',
  };
}

export function refreshCookieOptions(env: Env): CookieOptions {
  return { ...refreshCookieBase(env), maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000 };
}
