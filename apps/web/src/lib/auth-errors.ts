import { ApiRequestError } from '@/lib/api';

/** Turns an API error into a message a user can act on. */
export function describeAuthError(error: unknown): string {
  if (!(error instanceof ApiRequestError)) return 'Something went wrong. Please try again.';
  switch (error.code) {
    case 'RATE_LIMITED':
      return 'Too many attempts. Please wait a few minutes and try again.';
    case 'NETWORK_ERROR':
    case 'INVALID_CREDENTIALS':
    case 'EMAIL_TAKEN':
      return error.message;
    default:
      return error.status >= 500 ? 'The server had a problem. Please try again.' : error.message;
  }
}
