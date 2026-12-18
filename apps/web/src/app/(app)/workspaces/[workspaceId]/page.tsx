'use client';

import { Suspense, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { updateWorkspaceSchema, toFieldErrors } from '@devflow/shared';
import { useAuth } from '@/components/auth/auth-provider';
import { Page, PageHeader } from '@/components/shell/page';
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
      <Page>
        <p className="text-muted-foreground text-sm">Loading…</p>
      </Page>
    );
  }

  // The API answers 404 both for "does not exist" and "you are not a member", and so do we.
  if (workspace.error) {
    const notFound = workspace.error instanceof ApiRequestError && workspace.error.status === 404;
    return (
      <Page className="space-y-3">
        <p role="alert" className="text-sm">
          {notFound ? 'Workspace not found.' : describeAuthError(workspace.error)}
        </p>
        <Link href="/dashboard" className="text-sm underline">
          Back to dashboard
        </Link>
      </Page>
    );
  }

  const { workspace: ws } = workspace.data;
  const isAdmin = ws.role === 'ADMIN';

  return (
    <Page className="space-y-6">
      {editing ? (
        <form onSubmit={onRename} noValidate className="mb-6 flex items-start gap-2">
          <div className="flex-1 space-y-1">
            <Input
              aria-label="Workspace name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              className="h-11 text-lg font-semibold"
            />
            {nameError && <p className="text-destructive text-sm">{nameError}</p>}
            {rename.error && (
              <p role="alert" className="text-destructive text-sm">
                {describeAuthError(rename.error)}
              </p>
            )}
          </div>
          <Button type="submit" size="lg" disabled={rename.isPending}>
            Save
          </Button>
          <Button type="button" size="lg" variant="outline" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <PageHeader
          title={ws.name}
          leading={
            <span className="bg-foreground text-background grid size-11 shrink-0 place-items-center rounded-xl text-lg font-semibold">
              {ws.name.slice(0, 1).toUpperCase()}
            </span>
          }
          description={`Your role: ${ws.role.charAt(0) + ws.role.slice(1).toLowerCase()}`}
          actions={
            isAdmin ? (
              <Button
                variant="outline"
                onClick={() => {
                  setName(ws.name);
                  setEditing(true);
                }}
              >
                Rename
              </Button>
            ) : undefined
          }
        />
      )}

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
    </Page>
  );
}

function WorkspaceRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <WorkspaceContent workspaceId={workspaceId} />;
}

export default function WorkspacePage() {
  // Reading route params in a client component requires a Suspense boundary.
  return (
    <Suspense>
      <WorkspaceRoute />
    </Suspense>
  );
}
