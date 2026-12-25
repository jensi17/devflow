'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createLabelSchema,
  TASK_STATUSES,
  toFieldErrors,
  type TaskStatusName,
} from '@devflow/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { describeAuthError } from '@/lib/auth-errors';
import { COLUMN_LABEL } from '@/lib/board';
import {
  addProjectMember,
  createLabel,
  deleteLabel,
  getProject,
  listLabels,
  listProjectMembers,
  projectKeys,
  removeProjectMember,
  updateProject,
} from '@/lib/projects';
import { RepositorySection } from '@/components/github/repository-section';
import { listMembers, workspaceKeys } from '@/lib/workspaces';

/** Members, labels and the merged-PR rule. Managers and admins only (the API enforces it too). */
export function ProjectSettings({
  workspaceId,
  projectId,
}: {
  workspaceId: string;
  projectId: string;
}) {
  const queryClient = useQueryClient();
  const [labelName, setLabelName] = useState('');
  const [labelColor, setLabelColor] = useState('#3b82f6');
  const [labelErrors, setLabelErrors] = useState<Record<string, string>>({});

  const project = useQuery({
    queryKey: projectKeys.detail(workspaceId, projectId),
    queryFn: () => getProject(workspaceId, projectId),
  });
  const projectMembers = useQuery({
    queryKey: projectKeys.members(workspaceId, projectId),
    queryFn: () => listProjectMembers(workspaceId, projectId),
  });
  const workspaceMembers = useQuery({
    queryKey: workspaceKeys.members(workspaceId),
    queryFn: () => listMembers(workspaceId),
  });
  const labels = useQuery({
    queryKey: projectKeys.labels(workspaceId, projectId),
    queryFn: () => listLabels(workspaceId, projectId),
  });

  const refresh = (key: readonly unknown[]) => () =>
    queryClient.invalidateQueries({ queryKey: key });

  const add = useMutation({
    mutationFn: (userId: string) => addProjectMember(workspaceId, projectId, userId),
    onSuccess: refresh(projectKeys.members(workspaceId, projectId)),
  });
  const remove = useMutation({
    mutationFn: (userId: string) => removeProjectMember(workspaceId, projectId, userId),
    // Removing someone also unassigns their tasks, so the board must refresh too.
    onSuccess: refresh(projectKeys.detail(workspaceId, projectId)),
  });
  const addLabel = useMutation({
    mutationFn: (input: { name: string; color: string }) =>
      createLabel(workspaceId, projectId, input),
    onSuccess: async () => {
      setLabelName('');
      await refresh(projectKeys.labels(workspaceId, projectId))();
    },
  });
  const removeLabel = useMutation({
    mutationFn: (id: string) => deleteLabel(workspaceId, projectId, id),
    onSuccess: refresh(projectKeys.detail(workspaceId, projectId)),
  });
  const rule = useMutation({
    mutationFn: (status: TaskStatusName | null) =>
      updateProject(workspaceId, projectId, { onPrMergedStatus: status }),
    onSuccess: refresh(projectKeys.detail(workspaceId, projectId)),
  });

  const inProject = new Set(projectMembers.data?.members.map((m) => m.userId));
  const candidates = workspaceMembers.data?.members.filter((m) => !inProject.has(m.userId)) ?? [];
  const error = add.error ?? remove.error ?? addLabel.error ?? removeLabel.error ?? rule.error;

  function submitLabel(e: FormEvent) {
    e.preventDefault();
    const parsed = createLabelSchema.safeParse({ name: labelName, color: labelColor });
    if (!parsed.success) {
      setLabelErrors(toFieldErrors(parsed.error));
      return;
    }
    setLabelErrors({});
    addLabel.mutate(parsed.data);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Project settings</CardTitle>
        <CardDescription>
          Developers only see projects they belong to, and tasks can only be assigned to members.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {describeAuthError(error)}
          </p>
        )}

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Members</h3>
          <ul className="divide-y divide-black/[0.06] overflow-hidden rounded-xl ring-1 ring-black/[0.06]">
            {projectMembers.data?.members.map((m) => (
              <li
                key={m.userId}
                className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
              >
                <span>
                  {m.name} <span className="text-muted-foreground">{m.email}</span>
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={remove.isPending}
                  onClick={() => {
                    if (window.confirm(`Remove ${m.name}? Their tasks here become unassigned.`)) {
                      remove.mutate(m.userId);
                    }
                  }}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
          {candidates.length > 0 && (
            <div className="flex items-center gap-2">
              <NativeSelect
                aria-label="Add a workspace member to this project"
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) add.mutate(e.target.value);
                  e.target.value = '';
                }}
              >
                <option value="">Add a member…</option>
                {candidates.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Labels</h3>
          <ul className="flex flex-wrap gap-2">
            {labels.data?.labels.map((l) => (
              <li
                key={l.id}
                className="flex items-center gap-1 rounded-full py-0.5 pr-1 pl-2 text-xs text-white"
                style={{ backgroundColor: l.color }}
              >
                {l.name}
                <button
                  type="button"
                  aria-label={`Delete label ${l.name}`}
                  className="rounded-full px-1.5 hover:bg-black/20"
                  onClick={() => removeLabel.mutate(l.id)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          <form onSubmit={submitLabel} noValidate className="flex flex-wrap items-end gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="label-name">New label</Label>
              <Input
                id="label-name"
                value={labelName}
                onChange={(e) => setLabelName(e.target.value)}
                maxLength={30}
              />
            </div>
            <input
              type="color"
              aria-label="Label colour"
              value={labelColor}
              onChange={(e) => setLabelColor(e.target.value)}
              className="h-9 w-10 rounded border"
            />
            <Button type="submit" variant="outline" disabled={addLabel.isPending}>
              Add label
            </Button>
          </form>
          {(labelErrors.name || labelErrors.color) && (
            <p className="text-destructive text-sm">{labelErrors.name ?? labelErrors.color}</p>
          )}
        </section>

        <RepositorySection workspaceId={workspaceId} projectId={projectId} />

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">When a pull request is merged</h3>
          <NativeSelect
            aria-label="Move linked tasks when a pull request is merged"
            value={project.data?.project.onPrMergedStatus ?? ''}
            onChange={(e) => rule.mutate((e.target.value || null) as TaskStatusName | null)}
          >
            <option value="">Do nothing</option>
            {TASK_STATUSES.map((s) => (
              <option key={s} value={s}>
                Move linked tasks to {COLUMN_LABEL[s]}
              </option>
            ))}
          </NativeSelect>
          <p className="text-muted-foreground text-xs">
            Applied automatically once GitHub integration is connected (a later phase).
          </p>
        </section>
      </CardContent>
    </Card>
  );
}
