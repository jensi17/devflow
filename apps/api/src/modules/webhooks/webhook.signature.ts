import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Verifies GitHub's `X-Hub-Signature-256` header: `sha256=` + HMAC-SHA256(secret, rawBody).
 *
 * Two details matter:
 * 1. The HMAC is over the EXACT bytes GitHub sent. Re-serialising parsed JSON can change
 *    whitespace or key order and break the match, which is why this route uses `express.raw()`
 *    and is mounted before `express.json()`.
 * 2. The comparison is constant-time (`timingSafeEqual`). A normal `===` stops at the first
 *    differing character, so response time could leak how much of a forged signature was right.
 */
export function verifySignature(rawBody: Buffer, secret: string, header: unknown): boolean {
  if (typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  const given = Buffer.from(header.slice('sha256='.length), 'hex');
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  // timingSafeEqual throws on different lengths, so check that first (the length is not secret).
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Used by tests and the local "simulate a delivery" helper. */
export function signBody(rawBody: Buffer | string, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}
