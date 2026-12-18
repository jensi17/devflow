'use client';

import Link from 'next/link';
import { useParams, usePathname } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { getProject, projectKeys } from '@/lib/projects';
import { getWorkspace, workspaceKeys } from '@/lib/workspaces';

/** Where you are, and a one-click way up. Uses the same cached queries as the pages (no extra requests). */
export function Breadcrumbs() {
  const pathname = usePathname();
  const { workspaceId, projectId } = useParams<{ workspaceId?: string; projectId?: string }>();

  const workspace = useQuery({
    queryKey: workspaceKeys.detail(workspaceId ?? ''),
    queryFn: () => getWorkspace(workspaceId as string),
    enabled: Boolean(workspaceId),
    retry: false,
  });
  const project = useQuery({
    queryKey: projectKeys.detail(workspaceId ?? '', projectId ?? ''),
    queryFn: () => getProject(workspaceId as string, projectId as string),
    enabled: Boolean(workspaceId && projectId),
    retry: false,
  });

  const crumbs: { label: string; href?: string }[] = [{ label: 'Home', href: '/dashboard' }];
  if (workspaceId) {
    crumbs.push({
      label: workspace.data?.workspace.name ?? 'Workspace',
      href: `/workspaces/${workspaceId}`,
    });
  }
  if (workspaceId && projectId) {
    crumbs.push({
      label: project.data?.project.name ?? 'Project',
      href: `/workspaces/${workspaceId}/projects/${projectId}`,
    });
    if (pathname.endsWith('/analytics')) crumbs.push({ label: 'Analytics' });
  }
  // The last crumb is the current page: plain text, not a link.
  const last = crumbs.length - 1;

  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1.5 text-sm">
        {crumbs.map((c, i) => (
          <li key={`${c.label}-${i}`} className="flex min-w-0 items-center gap-1">
            {i > 0 && (
              <span aria-hidden="true" className="text-muted-foreground/70">
                ›
              </span>
            )}
            {i === last || !c.href ? (
              <span aria-current="page" className="truncate font-medium">
                {c.label}
              </span>
            ) : (
              <Link
                href={c.href}
                className="text-muted-foreground hover:text-foreground truncate transition-colors"
              >
                {c.label}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
