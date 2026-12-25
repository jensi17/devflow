'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LayoutGroup, motion } from 'framer-motion';
import { cn } from '@/lib/utils';

/** Board / Analytics switch. The dark pill glides between the two. */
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
    <LayoutGroup id="project-tabs">
      <nav aria-label="Project pages" className="glass glass-flat flex rounded-full p-1">
        {tabs.map((t) => {
          const active = pathname === t.href;
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'relative rounded-full px-[18px] py-2.5 text-sm font-medium transition-colors outline-none focus-visible:ring-4 focus-visible:ring-ring/15',
                active ? 'text-white' : 'text-[#3a3a44] hover:text-foreground',
              )}
            >
              {active && (
                <motion.span
                  layoutId="tab-pill"
                  className="absolute inset-0 rounded-full bg-foreground"
                  transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                />
              )}
              <span className="relative">{t.label}</span>
            </Link>
          );
        })}
      </nav>
    </LayoutGroup>
  );
}
