import type { Server as HttpServer } from 'node:http';
import jwt from 'jsonwebtoken';
import { Server, type Socket } from 'socket.io';
import { REALTIME_EVENTS, subscribeProjectSchema } from '@devflow/shared';
import type { Env } from '../../config/env';
import { logger } from '../../config/logger';
import type { PrismaClient } from '../../generated/prisma/client';
import { verifyAccessToken } from '../auth/token.service';
import { ProjectRepository } from '../projects/project.repository';
import { projectRoom, userRoom, type RealtimeBus } from './realtime.bus';

export interface SocketRuntime {
  io: Server;
  bus: RealtimeBus;
  close(): Promise<void>;
}

/**
 * Attaches Socket.IO to the HTTP server.
 *
 * - Connecting requires a valid access token (`auth.token` in the handshake), checked once. The
 *   socket is then bound to that user id for its whole life; nothing the client sends can change it.
 * - Every user is put in their own room (`user:<id>`) for notifications.
 * - Joining a project room is an explicit request that is authorised by the SAME rule as the REST
 *   API (workspace membership + project visibility), so a developer cannot listen to a project they
 *   cannot open.
 * - Access tokens are short-lived but a socket is long-lived, so the server also disconnects the
 *   socket when its token expires; the client reconnects with a freshly refreshed token.
 */
export function attachSocketServer(
  httpServer: HttpServer,
  deps: { env: Env; prisma: PrismaClient },
): SocketRuntime {
  const { env, prisma } = deps;
  const projects = new ProjectRepository(prisma);
  const io = new Server(httpServer, {
    path: '/socket.io',
    cors: { origin: env.FRONTEND_ORIGIN, credentials: true },
    // Hints are tiny; refuse anything big instead of buffering it.
    maxHttpBufferSize: 10_000,
  });

  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== 'string') throw new Error('missing token');
      socket.data.userId = verifyAccessToken(token, env).userId;
      const exp = (jwt.decode(token) as { exp?: number } | null)?.exp;
      socket.data.expiresAtMs = typeof exp === 'number' ? exp * 1000 : Date.now();
      next();
    } catch {
      next(new Error('UNAUTHENTICATED'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const userId = socket.data.userId as string;
    void socket.join(userRoom(userId));

    // Rights can change while a socket lives (removed from a project, role lowered). Cutting the
    // socket when its token expires forces a reconnect, which re-checks everything.
    const expiry = setTimeout(
      () => socket.disconnect(true),
      Math.max(0, (socket.data.expiresAtMs as number) - Date.now()),
    );
    socket.on('disconnect', () => clearTimeout(expiry));

    socket.on(
      REALTIME_EVENTS.subscribeProject,
      async (raw: unknown, ack?: (r: unknown) => void) => {
        const reply = (ok: boolean) => typeof ack === 'function' && ack({ ok });
        const parsed = subscribeProjectSchema.safeParse(raw);
        if (!parsed.success) return reply(false);
        try {
          const member = await prisma.workspaceMember.findUnique({
            where: {
              workspaceId_userId: { workspaceId: parsed.data.workspaceId, userId },
            },
            select: { role: true },
          });
          const project = member
            ? await projects.findVisible({
                workspaceId: parsed.data.workspaceId,
                projectId: parsed.data.projectId,
                userId,
                role: member.role,
              })
            : null;
          if (!project) return reply(false); // same answer whether it exists or not
          await socket.join(projectRoom(project.id));
          reply(true);
        } catch (err) {
          logger.warn({ err }, 'Project subscribe failed');
          reply(false);
        }
      },
    );

    socket.on(REALTIME_EVENTS.unsubscribeProject, (raw: unknown) => {
      const parsed = subscribeProjectSchema.safeParse(raw);
      if (parsed.success) void socket.leave(projectRoom(parsed.data.projectId));
    });
  });

  const bus: RealtimeBus = {
    taskChanged: (event) => {
      io.to(projectRoom(event.projectId)).emit(REALTIME_EVENTS.taskChanged, event);
    },
    notificationCreated: (userId, notificationId) => {
      io.to(userRoom(userId)).emit(REALTIME_EVENTS.notificationCreated, { id: notificationId });
    },
  };

  return {
    io,
    bus,
    close: () =>
      new Promise<void>((resolve) => {
        void io.close(() => resolve());
      }),
  };
}
