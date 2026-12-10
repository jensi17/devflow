export interface SuccessBody<T> {
  success: true;
  message: string;
  data: T;
}

export interface ErrorBody {
  success: false;
  message: string;
  error: { code: string };
}

export const ok = <T>(data: T, message = 'OK'): SuccessBody<T> => ({
  success: true,
  message,
  data,
});

export const fail = (code: string, message: string): ErrorBody => ({
  success: false,
  message,
  error: { code },
});
