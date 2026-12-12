import type { ApiResponse, SessionData } from '@devflow/shared';

// In production this is the relative path "/api/v1": the browser talks to the web app's own origin
// and Next.js proxies to the API (see next.config.ts), so the refresh cookie is first-party.
const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

/** Thrown for any failed API call, carrying the stable error code from the server envelope. */
export class ApiRequestError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number = 0,
    public readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

// ── In-memory session ───────────────────────────────────────────────────────────────────────
// The access token lives only in this variable: not in localStorage, not in a cookie. An XSS
// payload cannot read it from storage, and a page reload simply asks the refresh cookie for a new one.
let accessToken: string | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export const getAccessToken = (): string | null => accessToken;

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

async function rawRequest<T>(
  method: HttpMethod,
  path: string,
  body: unknown,
  token: string | null,
): Promise<T> {
  const headers: Record<string, string> = {
    'X-DevFlow-Client': 'web', // required by the API's CSRF check on cookie-authenticated routes
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      credentials: 'include', // sends and receives the httpOnly refresh cookie
      body: body === undefined ? undefined : JSON.stringify(body),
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
  if (payload && !payload.success) {
    throw new ApiRequestError(
      payload.message,
      payload.error.code,
      res.status,
      payload.error.fields,
    );
  }
  throw new ApiRequestError('Unexpected server response', 'BAD_RESPONSE', res.status);
}

// ── Refresh (single-flight) ─────────────────────────────────────────────────────────────────
// Refresh tokens rotate: the server invalidates the one it receives. If two refreshes with the
// same cookie ran at once, the second would look like token theft and sign the user out. So every
// caller shares one in-flight request.
let refreshInFlight: Promise<SessionData | null> | null = null;

export function refreshSession(): Promise<SessionData | null> {
  refreshInFlight ??= (async () => {
    try {
      const session = await rawRequest<SessionData>('POST', '/auth/refresh', undefined, null);
      accessToken = session.accessToken;
      return session;
    } catch {
      accessToken = null;
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

const TOKEN_PROBLEM_CODES = new Set(['TOKEN_EXPIRED', 'INVALID_TOKEN', 'UNAUTHENTICATED']);

interface RequestOptions {
  method?: HttpMethod;
  body?: unknown;
  /** Send the access token, and transparently refresh once if it has expired. */
  auth?: boolean;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, auth = false } = options;
  try {
    return await rawRequest<T>(method, path, body, auth ? accessToken : null);
  } catch (err) {
    const tokenProblem =
      auth &&
      err instanceof ApiRequestError &&
      err.status === 401 &&
      TOKEN_PROBLEM_CODES.has(err.code);
    if (!tokenProblem) throw err;

    const session = await refreshSession();
    if (!session) throw err; // refresh failed: the session is really over
    return rawRequest<T>(method, path, body, session.accessToken);
  }
}
