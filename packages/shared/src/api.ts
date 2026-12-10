import type { z } from 'zod';

/** Response envelope used by every API endpoint. Mirrors apps/api/src/common/response.ts. */
export interface ApiSuccess<T> {
  success: true;
  message: string;
  data: T;
}

export interface ApiError {
  success: false;
  message: string;
  error: { code: string; fields?: Record<string, string> };
}

export type ApiResponse<T> = ApiSuccess<T> | ApiError;

/** The only user fields the API ever exposes. */
export interface UserDto {
  id: string;
  email: string;
  name: string;
}

/** Body of register / login / refresh responses. The refresh token is NOT here (cookie only). */
export interface SessionData {
  user: UserDto;
  accessToken: string;
}

/** Flattens a Zod error into `{ fieldName: firstMessage }` for showing under form inputs. */
export function toFieldErrors(error: z.ZodError): Record<string, string> {
  const result: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join('.') || '_form';
    if (!(key in result)) result[key] = issue.message;
  }
  return result;
}
