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
import { motion } from 'framer-motion';
import { CalendarDays, Clock, Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { COLUMN_LABEL, PRIORITY_LABEL } from '@/lib/board';
import { describeAuthError } from '@/lib/auth-errors';
import { createTask, moveTask, projectKeys } from '@/lib/projects';

/** Priority is a quiet dot plus a word; colour only does work where urgency matters. */
const PRIORITY_DOT = {
  LOW: 'bg-[#a0a0aa]',
  MEDIUM: 'bg-[#0a6cdf]',
  HIGH: 'bg-[#f08a24]',
  URGENT: 'bg-[#ff3b30]',
} as const;

const STATUS_DOT: Record<TaskStatusName, string> = {
  BACKLOG: 'bg-[#a0a0aa]',
  TODO: 'bg-[#4aa8ff]',
  IN_PROGRESS: 'bg-[#0a6cdf]',
  IN_REVIEW: 'bg-[#a35ce6]',
  DONE: 'bg-[#2fb36b]',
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

/** Soft avatar tints from the design. The same person always gets the same one. */
const AVATARS = [
  ['#d8d3ff', '#3d2f99'],
  ['#bdf2cf', '#1d6b3a'],
  ['#ffd3b8', '#7a3a12'],
  ['#ffd1e6', '#8a1f56'],
  ['#c9e4ff', '#0a4a99'],
] as const;
function avatarTint(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATARS[h % AVATARS.length]!;
}

function CardBody({ task }: { task: TaskDto }) {
  const overdue = isOverdue(task);
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-xs font-semibold text-[#6b6b76]">{task.key}</span>
        <span className="flex items-center gap-1.5 text-xs text-[#3a3a44]">
          <span className={cn('size-[7px] rounded-full', PRIORITY_DOT[task.priority])} />
          {PRIORITY_LABEL[task.priority]}
        </span>
      </div>
      <p className="mt-2.5 line-clamp-2 text-[15px] leading-[1.4] font-medium tracking-[-0.01em] break-words">
        {task.title}
      </p>
      {task.labels.length > 0 && (
        <ul className="mt-2.5 flex flex-wrap gap-1.5">
          {task.labels.map((l) => (
            <li
              key={l.id}
              className="rounded-full px-2.5 py-[3px] text-xs font-medium"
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
      <div className="mt-2.5 flex min-h-[26px] items-center justify-between gap-2 text-xs">
        {task.dueDate ? (
          overdue ? (
            <span className="inline-flex items-center gap-[5px] rounded-full bg-[rgba(230,60,40,.1)] px-2.5 py-[3px] font-medium whitespace-nowrap text-[#b3261e]">
              <Clock className="size-3" />
              <span className="sr-only">Overdue, </span>
              {new Date(task.dueDate).toLocaleDateString(undefined, {
                day: 'numeric',
                month: 'short',
              })}
            </span>
          ) : (
            <span className="flex items-center gap-1 whitespace-nowrap text-[#3a3a44]">
              <CalendarDays className="size-3.5" />
              {new Date(task.dueDate).toLocaleDateString(undefined, {
                day: 'numeric',
                month: 'short',
              })}
            </span>
          )
        ) : (
          <span />
        )}
        {task.assignee ? (
          <span
            className="flex min-w-0 items-center gap-[7px] text-[#3a3a44]"
            title={task.assignee.name}
          >
            <span
              aria-hidden="true"
              className="grid size-6 shrink-0 place-items-center rounded-full text-[10px] font-semibold"
              style={{
                background: avatarTint(task.assignee.name)[0],
                color: avatarTint(task.assignee.name)[1],
              }}
            >
              {initials(task.assignee.name)}
            </span>
            <span className="hidden max-w-28 truncate @[200px]:inline">{task.assignee.name}</span>
          </span>
        ) : (
          <span className="text-[#6b6b76]">Unassigned</span>
        )}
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
        'flex cursor-grab list-none flex-col rounded-[18px] border border-black/[0.04] bg-white/90 p-3 shadow-[0_6px_18px_rgb(30_30_60/0.06)] transition-shadow duration-200 outline-none hover:shadow-[0_10px_26px_rgb(30_30_60/0.1)] focus-visible:ring-4 focus-visible:ring-ring/20 active:cursor-grabbing',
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
        className="text-[#5f5f6b] hover:text-foreground flex h-11 w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-black/[0.12] text-sm transition-colors outline-none hover:border-black/20 hover:bg-white/50 focus-visible:ring-4 focus-visible:ring-ring/15"
      >
        <Plus className="size-4" />
        Add task
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="space-y-2.5">
      <input
        ref={input}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
        placeholder="What needs doing?"
        aria-label="New task title"
        maxLength={200}
        className="placeholder:text-muted-foreground h-11 w-full rounded-2xl border border-black/[0.08] bg-white/85 px-3.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-4 focus-visible:ring-ring/15"
      />
      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={pending || !title.trim()}
          className="bg-foreground text-background h-9 rounded-full px-4 text-[13px] font-medium transition-[opacity,transform] hover:bg-foreground/85 active:scale-[0.98] disabled:opacity-50"
        >
          Add
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="text-muted-foreground hover:text-foreground h-9 rounded-full px-3 text-[13px] font-medium"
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
  index,
}: {
  index: number;
  status: TaskStatusName;
  tasks: TaskDto[];
  disabled: boolean;
  onOpen: (id: string) => void;
  onAdd: (status: TaskStatusName, title: string) => void;
  adding: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: columnId(status) });
  return (
    <motion.section
      aria-label={COLUMN_LABEL[status]}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1], delay: 0.05 * index }}
      className={cn(
        'glass glass-flat @container flex min-w-0 flex-col gap-3 rounded-3xl p-3 transition-[background-color,box-shadow] duration-200',
        isOver && '!bg-white/85 ring-2 ring-primary/30',
      )}
    >
      <h2 className="flex items-center gap-2 px-1.5 pt-1 pb-0.5 text-sm font-semibold">
        <span className={cn('size-2 rounded-full', STATUS_DOT[status])} />
        {COLUMN_LABEL[status]}
        <span className="ml-auto grid h-[22px] min-w-6 place-items-center rounded-full bg-black/[0.06] px-[7px] text-xs font-semibold text-[#3a3a44]">
          {tasks.length}
        </span>
      </h2>
      <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
        <ul ref={setNodeRef} className="flex min-h-10 flex-1 flex-col gap-3">
          {tasks.map((t) => (
            <TaskCard key={t.id} task={t} disabled={disabled} onOpen={onOpen} />
          ))}
        </ul>
      </SortableContext>
      <AddTask pending={adding} onAdd={(title) => onAdd(status, title)} />
    </motion.section>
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
        {/* Five equal columns that share the width. When the screen is too narrow for that, they keep a minimum width and the board scrolls. */}
        <div className="grid auto-cols-[minmax(176px,1fr)] grid-flow-col items-stretch gap-3 overflow-x-auto pb-6">
          {TASK_STATUSES.map((status, index) => (
            <Column
              key={status}
              index={index}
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
            <div className="w-[260px] rotate-1 cursor-grabbing rounded-[18px] border border-black/[0.04] bg-white p-3.5 shadow-[0_24px_50px_rgb(30_30_60/0.18)]">
              <CardBody task={active} />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
