'use client';

import { useState, type FormEvent } from 'react';
import {
  closestCorners,
  type Announcements,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  applyMove,
  COLUMN_PREFIX,
  columnId,
  computeDrop,
  groupByStatus,
  TASK_STATUSES,
  type DropTarget,
  type TaskDto,
  type TaskStatusName,
} from '@devflow/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { COLUMN_LABEL, PRIORITY_LABEL } from '@/lib/board';
import { describeAuthError } from '@/lib/auth-errors';
import { createTask, moveTask, projectKeys } from '@/lib/projects';

const PRIORITY_STYLE = {
  LOW: 'bg-slate-100 text-slate-700',
  MEDIUM: 'bg-blue-100 text-blue-800',
  HIGH: 'bg-amber-100 text-amber-800',
  URGENT: 'bg-red-100 text-red-800',
} as const;

const isOverdue = (task: TaskDto) =>
  task.dueDate !== null && task.status !== 'DONE' && new Date(task.dueDate).getTime() < Date.now();

function CardBody({ task }: { task: TaskDto }) {
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground font-mono text-xs">{task.key}</span>
        <span className={cn('rounded px-1.5 py-0.5 text-xs', PRIORITY_STYLE[task.priority])}>
          {PRIORITY_LABEL[task.priority]}
        </span>
      </div>
      <p className="mt-1 text-sm font-medium break-words">{task.title}</p>
      {task.labels.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1">
          {task.labels.map((l) => (
            <li
              key={l.id}
              className="rounded-full px-2 py-0.5 text-xs text-white"
              style={{ backgroundColor: l.color }}
            >
              {l.name}
            </li>
          ))}
        </ul>
      )}
      <div className="text-muted-foreground mt-2 flex items-center justify-between text-xs">
        <span className={cn(isOverdue(task) && 'font-medium text-red-600')}>
          {task.dueDate ? `Due ${new Date(task.dueDate).toLocaleDateString()}` : ''}
        </span>
        <span>{task.assignee ? task.assignee.name : 'Unassigned'}</span>
      </div>
    </>
  );
}

function TaskCard({
  task,
  disabled,
  onOpen,
}: {
  task: TaskDto;
  disabled: boolean;
  onOpen: (id: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    disabled,
  });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        'bg-background cursor-pointer list-none rounded-md border p-3 shadow-sm',
        isDragging && 'opacity-40',
      )}
      onClick={() => onOpen(task.id)}
      {...attributes}
      {...listeners}
      aria-label={`${task.key} ${task.title}`}
    >
      <CardBody task={task} />
    </li>
  );
}

function AddTask({ onAdd, pending }: { onAdd: (title: string) => void; pending: boolean }) {
  const [title, setTitle] = useState('');
  function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;
    onAdd(trimmed);
    setTitle('');
  }
  return (
    <form onSubmit={submit} className="flex gap-1">
      <Input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Add a task"
        aria-label="New task title"
        maxLength={200}
        className="h-8"
      />
      <Button type="submit" size="sm" variant="outline" disabled={pending || !title.trim()}>
        Add
      </Button>
    </form>
  );
}

function Column({
  status,
  tasks,
  disabled,
  onOpen,
  onAdd,
  adding,
}: {
  status: TaskStatusName;
  tasks: TaskDto[];
  disabled: boolean;
  onOpen: (id: string) => void;
  onAdd: (status: TaskStatusName, title: string) => void;
  adding: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: columnId(status) });
  return (
    <section
      aria-label={COLUMN_LABEL[status]}
      className={cn(
        'bg-muted/50 flex w-64 shrink-0 flex-col gap-2 rounded-lg p-2',
        isOver && 'bg-muted',
      )}
    >
      <h2 className="flex items-center justify-between px-1 text-sm font-semibold">
        {COLUMN_LABEL[status]}
        <span className="text-muted-foreground font-normal">{tasks.length}</span>
      </h2>
      <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
        <ul ref={setNodeRef} className="flex min-h-12 flex-col gap-2">
          {tasks.map((t) => (
            <TaskCard key={t.id} task={t} disabled={disabled} onOpen={onOpen} />
          ))}
        </ul>
      </SortableContext>
      <AddTask pending={adding} onAdd={(title) => onAdd(status, title)} />
    </section>
  );
}

interface BoardProps {
  workspaceId: string;
  projectId: string;
  tasks: TaskDto[];
  /** Tasks currently hidden by a filter. Dragging is off then, since neighbours may be hidden. */
  filtered: boolean;
  onOpen: (id: string) => void;
}

export function Board({ workspaceId, projectId, tasks, filtered, onOpen }: BoardProps) {
  const queryClient = useQueryClient();
  const [activeId, setActiveId] = useState<string | null>(null);
  const key = projectKeys.tasks(workspaceId, projectId);

  const sensors = useSensors(
    // A small movement threshold lets a plain click open the task instead of starting a drag.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const move = useMutation({
    mutationFn: (v: { taskId: string; target: DropTarget }) =>
      moveTask(workspaceId, projectId, v.taskId, {
        status: v.target.status,
        afterTaskId: v.target.afterTaskId,
      }),
    // Optimistic: the card moves immediately; if the server refuses, it snaps back.
    onMutate: async (v) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<{ tasks: TaskDto[] }>(key);
      if (previous) {
        queryClient.setQueryData(key, {
          tasks: applyMove(previous.tasks, v.taskId, v.target),
        });
      }
      return { previous };
    },
    onError: (_err, _v, rollback) => {
      if (rollback?.previous) queryClient.setQueryData(key, rollback.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });

  const add = useMutation({
    mutationFn: (v: { status: TaskStatusName; title: string }) =>
      createTask(workspaceId, projectId, v),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });

  const groups = groupByStatus(tasks);
  const active = activeId ? tasks.find((t) => t.id === activeId) : undefined;

  // Screen-reader text: dnd-kit's default would read out raw ids.
  const nameOf = (id: string | number) => {
    const text = String(id);
    if (text.startsWith(COLUMN_PREFIX)) {
      return `${COLUMN_LABEL[text.slice(COLUMN_PREFIX.length) as TaskStatusName]} column`;
    }
    const task = tasks.find((t) => t.id === text);
    return task ? `${task.key} ${task.title}` : 'a card';
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${nameOf(active.id)}.`,
    onDragOver: ({ active, over }) =>
      over ? `${nameOf(active.id)} is over ${nameOf(over.id)}.` : undefined,
    onDragEnd: ({ active, over }) =>
      over
        ? `Dropped ${nameOf(active.id)} on ${nameOf(over.id)}.`
        : `Dropped ${nameOf(active.id)}.`,
    onDragCancel: ({ active }) => `Cancelled moving ${nameOf(active.id)}.`,
  };

  function onDragStart(e: DragStartEvent) {
    setActiveId(String(e.active.id));
  }

  function onDragEnd(e: DragEndEvent) {
    setActiveId(null);
    if (!e.over) return;
    const target = computeDrop(tasks, String(e.active.id), String(e.over.id));
    if (target) move.mutate({ taskId: String(e.active.id), target });
  }

  return (
    <div className="space-y-2">
      {(move.error || add.error) && (
        <p role="alert" className="text-destructive text-sm">
          {describeAuthError(move.error ?? add.error)}
        </p>
      )}
      {filtered && (
        <p className="text-muted-foreground text-xs">Clear the filters to drag cards.</p>
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        accessibility={{ announcements }}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => setActiveId(null)}
      >
        <div className="flex gap-3 overflow-x-auto pb-4">
          {TASK_STATUSES.map((status) => (
            <Column
              key={status}
              status={status}
              tasks={groups[status]}
              disabled={filtered}
              onOpen={onOpen}
              onAdd={(s, title) => add.mutate({ status: s, title })}
              adding={add.isPending}
            />
          ))}
        </div>
        <DragOverlay>
          {active ? (
            <div className="bg-background w-64 rounded-md border p-3 shadow-lg">
              <CardBody task={active} />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
