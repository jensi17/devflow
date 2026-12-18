'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/components/auth/auth-provider';
import { Page } from '@/components/shell/page';
import { ProjectTabs } from '@/components/projects/project-tabs';
import { useRealtime } from '@/components/realtime/realtime-provider';
import { Board } from '@/components/projects/board';
import { ProjectSettings } from '@/components/projects/project-settings';
import { TaskPanel } from '@/components/projects/task-panel';
import { Search } from 'lucide-react';
import { ApiRequestError } from '@/lib/api';
import { describeAuthError } from '@/lib/auth-errors';
import { getProject, listLabels, listProjectMembers, listTasks, projectKeys } from '@/lib/projects';
import { atLeast, getWorkspace, workspaceKeys } from '@/lib/workspaces';

function ProjectContent({ workspaceId, projectId }: { workspaceId: string; projectId: string }) {
  const { user } = useAuth();
  const [openId, setOpenId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [onlyMine, setOnlyMine] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const { watchProject } = useRealtime();

  // Live updates while this board is on screen; stops when leaving the page.
  useEffect(() => watchProject(workspaceId, projectId), [watchProject, workspaceId, projectId]);

  const workspace = useQuery({
    queryKey: workspaceKeys.detail(workspaceId),
    queryFn: () => getWorkspace(workspaceId),
    retry: false,
  });
  const project = useQuery({
    queryKey: projectKeys.detail(workspaceId, projectId),
    queryFn: () => getProject(workspaceId, projectId),
    retry: false,
  });
  const tasks = useQuery({
    queryKey: projectKeys.tasks(workspaceId, projectId),
    queryFn: () => listTasks(workspaceId, projectId),
    enabled: project.isSuccess,
  });
  const members = useQuery({
    queryKey: projectKeys.members(workspaceId, projectId),
    queryFn: () => listProjectMembers(workspaceId, projectId),
    enabled: project.isSuccess,
  });
  const labels = useQuery({
    queryKey: projectKeys.labels(workspaceId, projectId),
    queryFn: () => listLabels(workspaceId, projectId),
    enabled: project.isSuccess,
  });

  const failure = project.error ?? workspace.error;
  if (failure) {
    const missing = failure instanceof ApiRequestError && failure.status === 404;
    return (
      <Page className="space-y-3">
        <p role="alert" className="text-sm">
          {missing ? 'Project not found.' : describeAuthError(failure)}
        </p>
        <Link href={`/workspaces/${workspaceId}`} className="text-sm underline">
          Back to workspace
        </Link>
      </Page>
    );
  }
  if (!project.data || !workspace.data) {
    return (
      <Page>
        <p className="text-muted-foreground text-sm">Loading…</p>
      </Page>
    );
  }

  const myRole = workspace.data.workspace.role;
  const all = tasks.data?.tasks ?? [];
  const needle = search.trim().toLowerCase();
  const visible = all.filter(
    (t) =>
      (!needle || t.title.toLowerCase().includes(needle) || t.key.toLowerCase().includes(needle)) &&
      (!onlyMine || t.assignee?.id === user?.id),
  );
  const openTask = openId ? all.find((t) => t.id === openId) : undefined;

  return (
    <Page wide className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 px-1">
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-semibold tracking-[0.04em] text-[#0a5bbd]">
            {project.data.project.key}
          </span>
          <h1 className="text-[34px] leading-[1.05] font-bold tracking-[-0.035em] sm:text-[40px]">
            {project.data.project.name}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <ProjectTabs workspaceId={workspaceId} projectId={projectId} />
          <label className="glass glass-flat flex h-11 items-center gap-2 rounded-full px-3.5">
            <Search className="text-muted-foreground size-4 shrink-0" />
            <input
              type="search"
              aria-label="Search tasks"
              placeholder="Search tasks"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="placeholder:text-muted-foreground w-36 border-0 bg-transparent text-sm outline-none"
            />
          </label>
          <button
            type="button"
            role="switch"
            aria-checked={onlyMine}
            onClick={() => setOnlyMine((v) => !v)}
            className={
              'glass glass-flat h-11 rounded-full px-4 text-sm transition-colors outline-none focus-visible:ring-4 focus-visible:ring-ring/15 ' +
              (onlyMine ? 'font-medium text-primary !bg-primary/10' : 'hover:!bg-white/80')
            }
          >
            Assigned to me
          </button>
          {atLeast(myRole, 'MANAGER') && (
            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              aria-expanded={showSettings}
              className="glass glass-flat h-11 rounded-full px-4 text-sm transition-colors outline-none hover:!bg-white/80 focus-visible:ring-4 focus-visible:ring-ring/15"
            >
              {showSettings ? 'Hide settings' : 'Project settings'}
            </button>
          )}
        </div>
      </div>

      {showSettings && atLeast(myRole, 'MANAGER') && (
        <div className="max-w-2xl">
          <ProjectSettings workspaceId={workspaceId} projectId={projectId} />
        </div>
      )}

      {tasks.isPending && <p className="text-muted-foreground text-sm">Loading tasks…</p>}
      {tasks.error && (
        <p role="alert" className="text-destructive text-sm">
          {describeAuthError(tasks.error)}
        </p>
      )}
      {tasks.data && (
        <Board
          workspaceId={workspaceId}
          projectId={projectId}
          tasks={visible}
          filtered={Boolean(needle) || onlyMine}
          onOpen={setOpenId}
        />
      )}

      {openTask && (
        <TaskPanel
          workspaceId={workspaceId}
          projectId={projectId}
          task={openTask}
          members={members.data?.members ?? []}
          labels={labels.data?.labels ?? []}
          myUserId={user?.id ?? ''}
          myRole={myRole}
          onClose={() => setOpenId(null)}
        />
      )}
    </Page>
  );
}

function ProjectRoute() {
  const { workspaceId, projectId } = useParams<{ workspaceId: string; projectId: string }>();
  return <ProjectContent workspaceId={workspaceId} projectId={projectId} />;
}

export default function ProjectPage() {
  return (
    <Suspense>
      <ProjectRoute />
    </Suspense>
  );
}
