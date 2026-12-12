'use client';

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io, type Socket } from 'socket.io-client';
import { REALTIME_EVENTS, type TaskChangedEvent } from '@devflow/shared';
import { useAuth } from '@/components/auth/auth-provider';
import { getAccessToken, refreshSession } from '@/lib/api';
import { notificationKeys } from '@/lib/notifications';
import { projectKeys } from '@/lib/projects';

// WebSockets cannot go through the Vercel proxy, so the socket connects to the API directly. It
// authenticates with the access token (not the cookie), so being cross-origin is safe.
const SOCKET_URL =
  process.env.NEXT_PUBLIC_SOCKET_URL ??
  (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1').replace(/\/api\/v1\/?$/, '');

interface RealtimeValue {
  /** Ask the server for live task changes of a project. Returns a function that stops listening. */
  watchProject: (workspaceId: string, projectId: string) => () => void;
  connected: boolean;
}

const RealtimeContext = createContext<RealtimeValue>({
  watchProject: () => () => undefined,
  connected: false,
});

/**
 * One socket for the whole signed-in session. Messages are only hints ("this changed"); the
 * client reacts by refetching through the normal authenticated REST calls, so the socket can
 * never show data the REST API would refuse.
 */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { status, user } = useAuth();
  const queryClient = useQueryClient();
  const [connected, setConnected] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  // Projects the UI currently shows, so they can be re-joined after a reconnect.
  const watched = useRef(new Map<string, { workspaceId: string; projectId: string; n: number }>());
  const userId = user?.id ?? null;

  useEffect(() => {
    if (status !== 'authenticated') return;
    const socket = io(SOCKET_URL, {
      // A function, so every (re)connect sends the CURRENT token, not the one from first load.
      auth: (cb) => cb({ token: getAccessToken() ?? '' }),
      transports: ['websocket'],
    });
    socketRef.current = socket;

    const joinAll = () => {
      for (const w of watched.current.values()) {
        socket.emit(REALTIME_EVENTS.subscribeProject, {
          workspaceId: w.workspaceId,
          projectId: w.projectId,
        });
      }
    };
    socket.on('connect', () => {
      setConnected(true);
      joinAll();
      // Anything missed while offline: refresh once on every (re)connect.
      void queryClient.invalidateQueries({ queryKey: notificationKeys.all });
    });
    socket.on('disconnect', (reason) => {
      setConnected(false);
      // The server cuts us when the access token expires. Refresh it, then come back.
      if (reason === 'io server disconnect') void refreshSession().then(() => socket.connect());
    });
    socket.on('connect_error', () => {
      // Probably an expired token: refresh once, the next automatic retry then succeeds.
      void refreshSession();
    });
    socket.on(REALTIME_EVENTS.notificationCreated, () => {
      void queryClient.invalidateQueries({ queryKey: notificationKeys.all });
    });
    socket.on(REALTIME_EVENTS.taskChanged, (e: TaskChangedEvent) => {
      if (e.actorId && e.actorId === userId) return; // my own change is already on screen
      for (const w of watched.current.values()) {
        if (w.projectId === e.projectId) {
          // Prefix match: also refreshes that project's comments, activity and GitHub links.
          void queryClient.invalidateQueries({
            queryKey: projectKeys.tasks(w.workspaceId, w.projectId),
          });
        }
      }
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
      setConnected(false);
    };
  }, [status, userId, queryClient]);

  const value = useMemo<RealtimeValue>(
    () => ({
      connected,
      watchProject: (workspaceId, projectId) => {
        const entry = watched.current.get(projectId) ?? { workspaceId, projectId, n: 0 };
        entry.n += 1;
        watched.current.set(projectId, entry);
        const socket = socketRef.current;
        if (socket?.connected) {
          socket.emit(REALTIME_EVENTS.subscribeProject, { workspaceId, projectId });
        }
        return () => {
          const e = watched.current.get(projectId);
          if (!e) return;
          e.n -= 1;
          if (e.n <= 0) {
            watched.current.delete(projectId);
            socketRef.current?.emit(REALTIME_EVENTS.unsubscribeProject, { workspaceId, projectId });
          }
        };
      },
    }),
    [connected],
  );

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export const useRealtime = () => useContext(RealtimeContext);
