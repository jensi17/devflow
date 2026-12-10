import type { RequestHandler } from 'express';
import type { z } from 'zod';
import { toFieldErrors } from '@devflow/shared';
import { AppError } from './errors';

/**
 * Validates and REPLACES req.body with the parsed result, so handlers only ever see
 * trimmed/normalised, schema-conforming data (unknown keys are dropped by Zod objects).
 */
export function validateBody<S extends z.ZodType>(schema: S): RequestHandler {
  return (req, _res, next) => {
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input', toFieldErrors(parsed.error));
    }
    req.body = parsed.data;
    next();
  };
}
