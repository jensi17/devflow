'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

/** Switch between a project's pages without hunting for links. Sits right under the title. */
export function ProjectTabs({
  workspaceId,
  projectId,
}: {
  workspaceId: string;
  projectId: string;
}) {
  const pathname = usePathname();
  const base = `/workspaces/${workspaceId}/projects/${projectId}`;
  const tabs = [
    { href: base, label: 'Board' },
    { href: `${base}/analytics`, label: 'Analytics' },
  ];
  return (
    <nav aria-label="Project pages" className="inline-flex rounded-xl bg-black/[0.05] p-0.5">
      {tabs.map((t) => {
        const active = pathname === t.href;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'rounded-[10px] px-3.5 py-1.5 text-[13px] font-medium transition-[background-color,box-shadow,color] outline-none focus-visible:ring-3 focus-visible:ring-ring/30',
              active
                ? 'bg-card text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
