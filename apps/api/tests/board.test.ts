import { applyMove, columnId, computeDrop, groupByStatus, type TaskDto } from '@devflow/shared';

/** Minimal task factory: only the fields the board logic reads matter. */
let n = 0;
const task = (title: string, status: TaskDto['status'], position: number): TaskDto => ({
  id: title,
  key: `T-${++n}`,
  number: n,
  projectId: 'p',
  title,
  description: null,
  status,
  priority: 'MEDIUM',
  position,
  assignee: null,
  creator: { id: 'u', name: 'U' },
  dueDate: null,
  labels: [],
  createdAt: '',
  updatedAt: '',
});

const order = (tasks: TaskDto[], status: TaskDto['status']) =>
  groupByStatus(tasks)[status].map((t) => t.id);

/** Applies computeDrop + applyMove, exactly as the board does on drag end. */
function drop(tasks: TaskDto[], activeId: string, overId: string) {
  const target = computeDrop(tasks, activeId, overId);
  return { target, tasks: target ? applyMove(tasks, activeId, target) : tasks };
}

describe('board drop logic', () => {
  const base = () => [
    task('a', 'TODO', 1),
    task('b', 'TODO', 2),
    task('c', 'TODO', 3),
    task('x', 'DONE', 1),
    task('y', 'DONE', 2),
  ];

  it('groups by status and sorts by position', () => {
    const tasks = [task('late', 'TODO', 9), task('early', 'TODO', 1), task('mid', 'TODO', 5)];
    expect(order(tasks, 'TODO')).toEqual(['early', 'mid', 'late']);
  });

  it('dragging down within a column puts the card after the one it was dropped on', () => {
    const { target, tasks } = drop(base(), 'a', 'c');
    expect(target).toEqual({ status: 'TODO', afterTaskId: 'c' });
    expect(order(tasks, 'TODO')).toEqual(['b', 'c', 'a']);
  });

  it('dragging up within a column puts the card before the one it was dropped on', () => {
    const { target, tasks } = drop(base(), 'c', 'b');
    expect(target).toEqual({ status: 'TODO', afterTaskId: 'a' });
    expect(order(tasks, 'TODO')).toEqual(['a', 'c', 'b']);
  });

  it('dropping on the first card sends the card to the top', () => {
    const { target, tasks } = drop(base(), 'c', 'a');
    expect(target).toEqual({ status: 'TODO', afterTaskId: null });
    expect(order(tasks, 'TODO')).toEqual(['c', 'a', 'b']);
  });

  it('dragging to another column lands before the card dropped on', () => {
    const { target, tasks } = drop(base(), 'a', 'y');
    expect(target).toEqual({ status: 'DONE', afterTaskId: 'x' });
    expect(order(tasks, 'DONE')).toEqual(['x', 'a', 'y']);
    expect(order(tasks, 'TODO')).toEqual(['b', 'c']);
  });

  it('dropping on the top card of another column makes it the first', () => {
    const { target, tasks } = drop(base(), 'a', 'x');
    expect(target).toEqual({ status: 'DONE', afterTaskId: null });
    expect(order(tasks, 'DONE')).toEqual(['a', 'x', 'y']);
  });

  it('dropping on a column (empty space) means the bottom of that column', () => {
    const { target, tasks } = drop(base(), 'a', columnId('DONE'));
    expect(target).toEqual({ status: 'DONE', afterTaskId: undefined });
    expect(order(tasks, 'DONE')).toEqual(['x', 'y', 'a']);
  });

  it('dropping into an empty column works', () => {
    const { tasks } = drop(base(), 'a', columnId('IN_REVIEW'));
    expect(order(tasks, 'IN_REVIEW')).toEqual(['a']);
  });

  it('ignores a drop on itself, on nothing real, or on an unknown column', () => {
    expect(computeDrop(base(), 'a', 'a')).toBeNull();
    expect(computeDrop(base(), 'a', 'nope')).toBeNull();
    expect(computeDrop(base(), 'a', 'column:NOT_A_STATUS')).toBeNull();
    expect(computeDrop(base(), 'ghost', 'b')).toBeNull();
  });

  it('does not mutate the original list', () => {
    const tasks = base();
    const copy = JSON.stringify(tasks);
    drop(tasks, 'a', 'y');
    expect(JSON.stringify(tasks)).toBe(copy);
  });

  it('repeated moves keep a consistent order', () => {
    let tasks = base();
    for (const [active, over] of [
      ['a', 'c'],
      ['b', 'y'],
      ['x', columnId('TODO')],
      ['c', 'a'],
    ] as const) {
      tasks = drop(tasks, active, over).tasks;
    }
    const all = [...order(tasks, 'TODO'), ...order(tasks, 'DONE')].sort();
    expect(all).toEqual(['a', 'b', 'c', 'x', 'y']); // nothing lost or duplicated
  });
});
