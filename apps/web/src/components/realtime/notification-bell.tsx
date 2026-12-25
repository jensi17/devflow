'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { Bell } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  notificationKeys,
} from '@/lib/notifications';

/** Bell with an unread badge. Live updates arrive through the realtime provider (invalidation). */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: notificationKeys.all,
    queryFn: listNotifications,
    // Fallback if the socket is down (for example behind a proxy that blocks websockets).
    refetchInterval: 60_000,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: notificationKeys.all });
  const readOne = useMutation({ mutationFn: markNotificationRead, onSuccess: refresh });
  const readAll = useMutation({ mutationFn: markAllNotificationsRead, onSuccess: refresh });

  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const unread = query.data?.unreadCount ?? 0;
  const items = query.data?.notifications ?? [];

  return (
    <div ref={box} className="relative">
      <Button
        variant="outline"
        size="icon"
        className="glass relative size-11 shadow-none"
        aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Bell className="size-[18px] text-foreground" />
        {unread > 0 && (
          <span className="absolute top-[9px] right-[10px] size-2 rounded-full border-2 border-white bg-[#ff5a3c]" />
        )}
      </Button>
      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-label="Notifications"
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.17, ease: [0.22, 1, 0.36, 1] }}
            style={{ transformOrigin: 'top right' }}
            className="glass glass-solid absolute right-0 z-50 mt-2 w-96 max-w-[90vw] rounded-3xl p-2.5"
          >
            <div className="flex items-center justify-between px-2 pb-2">
              <strong className="text-[15px] font-semibold">Notifications</strong>
              <Button
                variant="ghost"
                size="sm"
                disabled={unread === 0 || readAll.isPending}
                onClick={() => readAll.mutate()}
              >
                Mark all read
              </Button>
            </div>
            {items.length === 0 ? (
              <p className="text-muted-foreground px-2 py-8 text-center text-sm">
                You are all caught up.
              </p>
            ) : (
              <ul className="max-h-96 space-y-1 overflow-auto">
                {items.map((n) => {
                  const target =
                    n.data?.projectId && n.workspaceId
                      ? `/workspaces/${n.workspaceId}/projects/${n.data.projectId}`
                      : null;
                  const content = (
                    <>
                      <span className="block text-sm font-medium">{n.title}</span>
                      {n.body && (
                        <span className="text-muted-foreground block text-xs">{n.body}</span>
                      )}
                      <span className="text-muted-foreground block text-xs">
                        {new Date(n.createdAt).toLocaleString()}
                      </span>
                    </>
                  );
                  return (
                    <li key={n.id} className={n.read ? 'opacity-60' : ''}>
                      {target ? (
                        <Link
                          href={target}
                          className="block rounded-2xl p-3 hover:bg-white/70 transition-colors"
                          onClick={() => {
                            if (!n.read) readOne.mutate(n.id);
                            setOpen(false);
                          }}
                        >
                          {content}
                        </Link>
                      ) : (
                        <button
                          type="button"
                          className="block w-full rounded-2xl p-3 text-left hover:bg-white/70 transition-colors"
                          onClick={() => !n.read && readOne.mutate(n.id)}
                        >
                          {content}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
