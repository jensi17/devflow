'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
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
import { CalendarDays, Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { COLUMN_LABEL, PRIORITY_LABEL } from '@/lib/board';
import { describeAuthError } from '@/lib/auth-errors';
import { createTask, moveTask, projectKeys } from '@/lib/projects';

/** Priority is a quiet dot plus a word; colour only does work where urgency matters. */
const PRIORITY_DOT = {
  LOW: 'bg-[#8e8e93]',
  MEDIUM: 'bg-[#0071e3]',
  HIGH: 'bg-[#ff9500]',
  URGENT: 'bg-[#ff3b30]',
} as const;

const STATUS_DOT: Record<TaskStatusName, string> = {
  BACKLOG: 'bg-[#aeaeb2]',
  TODO: 'bg-[#5ac8fa]',
  IN_PROGRESS: 'bg-[#0071e3]',
  IN_REVIEW: 'bg-[#af52de]',
  DONE: 'bg-[#34c759]',
};

const isOverdue = (task: TaskDto) =>
  task.dueDate !== null && task.status !== 'DONE' && new Date(task.dueDate).getTime() < Date.now();

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');

function CardBody({ task }: { task: TaskDto }) {
  const overdue = isOverdue(task);
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground font-mono text-[11px] font-medium">{task.key}</span>
        <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
          <span className={cn('size-1.5 rounded-full', PRIORITY_DOT[task.priority])} />
          {PRIORITY_LABEL[task.priority]}
        </span>
      </div>
      <p className="mt-1.5 text-[14px] leading-snug font-medium break-words">{task.title}</p>
      {task.labels.length > 0 && (
        <ul className="mt-2.5 flex flex-wrap gap-1">
          {task.labels.map((l) => (
            <li
              key={l.id}
              className="rounded-full px-2 py-0.5 text-[11px] font-medium"
              style={{
                backgroundColor: `color-mix(in oklch, ${l.color} 14%, white)`,
                color: `color-mix(in oklch, ${l.color} 72%, black)`,
              }}
            >
              {l.name}
            </li>
          ))}
        </ul>
      )}
      {(task.dueDate || task.assignee) && (
        <div className="mt-3 flex items-center justify-between gap-2 text-xs">
          {task.dueDate ? (
            <span
              className={cn(
                'flex items-center gap-1',
                overdue ? 'font-medium text-[#d70015]' : 'text-muted-foreground',
              )}
            >
              <CalendarDays className="size-3.5" />
              {overdue ? 'Overdue · ' : ''}
              {new Date(task.dueDate).toLocaleDateString(undefined, {
                day: 'numeric',
                month: 'short',
              })}
            </span>
          ) : (
            <span />
          )}
          {task.assignee && (
            <span className="flex min-w-0 items-center gap-1.5">
              <span
                aria-hidden="true"
                className="bg-primary/10 text-primary grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-semibold"
              >
                {initials(task.assignee.name)}
              </span>
              <span className="text-muted-foreground max-w-24 truncate">{task.assignee.name}</span>
            </span>
          )}
        </div>
      )}
      {!task.assignee && <p className="text-muted-foreground/70 mt-2 text-xs">Unassigned</p>}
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
        'bg-card cursor-pointer list-none rounded-xl p-3.5 shadow-[0_1px_2px_rgb(0_0_0/0.04)] ring-1 ring-black/[0.06] transition-shadow duration-200 outline-none hover:shadow-lift focus-visible:ring-2 focus-visible:ring-ring',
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

/** Collapsed to a single quiet row until you want it; Enter adds and keeps the field open for the next one. */
function AddTask({ onAdd, pending }: { onAdd: (title: string) => void; pending: boolean }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;
    onAdd(trimmed);
    setTitle('');
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-muted-foreground hover:text-foreground flex h-9 items-center gap-1.5 rounded-lg px-2 text-[13px] font-medium transition-colors outline-none hover:bg-black/[0.05] focus-visible:ring-3 focus-visible:ring-ring/30"
      >
        <Plus className="size-4" />
        Add task
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="space-y-2">
      <input
        ref={input}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
        placeholder="What needs doing?"
        aria-label="New task title"
        maxLength={200}
        className="border-input bg-card placeholder:text-muted-foreground h-10 w-full rounded-xl border px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25"
      />
      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={pending || !title.trim()}
          className="bg-primary text-primary-foreground h-8 rounded-lg px-3 text-[13px] font-medium transition-[opacity,transform] hover:bg-[#0077ed] active:scale-[0.98] disabled:opacity-50"
        >
          Add
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="text-muted-foreground hover:text-foreground h-8 rounded-lg px-2 text-[13px] font-medium"
        >
          Cancel
        </button>
      </div>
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
        'flex w-[292px] shrink-0 flex-col gap-2.5 rounded-2xl bg-black/[0.035] p-2.5 transition-colors duration-200',
        isOver && 'bg-primary/[0.07] ring-1 ring-primary/25',
      )}
    >
      <h2 className="flex items-center gap-2 px-1.5 pt-0.5 text-[13px] font-semibold">
        <span className={cn('size-2 rounded-full', STATUS_DOT[status])} />
        {COLUMN_LABEL[status]}
        <span className="text-muted-foreground ml-auto rounded-full bg-black/[0.06] px-2 py-px text-xs font-medium">
          {tasks.length}
        </span>
      </h2>
      <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
        <ul ref={setNodeRef} className="flex min-h-10 flex-col gap-2">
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
        <p className="text-muted-foreground text-[13px]">Clear the filters to drag cards.</p>
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        accessibility={{ announcements }}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => setActiveId(null)}
      >
        <div className="-mx-4 flex items-start gap-3 overflow-x-auto px-4 pb-6 sm:-mx-6 sm:px-6">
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
            <div className="bg-card w-[270px] rotate-1 cursor-grabbing rounded-xl p-3.5 shadow-float ring-1 ring-black/[0.08]">
              <CardBody task={active} />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
