import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { notFound } from '../../common/errors';
import { ok } from '../../common/response';
import type { Env } from '../../config/env';
import { authenticate } from '../auth/auth.middleware';
import type { NotificationService } from './notification.service';

const uuid = z.uuid();

/** Mounted at /api/v1. Notifications belong to the signed-in user only; there are no ids to guess. */
export function createNotificationRouter(deps: {
  env: Env;
  notifications: NotificationService;
}): Router {
  const { notifications } = deps;
  const auth = authenticate(deps.env);
  const router = Router();

  const list: RequestHandler = async (req, res) => {
    res.json(ok(await notifications.list(req.user!.id)));
  };
  const read: RequestHandler = async (req, res) => {
    const id = uuid.safeParse(req.params.id);
    if (!id.success) throw notFound('Notification not found');
    await notifications.markRead(req.user!.id, id.data);
    res.json(ok(null, 'Marked as read'));
  };
  const readAll: RequestHandler = async (req, res) => {
    const count = await notifications.markAllRead(req.user!.id);
    res.json(ok({ updated: count }, 'All marked as read'));
  };

  router.get('/notifications', auth, list);
  router.post('/notifications/read-all', auth, readAll);
  router.post('/notifications/:id/read', auth, read);
  return router;
}
