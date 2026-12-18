'use client';

import { motion } from 'framer-motion';
import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  type LabelDto,
  type ProjectMemberDto,
  type TaskActivityDto,
  type TaskDto,
  type TaskPriorityName,
  type TaskStatusName,
  type WorkspaceRoleName,
} from '@devflow/shared';
import { TaskGitHub } from '@/components/github/task-github';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { describeAuthError } from '@/lib/auth-errors';
import { COLUMN_LABEL, PRIORITY_LABEL } from '@/lib/board';
import {
  addComment,
  deleteComment,
  deleteTask,
  listComments,
  listTaskActivity,
  moveTask,
  projectKeys,
  updateTask,
} from '@/lib/projects';
import { atLeast } from '@/lib/workspaces';

interface Props {
  workspaceId: string;
  projectId: string;
  task: TaskDto;
  members: ProjectMemberDto[];
  labels: LabelDto[];
  myUserId: string;
  myRole: WorkspaceRoleName;
  onClose: () => void;
}

/** Mirrors the server rule, only to decide which controls to enable. The API is what enforces it. */
function canEditTask(task: TaskDto, userId: string, role: WorkspaceRoleName) {
  return (
    atLeast(role, 'MANAGER') ||
    task.creator.id === userId ||
    task.assignee === null ||
    task.assignee.id === userId
  );
}

const verb = (a: TaskActivityDto): string => {
  const m = a.meta ?? {};
  switch (a.type) {
    case 'TASK_CREATED':
      return 'created this task';
    case 'STATUS_CHANGED':
      return `moved it from ${COLUMN_LABEL[m.from as TaskStatusName]} to ${COLUMN_LABEL[m.to as TaskStatusName]}`;
    case 'PRIORITY_CHANGED':
      return `changed priority from ${String(m.from)} to ${String(m.to)}`;
    case 'ASSIGNEE_CHANGED':
      return `changed the assignee from ${String(m.from ?? 'nobody')} to ${String(m.to ?? 'nobody')}`;
    case 'TITLE_CHANGED':
      return `renamed it from "${String(m.from)}"`;
    case 'DESCRIPTION_CHANGED':
      return 'edited the description';
    case 'DUE_DATE_CHANGED':
      return 'changed the due date';
    case 'LABELS_CHANGED':
      return `changed labels (+${(m.added as string[]).join(', ') || 'none'} −${(m.removed as string[]).join(', ') || 'none'})`;
    case 'COMMENT_ADDED':
      return 'commented';
    default:
      return a.type.toLowerCase().replaceAll('_', ' ');
  }
};

export function TaskPanel({
  workspaceId,
  projectId,
  task,
  members,
  labels,
  myUserId,
  myRole,
  onClose,
}: Props) {
  const queryClient = useQueryClient();
  const editable = canEditTask(task, myUserId, myRole);
  const isManager = atLeast(myRole, 'MANAGER');
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description ?? '');
  const [comment, setComment] = useState('');

  // Switching to another card resets the drafts.
  useEffect(() => {
    setTitle(task.title);
    setDescription(task.description ?? '');
    setComment('');
  }, [task.id, task.title, task.description]);

  const refreshTasks = () =>
    queryClient.invalidateQueries({ queryKey: projectKeys.tasks(workspaceId, projectId) });

  const comments = useQuery({
    queryKey: projectKeys.comments(workspaceId, projectId, task.id),
    queryFn: () => listComments(workspaceId, projectId, task.id),
  });
  const activity = useQuery({
    queryKey: projectKeys.activity(workspaceId, projectId, task.id),
    queryFn: () => listTaskActivity(workspaceId, projectId, task.id),
  });

  const update = useMutation({
    mutationFn: (input: Parameters<typeof updateTask>[3]) =>
      updateTask(workspaceId, projectId, task.id, input),
    onSettled: refreshTasks,
  });
  const move = useMutation({
    mutationFn: (status: TaskStatusName) => moveTask(workspaceId, projectId, task.id, { status }),
    onSettled: refreshTasks,
  });
  const remove = useMutation({
    mutationFn: () => deleteTask(workspaceId, projectId, task.id),
    onSuccess: async () => {
      await refreshTasks();
      onClose();
    },
  });
  const post = useMutation({
    mutationFn: (body: string) => addComment(workspaceId, projectId, task.id, body),
    onSuccess: async () => {
      setComment('');
      await queryClient.invalidateQueries({
        queryKey: projectKeys.comments(workspaceId, projectId, task.id),
      });
    },
  });
  const removeComment = useMutation({
    mutationFn: (id: string) => deleteComment(workspaceId, projectId, task.id, id),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: projectKeys.comments(workspaceId, projectId, task.id),
      }),
  });

  // Any change (including a move) adds a history entry.
  useEffect(() => {
    void queryClient.invalidateQueries({
      queryKey: projectKeys.activity(workspaceId, projectId, task.id),
    });
  }, [task.updatedAt, task.status, queryClient, workspaceId, projectId, task.id]);

  const error = update.error ?? move.error ?? remove.error ?? post.error ?? removeComment.error;
  const assigneeOptions = isManager ? members : members.filter((m) => m.userId === myUserId);
  const labelIds = new Set(task.labels.map((l) => l.id));
  const canDelete = isManager || task.creator.id === myUserId;

  function saveTitle() {
    const next = title.trim();
    if (next && next !== task.title) update.mutate({ title: next });
    else setTitle(task.title);
  }
  function saveDescription() {
    if (description.trim() !== (task.description ?? '')) {
      update.mutate({ description: description.trim() || null });
    }
  }
  function toggleLabel(id: string) {
    const next = new Set(labelIds);
    if (!next.delete(id)) next.add(id);
    update.mutate({ labelIds: [...next] });
  }
  function submitComment(e: FormEvent) {
    e.preventDefault();
    if (comment.trim()) post.mutate(comment.trim());
  }

  return (
    <motion.aside
      role="dialog"
      aria-label={`Task ${task.key}`}
      initial={{ opacity: 0, x: 36 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ type: 'spring', stiffness: 320, damping: 34 }}
      className="glass glass-solid fixed inset-y-3 right-3 z-50 flex w-[calc(100%-1.5rem)] max-w-md flex-col gap-5 overflow-y-auto rounded-3xl p-6 shadow-[0_24px_70px_rgb(30_30_60/0.18)]"
    >
      <header className="flex items-center justify-between">
        <span className="bg-muted text-muted-foreground rounded-md px-2 py-1 font-mono text-xs font-semibold">
          {task.key}
        </span>
        <Button variant="outline" size="sm" onClick={onClose}>
          Close
        </Button>
      </header>

      {!editable && (
        <p className="bg-muted/60 rounded-xl p-3 text-xs">
          This task belongs to someone else, so you can read and comment but not change it.
        </p>
      )}

      <Input
        aria-label="Title"
        value={title}
        disabled={!editable}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={saveTitle}
        className="h-12 text-lg font-semibold tracking-[-0.01em]"
      />

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="task-status">Status</Label>
          <NativeSelect
            id="task-status"
            className="w-full"
            value={task.status}
            disabled={!editable || move.isPending}
            onChange={(e) => move.mutate(e.target.value as TaskStatusName)}
          >
            {TASK_STATUSES.map((s) => (
              <option key={s} value={s}>
                {COLUMN_LABEL[s]}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="task-priority">Priority</Label>
          <NativeSelect
            id="task-priority"
            className="w-full"
            value={task.priority}
            disabled={!editable}
            onChange={(e) => update.mutate({ priority: e.target.value as TaskPriorityName })}
          >
            {TASK_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABEL[p]}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="task-assignee">Assignee</Label>
          <NativeSelect
            id="task-assignee"
            className="w-full"
            value={task.assignee?.id ?? ''}
            disabled={!editable}
            onChange={(e) => update.mutate({ assigneeId: e.target.value || null })}
          >
            <option value="">Unassigned</option>
            {assigneeOptions.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="task-due">Due date</Label>
          <Input
            id="task-due"
            type="date"
            value={task.dueDate ? task.dueDate.slice(0, 10) : ''}
            disabled={!editable}
            onChange={(e) => update.mutate({ dueDate: e.target.value || null })}
          />
        </div>
      </div>

      {labels.length > 0 && (
        <fieldset className="space-y-1.5" disabled={!editable}>
          <legend className="text-sm font-medium">Labels</legend>
          <div className="flex flex-wrap gap-2">
            {labels.map((l) => (
              <label key={l.id} className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={labelIds.has(l.id)}
                  onChange={() => toggleLabel(l.id)}
                />
                <span
                  className="rounded-full px-2 py-0.5 text-xs text-white"
                  style={{ backgroundColor: l.color }}
                >
                  {l.name}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="task-description">Description</Label>
        <textarea
          id="task-description"
          rows={4}
          value={description}
          disabled={!editable}
          onChange={(e) => setDescription(e.target.value)}
          onBlur={saveDescription}
          className="border-input bg-background w-full bg-muted/60 rounded-xl p-3 text-sm disabled:opacity-50"
        />
      </div>

      {error && (
        <p role="alert" className="text-destructive text-sm">
          {describeAuthError(error)}
        </p>
      )}

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Comments</h3>
        {comments.data?.comments.length === 0 && (
          <p className="text-muted-foreground text-sm">No comments yet.</p>
        )}
        <ul className="space-y-2">
          {comments.data?.comments.map((c) => (
            <li key={c.id} className="bg-muted/60 rounded-xl p-3 text-sm">
              <div className="text-muted-foreground flex items-center justify-between text-xs">
                <span>
                  {c.author.name} · {new Date(c.createdAt).toLocaleString()}
                </span>
                {(c.author.id === myUserId || isManager) && (
                  <button
                    type="button"
                    className="underline decoration-black/25 underline-offset-4 hover:decoration-current"
                    onClick={() => removeComment.mutate(c.id)}
                  >
                    Delete
                  </button>
                )}
              </div>
              <p className="mt-1 break-words whitespace-pre-wrap">{c.body}</p>
            </li>
          ))}
        </ul>
        <form onSubmit={submitComment} className="space-y-2">
          <textarea
            aria-label="Add a comment"
            rows={2}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Write a comment"
            className="border-input bg-background w-full bg-muted/60 rounded-xl p-3 text-sm"
          />
          <Button type="submit" size="sm" disabled={post.isPending || !comment.trim()}>
            Comment
          </Button>
        </form>
      </section>

      <TaskGitHub workspaceId={workspaceId} projectId={projectId} taskId={task.id} />

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">History</h3>
        <ul className="space-y-1 text-xs">
          {activity.data?.activity.map((a) => (
            <li key={a.id}>
              <span className="font-medium">{a.actor?.name ?? 'System'}</span> {verb(a)}{' '}
              <time className="text-muted-foreground" dateTime={a.createdAt}>
                · {new Date(a.createdAt).toLocaleString()}
              </time>
            </li>
          ))}
        </ul>
      </section>

      {canDelete && (
        <Button
          variant="outline"
          disabled={remove.isPending}
          onClick={() => {
            if (window.confirm(`Delete ${task.key}?`)) remove.mutate();
          }}
        >
          Delete task
        </Button>
      )}
    </motion.aside>
  );
}
