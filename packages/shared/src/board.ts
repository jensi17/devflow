import { TASK_STATUSES, type TaskDto, type TaskStatusName } from './project';

/** Prefix for column droppable ids, so a column id can never be mistaken for a task id. */
export const COLUMN_PREFIX = 'column:';
export const columnId = (status: TaskStatusName) => `${COLUMN_PREFIX}${status}`;

const byPosition = (a: TaskDto, b: TaskDto) => a.position - b.position || a.number - b.number;

export function groupByStatus(tasks: TaskDto[]): Record<TaskStatusName, TaskDto[]> {
  const groups = Object.fromEntries(TASK_STATUSES.map((s) => [s, [] as TaskDto[]])) as Record<
    TaskStatusName,
    TaskDto[]
  >;
  for (const task of tasks) groups[task.status].push(task);
  for (const status of TASK_STATUSES) groups[status].sort(byPosition);
  return groups;
}

export interface DropTarget {
  status: TaskStatusName;
  /** null = top of the column, undefined = bottom, otherwise directly below this card. */
  afterTaskId: string | null | undefined;
}

/**
 * Turns "dragged card X was released over Y" into a target column and a neighbour.
 * `overId` is either a column (`column:STATUS`) or another card.
 *
 * Dropping on a card in the same column follows list-reordering convention: moving down puts the
 * card after the one it was dropped on, moving up puts it before it. In another column it goes
 * before the card it was dropped on. Dropping on a column's empty space means the bottom.
 */
export function computeDrop(tasks: TaskDto[], activeId: string, overId: string): DropTarget | null {
  const active = tasks.find((t) => t.id === activeId);
  if (!active) return null;
  const groups = groupByStatus(tasks);

  if (overId.startsWith(COLUMN_PREFIX)) {
    const status = overId.slice(COLUMN_PREFIX.length) as TaskStatusName;
    if (!TASK_STATUSES.includes(status)) return null;
    return { status, afterTaskId: undefined };
  }

  const over = tasks.find((t) => t.id === overId);
  if (!over || over.id === active.id) return null;

  const column = groups[over.status].filter((t) => t.id !== active.id);
  const overIndex = column.findIndex((t) => t.id === over.id);
  const movingDown =
    over.status === active.status &&
    groups[active.status].findIndex((t) => t.id === active.id) <
      groups[over.status].findIndex((t) => t.id === over.id);

  const afterIndex = movingDown ? overIndex : overIndex - 1;
  return { status: over.status, afterTaskId: afterIndex < 0 ? null : column[afterIndex]!.id };
}

/** Gap used at the ends of a column. Must equal RENUMBER_STEP in the API's task repository. */
const END_STEP = 1024;

/**
 * Applies a move to a local copy of the list (optimistic update). The position uses the same
 * rule as the server (midpoint between neighbours, a fixed step at the ends), so the card does
 * not jump when the server's answer arrives.
 */
export function applyMove(tasks: TaskDto[], activeId: string, target: DropTarget): TaskDto[] {
  const column = groupByStatus(tasks)[target.status].filter((t) => t.id !== activeId);
  let index = column.length;
  if (target.afterTaskId === null) index = 0;
  else if (target.afterTaskId !== undefined) {
    const at = column.findIndex((t) => t.id === target.afterTaskId);
    if (at === -1) return tasks;
    index = at + 1;
  }
  const prev = column[index - 1]?.position;
  const next = column[index]?.position;
  const position =
    prev === undefined && next === undefined
      ? END_STEP
      : prev === undefined
        ? next! - END_STEP
        : next === undefined
          ? prev + END_STEP
          : (prev + next) / 2;

  return tasks.map((t) => (t.id === activeId ? { ...t, status: target.status, position } : t));
}
