'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronsUpDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { listWorkspaces, workspaceKeys } from '@/lib/workspaces';

/** Shows the current workspace and lets you jump to another one without going back to the dashboard. */
export function WorkspaceSwitcher({ onNavigate }: { onNavigate?: () => void }) {
  const { workspaceId } = useParams<{ workspaceId?: string }>();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const workspaces = useQuery({ queryKey: workspaceKeys.all, queryFn: listWorkspaces });
  const list = workspaces.data?.workspaces ?? [];
  const current = list.find((w) => w.id === workspaceId);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="bg-card hover:bg-muted flex h-11 w-full items-center gap-2.5 rounded-xl px-2.5 text-left shadow-xs ring-1 ring-black/[0.06] transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
      >
        <span className="bg-foreground text-background grid size-7 shrink-0 place-items-center rounded-lg text-xs font-semibold">
          {(current?.name ?? 'W').slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] leading-tight font-semibold">
            {current?.name ?? 'Choose a workspace'}
          </span>
          <span className="text-muted-foreground block truncate text-xs leading-tight">
            {current ? 'Workspace' : 'No workspace open'}
          </span>
        </span>
        <ChevronsUpDown className="text-muted-foreground size-4 shrink-0" />
      </button>
      {open && (
        <div
          role="listbox"
          aria-label="Workspaces"
          className="anim-pop bg-popover absolute inset-x-0 top-full z-40 mt-1.5 overflow-hidden rounded-xl p-1.5 shadow-float ring-1 ring-black/[0.06]"
          style={{ transformOrigin: 'top left' }}
        >
          {list.map((w) => (
            <Link
              key={w.id}
              href={`/workspaces/${w.id}`}
              role="option"
              aria-selected={w.id === workspaceId}
              onClick={() => {
                setOpen(false);
                onNavigate?.();
              }}
              className={cn(
                'hover:bg-muted flex h-9 items-center gap-2 rounded-lg px-2.5 text-[13.5px]',
                w.id === workspaceId && 'font-semibold',
              )}
            >
              <span className="min-w-0 flex-1 truncate">{w.name}</span>
              {w.id === workspaceId && <Check className="text-primary size-4" />}
            </Link>
          ))}
          <div className="bg-border my-1 h-px" />
          <Link
            href="/dashboard"
            onClick={() => {
              setOpen(false);
              onNavigate?.();
            }}
            className="text-muted-foreground hover:bg-muted hover:text-foreground flex h-9 items-center rounded-lg px-2.5 text-[13.5px]"
          >
            All workspaces
          </Link>
        </div>
      )}
    </div>
  );
}
