import type { LoginInput, RegisterInput, SessionData } from '@devflow/shared';
import { apiRequest, setAccessToken } from '@/lib/api';

async function startSession(path: string, body: unknown): Promise<SessionData> {
  const session = await apiRequest<SessionData>(path, { method: 'POST', body });
  setAccessToken(session.accessToken);
  return session;
}

export const loginRequest = (input: LoginInput) => startSession('/auth/login', input);
export const registerRequest = (input: RegisterInput) => startSession('/auth/register', input);

export async function logoutRequest(): Promise<void> {
  try {
    await apiRequest<null>('/auth/logout', { method: 'POST' });
  } finally {
    // Even if the server is unreachable, forget the token locally.
    setAccessToken(null);
  }
}
