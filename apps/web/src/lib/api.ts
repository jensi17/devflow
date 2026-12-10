import type { ApiResponse } from '@devflow/shared';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

/** Thrown for any failed API call, carrying the stable error code from the server envelope. */
export class ApiRequestError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

export async function apiPost<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include', // refresh token travels in an httpOnly cookie (Phase 2)
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiRequestError('Cannot reach the server. Is the API running?', 'NETWORK_ERROR');
  }

  let payload: ApiResponse<T> | null = null;
  try {
    payload = (await res.json()) as ApiResponse<T>;
  } catch {
    // Non-JSON body: fall through to the generic error below.
  }

  if (payload?.success) return payload.data;
  throw new ApiRequestError(
    payload && !payload.success ? payload.message : 'Unexpected server response',
    payload && !payload.success ? payload.error.code : 'BAD_RESPONSE',
  );
}
