import argon2 from 'argon2';

/** Argon2id with the library defaults (memory-hard, resistant to GPU cracking). */
export function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, { type: argon2.argon2id });
}

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    // Malformed hash in the database: treat as a failed login, never crash the request.
    return false;
  }
}

let dummyHash: Promise<string> | undefined;

/**
 * Verifies against a throwaway hash. Login calls this when the email does not exist so that
 * "unknown email" and "wrong password" take about the same time (no account enumeration by timing).
 */
export async function burnPasswordCheck(plain: string): Promise<void> {
  dummyHash ??= hashPassword('devflow-timing-equalizer');
  await verifyPassword(await dummyHash, plain);
}
