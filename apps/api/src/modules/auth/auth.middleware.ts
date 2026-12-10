import type { RequestHandler } from 'express';
import { AppError } from '../../common/errors';
import type { Env } from '../../config/env';
import { verifyAccessToken } from './token.service';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- the only way to extend Express's Request
  namespace Express {
    interface Request {
      /** Set by `authenticate`. The only trusted source of the caller's identity. */
      user?: { id: string };
    }
  }
}

/** Requires a valid `Authorization: Bearer <access token>` header. Stateless: no database call. */
export function authenticate(env: Env): RequestHandler {
  return (req, _res, next) => {
    const header = req.get('authorization');
    if (!header?.startsWith('Bearer ')) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
    }
    const { userId } = verifyAccessToken(header.slice('Bearer '.length), env);
    req.user = { id: userId };
    next();
  };
}

/**
 * CSRF defence for the cookie-authenticated endpoints (refresh, logout).
 * A custom header cannot be sent cross-origin without a CORS preflight, and our CORS policy
 * only allows the frontend origin, so a malicious site cannot trigger these requests.
 */
export const requireClientHeader: RequestHandler = (req, _res, next) => {
  if (req.get('x-devflow-client') !== 'web') {
    throw new AppError(403, 'CSRF_CHECK_FAILED', 'Missing client header');
  }
  next();
};
