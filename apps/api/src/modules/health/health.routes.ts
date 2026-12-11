import { Router } from 'express';
import { ok, fail } from '../../common/response';
import type { PrismaClient } from '../../generated/prisma/client';

/**
 * Two probes, because they answer different questions:
 *  - /health  (liveness): "is the process up?" Never touches the database, so a database outage
 *    does not make the platform restart a perfectly healthy server in a loop.
 *  - /health/ready (readiness): "can it serve traffic?" Checks the database, so a deploy only
 *    switches over once the new version can really reach Postgres.
 */
export function createHealthRouter(prisma: PrismaClient): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json(ok({ status: 'ok', uptimeSeconds: Math.round(process.uptime()) }, 'Healthy'));
  });

  router.get('/health/ready', async (_req, res) => {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        prisma.$queryRaw`SELECT 1`,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), 3000);
        }),
      ]);
      res.json(ok({ status: 'ready', database: 'up' }, 'Ready'));
    } catch {
      res.status(503).json(fail('NOT_READY', 'Database is not reachable'));
    } finally {
      clearTimeout(timer); // otherwise every probe leaves a timer running for 3 seconds
    }
  });

  return router;
}
