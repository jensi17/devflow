import type { Express } from 'express';
import request, { type Response } from 'supertest';

/** Test-only credentials. Meets the password policy (10+ chars, upper, lower, digit). */
export const TEST_PASSWORD = 'Str0ng-Passw0rd';

export const CLIENT_HEADER = { 'X-DevFlow-Client': 'web' };

let counter = 0;
export const uniqueEmail = () => `user${Date.now()}${++counter}@test.dev`;

export function cookieValue(res: Response, name = 'devflow_rt'): string | undefined {
  const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const line = cookies.find((c) => c.startsWith(`${name}=`));
  const value = line?.split(';')[0]?.slice(name.length + 1);
  return value || undefined;
}

export function rawSetCookie(res: Response, name = 'devflow_rt'): string {
  const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  return cookies.find((c) => c.startsWith(`${name}=`)) ?? '';
}

export async function registerUser(
  app: Express,
  input: { email?: string; name?: string; password?: string } = {},
) {
  const email = input.email ?? uniqueEmail();
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ name: input.name ?? 'Test User', email, password: input.password ?? TEST_PASSWORD });
  return {
    res,
    email,
    userId: res.body?.data?.user?.id as string,
    accessToken: res.body?.data?.accessToken as string,
    refreshToken: cookieValue(res) as string,
  };
}

export const refreshWith = (app: Express, refreshToken: string) =>
  request(app)
    .post('/api/v1/auth/refresh')
    .set(CLIENT_HEADER)
    .set('Cookie', `devflow_rt=${refreshToken}`);

export const logoutWith = (app: Express, refreshToken: string) =>
  request(app)
    .post('/api/v1/auth/logout')
    .set(CLIENT_HEADER)
    .set('Cookie', `devflow_rt=${refreshToken}`);
