'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronsUpDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { listWorkspaces, workspaceKeys } from '@/lib/workspaces';

/** Shows the current workspace and lets you jump to another one without going back to Home. */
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

  const go = () => {
    setOpen(false);
    onNavigate?.();
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2.5 rounded-2xl border border-black/[0.06] bg-white/70 p-2.5 text-left transition-colors outline-none hover:bg-white/90 focus-visible:ring-4 focus-visible:ring-ring/15"
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-foreground text-[13px] font-semibold text-background">
          {(current?.name ?? 'W').slice(0, 1).toUpperCase()}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-semibold">
            {current?.name ?? 'Choose a workspace'}
          </span>
          <span className="text-muted-foreground text-xs">
            {current ? 'Workspace' : 'None open'}
          </span>
        </span>
        <ChevronsUpDown className="text-muted-foreground size-3.5 shrink-0" />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            role="listbox"
            aria-label="Workspaces"
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            style={{ transformOrigin: 'top left' }}
            className="glass glass-solid absolute inset-x-0 top-full z-40 mt-2 rounded-2xl p-1.5"
          >
            {list.map((w) => (
              <Link
                key={w.id}
                href={`/workspaces/${w.id}`}
                role="option"
                aria-selected={w.id === workspaceId}
                onClick={go}
                className={cn(
                  'flex h-10 items-center gap-2 rounded-xl px-3 text-sm transition-colors hover:bg-white/70',
                  w.id === workspaceId && 'font-semibold',
                )}
              >
                <span className="min-w-0 flex-1 truncate">{w.name}</span>
                {w.id === workspaceId && <Check className="text-primary size-4" />}
              </Link>
            ))}
            <div className="my-1 h-px bg-black/[0.06]" />
            <Link
              href="/dashboard"
              onClick={go}
              className="text-muted-foreground flex h-10 items-center rounded-xl px-3 text-sm transition-colors hover:bg-white/70 hover:text-foreground"
            >
              All workspaces
            </Link>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
