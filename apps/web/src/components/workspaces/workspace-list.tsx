'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createWorkspaceSchema, toFieldErrors } from '@devflow/shared';
import { Button } from '@/components/ui/button';
import { ChevronRight } from 'lucide-react';
import { Section } from '@/components/shell/page';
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
    <Section
      title="Workspaces"
      description="Each workspace is a separate team with its own members."
    >
      <div className="space-y-5">
        {workspaces.isPending && (
          <div className="grid gap-3 sm:grid-cols-2" aria-hidden="true">
            <div className="h-[72px] animate-pulse rounded-xl bg-black/[0.05]" />
            <div className="h-[72px] animate-pulse rounded-xl bg-black/[0.05]" />
          </div>
        )}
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
          <ul className="grid gap-3 sm:grid-cols-2">
            {list.map((w) => (
              <li key={w.id}>
                <Link
                  href={`/workspaces/${w.id}`}
                  className="group bg-canvas hover:bg-card flex items-center gap-3 rounded-xl p-3.5 ring-1 ring-black/[0.05] transition-[background-color,box-shadow,transform] duration-200 outline-none hover:shadow-lift focus-visible:ring-3 focus-visible:ring-ring/40 motion-safe:hover:-translate-y-0.5"
                >
                  <span className="bg-foreground text-background grid size-10 shrink-0 place-items-center rounded-xl text-sm font-semibold">
                    {w.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{w.name}</span>
                    <span className="text-muted-foreground text-xs">{ROLE_LABEL[w.role]}</span>
                  </span>
                  <ChevronRight className="text-muted-foreground/50 group-hover:text-muted-foreground size-4 shrink-0 transition-transform group-hover:translate-x-0.5" />
                </Link>
              </li>
            ))}
          </ul>
        )}

        <form
          onSubmit={onSubmit}
          noValidate
          className="space-y-2 border-t border-black/[0.06] pt-5"
        >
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
      </div>
    </Section>
  );
}
