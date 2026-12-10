'use client';

import { Suspense, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { updateWorkspaceSchema, toFieldErrors } from '@devflow/shared';
import { AppHeader } from '@/components/app-header';
import { useAuth } from '@/components/auth/auth-provider';
import { RequireAuth } from '@/components/auth/require-auth';
import { ProjectList } from '@/components/projects/project-list';
import { ActivitySection } from '@/components/workspaces/activity-section';
import { InvitationsSection } from '@/components/workspaces/invitations-section';
import { MembersSection } from '@/components/workspaces/members-section';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiRequestError } from '@/lib/api';
import { describeAuthError } from '@/lib/auth-errors';
import { atLeast, getWorkspace, renameWorkspace, workspaceKeys } from '@/lib/workspaces';

function WorkspaceContent({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string>();

  const workspace = useQuery({
    queryKey: workspaceKeys.detail(workspaceId),
    queryFn: () => getWorkspace(workspaceId),
    retry: false,
  });

  const rename = useMutation({
    mutationFn: (newName: string) => renameWorkspace(workspaceId, newName),
    onSuccess: async () => {
      setEditing(false);
      await queryClient.invalidateQueries({ queryKey: workspaceKeys.all });
    },
  });

  function onRename(e: FormEvent) {
    e.preventDefault();
    const parsed = updateWorkspaceSchema.safeParse({ name });
    if (!parsed.success) {
      setNameError(toFieldErrors(parsed.error).name);
      return;
    }
    setNameError(undefined);
    rename.mutate(parsed.data.name);
  }

  if (workspace.isPending) {
    return (
      <main className="p-6">
        <p className="text-muted-foreground text-sm">Loading…</p>
      </main>
    );
  }

  // The API answers 404 both for "does not exist" and "you are not a member", and so do we.
  if (workspace.error) {
    const notFound = workspace.error instanceof ApiRequestError && workspace.error.status === 404;
    return (
      <main className="mx-auto max-w-2xl space-y-3 p-6">
        <p role="alert" className="text-sm">
          {notFound ? 'Workspace not found.' : describeAuthError(workspace.error)}
        </p>
        <Link href="/dashboard" className="text-sm underline">
          Back to dashboard
        </Link>
      </main>
    );
  }

  const { workspace: ws } = workspace.data;
  const isAdmin = ws.role === 'ADMIN';

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-6 p-6">
      <AppHeader />
      <header className="space-y-2">
        <Link href="/dashboard" className="text-muted-foreground text-sm underline">
          ← All workspaces
        </Link>
        {editing ? (
          <form onSubmit={onRename} noValidate className="flex items-start gap-2">
            <div className="flex-1 space-y-1">
              <Input
                aria-label="Workspace name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoFocus
              />
              {nameError && <p className="text-destructive text-sm">{nameError}</p>}
              {rename.error && (
                <p role="alert" className="text-destructive text-sm">
                  {describeAuthError(rename.error)}
                </p>
              )}
            </div>
            <Button type="submit" disabled={rename.isPending}>
              Save
            </Button>
            <Button type="button" variant="outline" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </form>
        ) : (
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-semibold">{ws.name}</h1>
            <span className="bg-muted rounded px-2 py-0.5 text-xs">
              {ws.role.charAt(0) + ws.role.slice(1).toLowerCase()}
            </span>
            {isAdmin && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setName(ws.name);
                  setEditing(true);
                }}
              >
                Rename
              </Button>
            )}
          </div>
        )}
      </header>

      <ProjectList workspaceId={workspaceId} role={ws.role} />
      <MembersSection
        workspaceId={workspaceId}
        myUserId={user?.id ?? ''}
        myRole={ws.role}
        onLeft={() => router.replace('/dashboard')}
      />
      {atLeast(ws.role, 'MANAGER') && (
        <>
          <InvitationsSection workspaceId={workspaceId} myRole={ws.role} />
          <ActivitySection workspaceId={workspaceId} />
        </>
      )}
    </main>
  );
}

function WorkspaceRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <WorkspaceContent workspaceId={workspaceId} />;
}

export default function WorkspacePage() {
  // Reading route params in a client component requires a Suspense boundary.
  return (
    <RequireAuth>
      <Suspense>
        <WorkspaceRoute />
      </Suspense>
    </RequireAuth>
  );
}
