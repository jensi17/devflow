'use client';

import { useParams, usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { LayoutGroup } from 'framer-motion';
import { ChartColumn, Columns3, House, LayoutGrid, LogOut } from 'lucide-react';
import { useAuth } from '@/components/auth/auth-provider';
import { Wordmark } from '@/components/brand/logo-mark';
import { NavLink } from '@/components/shell/nav-link';
import { WorkspaceSwitcher } from '@/components/shell/workspace-switcher';
import { listProjects, projectKeys } from '@/lib/projects';

/** Everything you can reach, always visible: workspace, its projects, and each project's pages. */
/** Key-chip tints, taken from the design: blue, orange, green, violet. */
const CHIPS = [
  'bg-[rgba(10,108,223,.1)] text-[#0a5bbd]',
  'bg-[rgba(214,100,40,.12)] text-[#9a4310]',
  'bg-[rgba(47,179,107,.14)] text-[#1d6b3a]',
  'bg-[rgba(163,92,230,.14)] text-[#6a2fb0]',
];

export function Sidebar({
  onNavigate,
  group = 'sidebar',
}: {
  onNavigate?: () => void;
  group?: string;
}) {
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
    <LayoutGroup id={group}>
      <div className="flex h-full flex-col gap-5 px-3 py-[18px]">
        <div className="px-2">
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
              <p className="text-muted-foreground px-3 pb-1.5 text-xs font-medium">Projects</p>
              {projects.isPending && (
                <div className="space-y-1.5 px-2.5" aria-hidden="true">
                  <div className="bg-black/[0.05] h-6 animate-pulse rounded-md" />
                  <div className="bg-black/[0.05] h-6 w-2/3 animate-pulse rounded-md" />
                </div>
              )}
              {projects.data?.projects.length === 0 && (
                <p className="text-muted-foreground px-2.5 text-[13px]">No projects yet.</p>
              )}
              {projects.data?.projects.map((p, idx) => {
                const here = p.id === projectId;
                const base = `${wsBase}/projects/${p.id}`;
                return (
                  <div key={p.id} className="space-y-0.5">
                    <NavLink
                      href={base}
                      active={false}
                      strong={here}
                      onNavigate={onNavigate}
                      icon={
                        <span
                          className={`grid h-[18px] place-items-center rounded-md px-1.5 text-[10px] font-semibold ${CHIPS[idx % CHIPS.length]}`}
                        >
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

        <div className="pt-2">
          <div className="flex items-center gap-2.5 px-2">
            <span
              aria-hidden="true"
              className="grid size-8 shrink-0 place-items-center rounded-full bg-[#ffd3b8] text-[13px] font-semibold text-[#7a3a12]"
            >
              {(user?.name ?? '?').slice(0, 1).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{user?.name}</span>
            </span>
            <button
              type="button"
              onClick={onSignOut}
              aria-label="Sign out"
              title="Sign out"
              className="text-muted-foreground grid size-9 place-items-center rounded-[10px] transition-colors outline-none hover:bg-black/[0.05] hover:text-foreground focus-visible:ring-4 focus-visible:ring-ring/15"
            >
              <LogOut className="size-4" />
            </button>
          </div>
        </div>
      </div>
    </LayoutGroup>
  );
}
