'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createProjectSchema, toFieldErrors, type WorkspaceRoleName } from '@devflow/shared';
import { Button } from '@/components/ui/button';
import { ChevronRight } from 'lucide-react';
import { Section } from '@/components/shell/page';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiRequestError } from '@/lib/api';
import { describeAuthError } from '@/lib/auth-errors';
import { createProject, listProjects, projectKeys } from '@/lib/projects';
import { atLeast } from '@/lib/workspaces';

/** Projects the caller can see in this workspace. Managers and admins can create more. */
export function ProjectList({
  workspaceId,
  role,
}: {
  workspaceId: string;
  role: WorkspaceRoleName;
}) {
  const queryClient = useQueryClient();
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const projects = useQuery({
    queryKey: projectKeys.list(workspaceId),
    queryFn: () => listProjects(workspaceId),
  });

  const create = useMutation({
    mutationFn: (input: { key: string; name: string }) => createProject(workspaceId, input),
    onSuccess: async () => {
      setKey('');
      setName('');
      await queryClient.invalidateQueries({ queryKey: projectKeys.list(workspaceId) });
    },
    onError: (error) => {
      if (error instanceof ApiRequestError && error.fields) setErrors(error.fields);
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = createProjectSchema.safeParse({ key, name });
    if (!parsed.success) {
      setErrors(toFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    create.mutate({ key: parsed.data.key, name: parsed.data.name });
  }

  const list = projects.data?.projects ?? [];
  const canCreate = atLeast(role, 'MANAGER');

  return (
    <Section
      title="Projects"
      description={
        role === 'DEVELOPER'
          ? 'You see the projects you have been added to.'
          : 'You see every project in this workspace.'
      }
    >
      <div className="space-y-4">
        {projects.isPending && <p className="text-muted-foreground text-sm">Loading…</p>}
        {projects.error && (
          <p role="alert" className="text-destructive text-sm">
            {describeAuthError(projects.error)}
          </p>
        )}
        {projects.data && list.length === 0 && (
          <p className="text-muted-foreground text-sm">
            {canCreate
              ? 'No projects yet. Create the first one below.'
              : 'No projects yet. Ask a manager to add you to one.'}
          </p>
        )}
        {list.length > 0 && (
          <ul className="divide-y divide-black/[0.06] overflow-hidden rounded-xl ring-1 ring-black/[0.06]">
            {list.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/workspaces/${workspaceId}/projects/${p.id}`}
                  className="hover:bg-muted/70 group flex items-center gap-3 px-3.5 py-3 text-sm transition-colors"
                >
                  <span className="bg-muted text-muted-foreground rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold">
                    {p.key}
                  </span>
                  <span className="flex-1 font-medium">{p.name}</span>
                  <ChevronRight className="text-muted-foreground/40 group-hover:text-muted-foreground size-4 transition-transform group-hover:translate-x-0.5" />
                </Link>
              </li>
            ))}
          </ul>
        )}

        {canCreate && (
          <form onSubmit={onSubmit} noValidate className="space-y-2">
            <div className="flex flex-wrap items-start gap-2">
              <div className="w-28 space-y-1.5">
                <Label htmlFor="project-key">Key</Label>
                <Input
                  id="project-key"
                  value={key}
                  onChange={(e) => setKey(e.target.value.toUpperCase())}
                  placeholder="DEV"
                  maxLength={10}
                  aria-invalid={errors.key ? true : undefined}
                />
              </div>
              <div className="min-w-40 flex-1 space-y-1.5">
                <Label htmlFor="project-name">Project name</Label>
                <Input
                  id="project-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  aria-invalid={errors.name ? true : undefined}
                />
              </div>
              <Button type="submit" className="mt-[1.625rem]" disabled={create.isPending}>
                {create.isPending ? 'Creating…' : 'Create'}
              </Button>
            </div>
            {(errors.key || errors.name) && (
              <p className="text-destructive text-sm">{errors.key ?? errors.name}</p>
            )}
            {create.error && !(create.error instanceof ApiRequestError && create.error.fields) && (
              <p role="alert" className="text-destructive text-sm">
                {describeAuthError(create.error)}
              </p>
            )}
            <p className="text-muted-foreground text-xs">
              The key prefixes task numbers (DEV-1) and cannot be changed later.
            </p>
          </form>
        )}
      </div>
    </Section>
  );
}
