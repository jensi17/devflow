import { Router } from 'express';
import { ok } from '../../common/response';

export const healthRouter = Router();

healthRouter.get('/health', (_req, res) => {
  res.json(ok({ status: 'ok', uptimeSeconds: Math.round(process.uptime()) }, 'Healthy'));
});
