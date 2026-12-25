'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';

/** One row in the sidebar. A white pill glides to whichever row is current (shared layout animation). */
export function NavLink({
  href,
  active,
  icon,
  children,
  nested,
  strong,
  onNavigate,
}: {
  href: string;
  active: boolean;
  icon?: ReactNode;
  children: ReactNode;
  nested?: boolean;
  strong?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'relative flex h-10 items-center gap-2.5 rounded-xl px-3 text-sm outline-none transition-colors focus-visible:ring-4 focus-visible:ring-ring/15',
        nested && 'ml-[18px]',
        active || strong
          ? 'font-semibold text-foreground'
          : 'text-[#3a3a44] hover:bg-white/60 hover:text-foreground',
      )}
    >
      {active && (
        <motion.span
          layoutId="nav-active"
          className="absolute inset-0 rounded-xl bg-white/85 shadow-[0_2px_8px_rgb(0_0_0/0.04)]"
          transition={{ type: 'spring', stiffness: 500, damping: 40 }}
        />
      )}
      {icon && <span className="relative [&_svg]:size-[17px]">{icon}</span>}
      <span className="relative min-w-0 flex-1 truncate">{children}</span>
    </Link>
  );
}
