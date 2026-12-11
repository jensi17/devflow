'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { AppHeader } from '@/components/app-header';
import { useAuth } from '@/components/auth/auth-provider';
import { RequireAuth } from '@/components/auth/require-auth';
import { useRealtime } from '@/components/realtime/realtime-provider';
import { Board } from '@/components/projects/board';
import { ProjectSettings } from '@/components/projects/project-settings';
import { TaskPanel } from '@/components/projects/task-panel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
      <main className="mx-auto max-w-2xl space-y-3 p-6">
        <p role="alert" className="text-sm">
          {missing ? 'Project not found.' : describeAuthError(failure)}
        </p>
        <Link href={`/workspaces/${workspaceId}`} className="text-sm underline">
          Back to workspace
        </Link>
      </main>
    );
  }
  if (!project.data || !workspace.data) {
    return (
      <main className="p-6">
        <p className="text-muted-foreground text-sm">Loading…</p>
      </main>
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
    <main className="flex min-h-screen flex-col gap-4 p-6">
      <AppHeader />
      <div className="space-y-3">
        <Link
          href={`/workspaces/${workspaceId}`}
          className="text-muted-foreground text-sm underline"
        >
          ← {workspace.data.workspace.name}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold">
            <span className="bg-muted mr-2 rounded px-1.5 py-0.5 font-mono text-sm">
              {project.data.project.key}
            </span>
            {project.data.project.name}
          </h1>
          <Input
            aria-label="Search tasks"
            placeholder="Search tasks"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-8 w-48"
          />
          <label className="flex items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              checked={onlyMine}
              onChange={(e) => setOnlyMine(e.target.checked)}
            />
            Assigned to me
          </label>
          <Link
            href={`/workspaces/${workspaceId}/projects/${projectId}/analytics`}
            className="ml-auto text-sm underline"
          >
            Analytics
          </Link>
          {atLeast(myRole, 'MANAGER') && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowSettings((v) => !v)}
              aria-expanded={showSettings}
            >
              {showSettings ? 'Hide settings' : 'Project settings'}
            </Button>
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
    </main>
  );
}

function ProjectRoute() {
  const { workspaceId, projectId } = useParams<{ workspaceId: string; projectId: string }>();
  return <ProjectContent workspaceId={workspaceId} projectId={projectId} />;
}

export default function ProjectPage() {
  return (
    <RequireAuth>
      <Suspense>
        <ProjectRoute />
      </Suspense>
    </RequireAuth>
  );
}
