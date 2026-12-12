import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** One row in the sidebar. The current page gets a white "pill" so you always know where you are. */
export function NavLink({
  href,
  active,
  icon,
  children,
  nested,
  onNavigate,
}: {
  href: string;
  active: boolean;
  icon?: ReactNode;
  children: ReactNode;
  nested?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'group flex h-9 items-center gap-2.5 rounded-[10px] px-2.5 text-[13.5px] font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/30',
        nested && 'h-8 pl-9 text-[13px]',
        active
          ? 'bg-card text-foreground shadow-xs ring-1 ring-black/[0.06]'
          : 'text-muted-foreground hover:text-foreground hover:bg-black/[0.04]',
      )}
    >
      {icon && <span className="text-current [&_svg]:size-4">{icon}</span>}
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </Link>
  );
}
