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
import { Button } from '@/components/ui/button';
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
    <Page wide className="space-y-5">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="flex items-center gap-3 text-[26px] leading-tight font-semibold tracking-[-0.022em]">
            <span className="bg-muted text-muted-foreground rounded-lg px-2 py-1 font-mono text-xs font-semibold tracking-normal">
              {project.data.project.key}
            </span>
            {project.data.project.name}
          </h1>
          {atLeast(myRole, 'MANAGER') && (
            <Button
              variant="outline"
              onClick={() => setShowSettings((v) => !v)}
              aria-expanded={showSettings}
            >
              {showSettings ? 'Hide settings' : 'Project settings'}
            </Button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <ProjectTabs workspaceId={workspaceId} projectId={projectId} />
          <div className="relative ml-auto w-full sm:w-64">
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
            <input
              type="search"
              aria-label="Search tasks"
              placeholder="Search tasks"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="border-input bg-card placeholder:text-muted-foreground h-9 w-full rounded-[10px] border pr-3 pl-9 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25"
            />
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={onlyMine}
            onClick={() => setOnlyMine((v) => !v)}
            className={
              'h-9 rounded-[10px] px-3.5 text-[13px] font-medium ring-1 transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/30 ' +
              (onlyMine
                ? 'bg-primary/10 text-primary ring-primary/30'
                : 'bg-card text-muted-foreground hover:text-foreground shadow-xs ring-black/[0.08]')
            }
          >
            Assigned to me
          </button>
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
