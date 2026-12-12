'use client';

import { useParams, usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ChartColumn, Columns3, House, LayoutGrid, LogOut } from 'lucide-react';
import { useAuth } from '@/components/auth/auth-provider';
import { Wordmark } from '@/components/brand/logo-mark';
import { NavLink } from '@/components/shell/nav-link';
import { WorkspaceSwitcher } from '@/components/shell/workspace-switcher';
import { listProjects, projectKeys } from '@/lib/projects';

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
}

/** Everything you can reach, always visible: workspace, its projects, and each project's pages. */
export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, signOut } = useAuth();
  const { workspaceId, projectId } = useParams<{ workspaceId?: string; projectId?: string }>();

  const projects = useQuery({
    queryKey: projectKeys.list(workspaceId ?? ''),
    queryFn: () => listProjects(workspaceId as string),
    enabled: Boolean(workspaceId),
  });

  async function onSignOut() {
    await signOut();
    router.replace('/login');
  }

  const wsBase = workspaceId ? `/workspaces/${workspaceId}` : '';

  return (
    <div className="flex h-full flex-col gap-5 p-3">
      <div className="px-1 pt-1">
        <Wordmark />
      </div>

      <WorkspaceSwitcher onNavigate={onNavigate} />

      <nav aria-label="Main" className="flex-1 space-y-5 overflow-y-auto">
        <div className="space-y-0.5">
          <NavLink
            href="/dashboard"
            active={pathname === '/dashboard'}
            icon={<House />}
            onNavigate={onNavigate}
          >
            Home
          </NavLink>
          {workspaceId && (
            <NavLink
              href={wsBase}
              active={pathname === wsBase}
              icon={<LayoutGrid />}
              onNavigate={onNavigate}
            >
              Workspace
            </NavLink>
          )}
        </div>

        {workspaceId && (
          <div className="space-y-0.5">
            <p className="text-muted-foreground px-2.5 pb-1 text-xs font-medium">Projects</p>
            {projects.isPending && (
              <div className="space-y-1.5 px-2.5" aria-hidden="true">
                <div className="bg-black/[0.05] h-6 animate-pulse rounded-md" />
                <div className="bg-black/[0.05] h-6 w-2/3 animate-pulse rounded-md" />
              </div>
            )}
            {projects.data?.projects.length === 0 && (
              <p className="text-muted-foreground px-2.5 text-[13px]">No projects yet.</p>
            )}
            {projects.data?.projects.map((p) => {
              const here = p.id === projectId;
              const base = `${wsBase}/projects/${p.id}`;
              return (
                <div key={p.id} className="space-y-0.5">
                  <NavLink
                    href={base}
                    active={false}
                    onNavigate={onNavigate}
                    icon={
                      <span className="bg-muted text-muted-foreground grid h-5 min-w-5 place-items-center rounded-md px-1 font-mono text-[10px] font-semibold">
                        {p.key}
                      </span>
                    }
                  >
                    {p.name}
                  </NavLink>
                  {here && (
                    <>
                      <NavLink
                        href={base}
                        active={pathname === base}
                        nested
                        icon={<Columns3 />}
                        onNavigate={onNavigate}
                      >
                        Board
                      </NavLink>
                      <NavLink
                        href={`${base}/analytics`}
                        active={pathname === `${base}/analytics`}
                        nested
                        icon={<ChartColumn />}
                        onNavigate={onNavigate}
                      >
                        Analytics
                      </NavLink>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </nav>

      <div className="border-t border-black/[0.06] pt-3">
        <div className="flex items-center gap-2.5 px-1">
          <span
            aria-hidden="true"
            className="bg-primary/10 text-primary grid size-8 shrink-0 place-items-center rounded-full text-xs font-semibold"
          >
            {initials(user?.name ?? '?')}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] leading-tight font-medium">
              {user?.name}
            </span>
            <span className="text-muted-foreground block truncate text-xs leading-tight">
              {user?.email}
            </span>
          </span>
          <button
            type="button"
            onClick={onSignOut}
            aria-label="Sign out"
            title="Sign out"
            className="text-muted-foreground hover:bg-black/[0.05] hover:text-foreground grid size-8 place-items-center rounded-lg transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
          >
            <LogOut className="size-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
