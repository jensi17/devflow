'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
        variant="ghost"
        size="icon"
        className="relative"
        aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Bell className="size-[18px]" />
        {unread > 0 && (
          <span className="bg-primary text-primary-foreground absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[10px] leading-none font-semibold ring-2 ring-[var(--canvas)]">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </Button>
      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="anim-pop bg-popover absolute right-0 z-50 mt-2 w-96 max-w-[90vw] rounded-2xl p-2 shadow-float ring-1 ring-black/[0.06]"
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
                        className="hover:bg-muted/70 block rounded-xl p-2.5 transition-colors"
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
                        className="hover:bg-muted/70 block w-full rounded-xl p-2.5 text-left transition-colors"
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
