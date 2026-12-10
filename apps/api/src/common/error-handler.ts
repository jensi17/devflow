import type { ErrorRequestHandler, RequestHandler } from 'express';
import { AppError, notFound } from './errors';
import { fail } from './response';
import { logger } from '../config/logger';

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(notFound('Route not found'));
};

// Express recognises error middleware by its 4-argument signature, so `_next` must stay.
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.statusCode).json(fail(err.code, err.message, err.fields));
    return;
  }

  // body-parser errors (payload too large, malformed JSON) carry a 4xx status.
  const status = typeof err?.status === 'number' ? err.status : undefined;
  if (status && status >= 400 && status < 500) {
    const code = status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST';
    res.status(status).json(fail(code, status === 413 ? 'Payload too large' : 'Bad request'));
    return;
  }

  // Unknown error: log details server-side, never leak internals to the client.
  logger.error({ err }, 'Unhandled error');
  res.status(500).json(fail('INTERNAL_ERROR', 'Something went wrong'));
};
