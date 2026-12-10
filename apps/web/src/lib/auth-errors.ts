import type { ApiRequestError } from '@/lib/api';

/** Turns an API error into a message a user can act on. */
export function describeAuthError(error: ApiRequestError): string {
  // Honest state until Phase 2 ships the auth endpoints.
  if (error.code === 'NOT_FOUND') {
    return 'The sign-in service is not available yet (auth endpoints arrive in Phase 2).';
  }
  return error.message;
}
