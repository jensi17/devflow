import { Router } from 'express';
import { loginSchema, registerSchema } from '@devflow/shared';
import type { Redis } from '../../common/redis';
import { createAuthLimiters } from '../../common/rate-limit';
import { validateBody } from '../../common/validate';
import type { Env } from '../../config/env';
import type { PrismaClient } from '../../generated/prisma/client';
import { AuthController } from './auth.controller';
import { authenticate, requireClientHeader } from './auth.middleware';
import { AuthRepository } from './auth.repository';
import { AuthService } from './auth.service';

export function createAuthRouter(deps: {
  prisma: PrismaClient;
  env: Env;
  redis?: Redis | null;
}): Router {
  const { prisma, env } = deps;
  const controller = new AuthController(new AuthService(new AuthRepository(prisma), env), env);
  const limits = createAuthLimiters(env, deps.redis);
  const router = Router();

  router.post('/register', limits.credentials, validateBody(registerSchema), controller.register);
  router.post('/login', limits.credentials, validateBody(loginSchema), controller.login);
  router.post('/refresh', limits.refresh, requireClientHeader, controller.refresh);
  router.post('/logout', requireClientHeader, controller.logout);
  router.get('/me', authenticate(env), controller.me);

  return router;
}
