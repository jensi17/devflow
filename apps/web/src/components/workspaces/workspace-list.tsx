'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createWorkspaceSchema, toFieldErrors } from '@devflow/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiRequestError } from '@/lib/api';
import { describeAuthError } from '@/lib/auth-errors';
import { createWorkspace, listWorkspaces, workspaceKeys } from '@/lib/workspaces';

const ROLE_LABEL = { ADMIN: 'Admin', MANAGER: 'Manager', DEVELOPER: 'Developer' } as const;

/** The signed-in user's workspaces, plus a form to create one. */
export function WorkspaceList() {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [fieldError, setFieldError] = useState<string>();

  const workspaces = useQuery({ queryKey: workspaceKeys.all, queryFn: listWorkspaces });

  const create = useMutation({
    mutationFn: createWorkspace,
    onSuccess: async () => {
      setName('');
      await queryClient.invalidateQueries({ queryKey: workspaceKeys.all });
    },
    onError: (error) => {
      if (error instanceof ApiRequestError && error.fields?.name) setFieldError(error.fields.name);
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = createWorkspaceSchema.safeParse({ name });
    if (!parsed.success) {
      setFieldError(toFieldErrors(parsed.error).name);
      return;
    }
    setFieldError(undefined);
    create.mutate(parsed.data.name);
  }

  const list = workspaces.data?.workspaces ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Workspaces</CardTitle>
        <CardDescription>Each workspace is a separate team with its own members.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {workspaces.isPending && <p className="text-muted-foreground text-sm">Loading…</p>}
        {workspaces.error && (
          <p role="alert" className="text-destructive text-sm">
            {describeAuthError(workspaces.error)}
          </p>
        )}
        {workspaces.data && list.length === 0 && (
          <p className="text-muted-foreground text-sm">
            You are not in a workspace yet. Create one below, or open an invitation link someone
            sent you.
          </p>
        )}
        {list.length > 0 && (
          <ul className="divide-y rounded-md border">
            {list.map((w) => (
              <li key={w.id}>
                <Link
                  href={`/workspaces/${w.id}`}
                  className="hover:bg-muted flex items-center justify-between px-3 py-2 text-sm"
                >
                  <span className="font-medium">{w.name}</span>
                  <span className="text-muted-foreground">{ROLE_LABEL[w.role]}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={onSubmit} noValidate className="space-y-2">
          <Label htmlFor="workspace-name">New workspace</Label>
          <div className="flex gap-2">
            <Input
              id="workspace-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Acme Engineering"
              aria-invalid={fieldError ? true : undefined}
              aria-describedby={fieldError ? 'workspace-name-error' : undefined}
            />
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? 'Creating…' : 'Create'}
            </Button>
          </div>
          {fieldError && (
            <p id="workspace-name-error" className="text-destructive text-sm">
              {fieldError}
            </p>
          )}
          {create.error && !fieldError && (
            <p role="alert" className="text-destructive text-sm">
              {describeAuthError(create.error)}
            </p>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
