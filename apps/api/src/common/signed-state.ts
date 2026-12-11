import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * A tamper-proof, expiring blob for the OAuth `state` parameter.
 *
 * Why it exists: GitHub redirects the browser back to us with `?code=...&state=...`. Without a
 * check, an attacker could trick a logged-in user into completing the attacker's OAuth flow
 * (login CSRF) and attach the attacker's GitHub account to the victim. The `state` we issue is
 * signed with a server secret, carries the user id and an expiry, and its nonce must also match
 * a cookie set in the same browser, so a copied link is useless in another browser.
 */
export interface StatePayload {
  /** DevFlow user id. */
  u: string;
  /** Random nonce, also stored in a cookie. */
  n: string;
  /** Expiry, ms since epoch. */
  e: number;
}

const sign = (body: string, secret: string) =>
  createHmac('sha256', `github-oauth-state:${secret}`).update(body).digest('base64url');

export function newNonce(): string {
  return randomBytes(16).toString('base64url');
}

export function signState(payload: StatePayload, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${sign(body, secret)}`;
}

/** Returns the payload only if the signature is valid and it has not expired; otherwise null. */
export function verifyState(
  state: unknown,
  secret: string,
  now: number = Date.now(),
): StatePayload | null {
  if (typeof state !== 'string') return null;
  const [body, sig] = state.split('.');
  if (!body || !sig) return null;
  const expected = Buffer.from(sign(body, secret));
  const given = Buffer.from(sig);
  // Constant-time compare so response timing cannot be used to guess a valid signature.
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as StatePayload;
    if (typeof p.u !== 'string' || typeof p.n !== 'string' || typeof p.e !== 'number') return null;
    return p.e > now ? p : null;
  } catch {
    return null;
  }
}
