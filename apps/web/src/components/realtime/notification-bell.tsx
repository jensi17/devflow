'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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

  const unread = query.data?.unreadCount ?? 0;
  const items = query.data?.notifications ?? [];

  return (
    <div className="relative">
      <Button
        variant="outline"
        aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        Notifications
        {unread > 0 && (
          <span className="bg-primary text-primary-foreground ml-2 rounded-full px-2 text-xs">
            {unread}
          </span>
        )}
      </Button>
      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="bg-background absolute right-0 z-20 mt-2 w-96 max-w-[90vw] rounded-md border p-2 shadow-lg"
        >
          <div className="flex items-center justify-between px-2 pb-2">
            <strong className="text-sm">Notifications</strong>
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
            <p className="text-muted-foreground px-2 py-4 text-sm">Nothing yet.</p>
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
                        className="hover:bg-muted block rounded-md p-2"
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
                        className="hover:bg-muted block w-full rounded-md p-2 text-left"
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
        </div>
      )}
    </div>
  );
}
