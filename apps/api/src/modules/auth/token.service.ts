import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { AppError } from '../../common/errors';
import type { Env } from '../../config/env';

const ISSUER = 'devflow';

/** Short-lived, stateless JWT. Carries only the user id (`sub`); roles are loaded per request. */
export function signAccessToken(userId: string, env: Env): string {
  return jwt.sign({}, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    subject: userId,
    issuer: ISSUER,
    expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
  });
}

/** Verifies signature, issuer and expiry. Pinning the algorithm blocks "alg: none" style attacks. */
export function verifyAccessToken(token: string, env: Env): { userId: string } {
  try {
    const payload = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
      issuer: ISSUER,
    });
    if (typeof payload === 'string' || typeof payload.sub !== 'string') {
      throw new Error('Malformed token payload');
    }
    return { userId: payload.sub };
  } catch (err) {
    const expired = err instanceof jwt.TokenExpiredError;
    throw new AppError(
      401,
      expired ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN',
      expired ? 'Access token expired' : 'Invalid access token',
    );
  }
}

/**
 * Refresh tokens are opaque random strings (256 bits), not JWTs. Only the SHA-256 hash is stored,
 * so a database leak does not hand out usable tokens. A fast hash is fine here because the input
 * is high-entropy random data, unlike a password.
 */
export function generateRefreshToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashRefreshToken(token) };
}

export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
