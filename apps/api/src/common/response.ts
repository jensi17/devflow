export interface SuccessBody<T> {
  success: true;
  message: string;
  data: T;
}

export interface ErrorBody {
  success: false;
  message: string;
  error: { code: string; fields?: Record<string, string> };
}

export const ok = <T>(data: T, message = 'OK'): SuccessBody<T> => ({
  success: true,
  message,
  data,
});

export const fail = (
  code: string,
  message: string,
  fields?: Record<string, string>,
): ErrorBody => ({
  success: false,
  message,
  error: fields ? { code, fields } : { code },
});
