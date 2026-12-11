import { resetDatabase } from './helpers/db';
import {
  call,
  makeProject,
  makeTask,
  makeTeam,
  prisma,
  makeUser,
  makeWorkspace,
} from './helpers/world';

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

type Team = Awaited<ReturnType<typeof makeTeam>>;

async function board(team: Team, status?: string) {
  const res = await call(
    'get',
    `${team.base}/tasks${status ? `?status=${status}` : ''}`,
    team.manager,
  );
  return res.body.data.tasks as {
    id: string;
    key: string;
    title: string;
    status: string;
    position: number;
  }[];
}
const titles = async (team: Team, status: string) =>
  (await board(team, status)).map((t) => t.title);

describe('creating tasks', () => {
  it('numbers tasks per project and exposes KEY-number', async () => {
    const team = await makeTeam('DEV');
    const other = await makeProject(team.ws.id, team.manager, 'WEB');

    const first = await makeTask(team.base, team.dev, { title: 'One' });
    const second = await makeTask(team.base, team.manager, { title: 'Two' });
    const web = await makeTask(`/workspaces/${team.ws.id}/projects/${other.id}`, team.manager);

    expect(first.res.status).toBe(201);
    expect(first.task).toMatchObject({ key: 'DEV-1', number: 1 });
    expect(second.task.key).toBe('DEV-2');
    expect(web.task.key).toBe('WEB-1'); // independent sequence per project
    expect(first.res.body.data.task).toMatchObject({
      status: 'BACKLOG',
      priority: 'MEDIUM',
      assignee: null,
      creator: { id: team.dev.id },
    });
  });

  it('concurrent creates never share a number', async () => {
    const team = await makeTeam();
    const results = await Promise.all(
      Array.from({ length: 15 }, (_, i) => makeTask(team.base, team.manager, { title: `T${i}` })),
    );
    expect(results.every((r) => r.res.status === 201)).toBe(true);
    const numbers = results.map((r) => r.task.number).sort((a, b) => a - b);
    expect(numbers).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    expect(
      (await prisma.project.findUniqueOrThrow({ where: { id: team.project.id } })).nextTaskNumber,
    ).toBe(16);
  });

  it('new tasks go to the bottom of their column', async () => {
    const team = await makeTeam();
    await makeTask(team.base, team.manager, { title: 'a', status: 'TODO' });
    await makeTask(team.base, team.manager, { title: 'b', status: 'TODO' });
    await makeTask(team.base, team.manager, { title: 'c', status: 'DONE' });
    expect(await titles(team, 'TODO')).toEqual(['a', 'b']);
  });

  it('validates input and records a TASK_CREATED entry', async () => {
    const team = await makeTeam();
    expect((await makeTask(team.base, team.dev, { title: '   ' })).res.status).toBe(400);
    expect((await makeTask(team.base, team.dev, { title: 'x'.repeat(201) })).res.status).toBe(400);
    expect((await makeTask(team.base, team.dev, { priority: 'HUGE' })).res.status).toBe(400);
    expect((await makeTask(team.base, team.dev, { dueDate: 'tomorrow' })).res.status).toBe(400);

    const { task } = await makeTask(team.base, team.dev, { title: 'ok', dueDate: '2027-01-31' });
    const log = await call('get', `${team.base}/tasks/${task.id}/activity`, team.dev);
    expect(log.body.data.activity.map((a: { type: string }) => a.type)).toEqual(['TASK_CREATED']);
  });

  it('cannot create a task in a project you cannot see', async () => {
    const team = await makeTeam('ONE');
    const hidden = await makeProject(team.ws.id, team.manager, 'TWO');
    const res = await makeTask(`/workspaces/${team.ws.id}/projects/${hidden.id}`, team.dev);
    expect(res.res.status).toBe(404);
  });
});

describe('assignees and labels belong to the project', () => {
  it('rejects an assignee who is not a project member (even if in the workspace)', async () => {
    const team = await makeTeam();
    const result = await makeTask(team.base, team.manager, { assigneeId: team.admin.id }); // admin not on project
    expect(result.res.status).toBe(400);
    expect(result.res.body.error.code).toBe('ASSIGNEE_NOT_IN_PROJECT');
    expect(
      (await makeTask(team.base, team.manager, { assigneeId: team.outsider.id })).res.status,
    ).toBe(400);
  });

  it('managers can assign any project member; developers only themselves', async () => {
    const team = await makeTeam();
    expect((await makeTask(team.base, team.manager, { assigneeId: team.dev2.id })).res.status).toBe(
      201,
    );
    expect((await makeTask(team.base, team.dev, { assigneeId: team.dev.id })).res.status).toBe(201);
    expect((await makeTask(team.base, team.dev, { assigneeId: team.dev2.id })).res.status).toBe(
      403,
    );
  });

  it('rejects labels from another project', async () => {
    const team = await makeTeam('AAA');
    const other = await makeProject(team.ws.id, team.manager, 'BBB');
    const foreign = await prisma.label.create({
      data: { projectId: other.id, name: 'x', color: '#111111' },
    });
    const res = await makeTask(team.base, team.manager, { labelIds: [foreign.id] });
    expect([res.res.status, res.res.body.error.code]).toEqual([400, 'INVALID_LABEL']);
  });

  it('attaches labels on create and replaces them on update, with history', async () => {
    const team = await makeTeam();
    const bug = await prisma.label.create({
      data: { projectId: team.project.id, name: 'bug', color: '#d73a4a' },
    });
    const feat = await prisma.label.create({
      data: { projectId: team.project.id, name: 'feat', color: '#0e8a16' },
    });

    const { task, res } = await makeTask(team.base, team.manager, { labelIds: [bug.id, bug.id] });
    expect(res.body.data.task.labels.map((l: { name: string }) => l.name)).toEqual(['bug']);

    const upd = await call('patch', `${team.base}/tasks/${task.id}`, team.manager).send({
      labelIds: [feat.id],
    });
    expect(upd.body.data.task.labels.map((l: { name: string }) => l.name)).toEqual(['feat']);
    const log = await call('get', `${team.base}/tasks/${task.id}/activity`, team.manager);
    expect(log.body.data.activity[0]).toMatchObject({
      type: 'LABELS_CHANGED',
      meta: { added: ['feat'], removed: ['bug'] },
    });
  });
});

describe('reading tasks', () => {
  it('filters by status, assignee and title search, and hides deleted tasks', async () => {
    const team = await makeTeam();
    await makeTask(team.base, team.manager, {
      title: 'Fix login bug',
      status: 'TODO',
      assigneeId: team.dev.id,
    });
    await makeTask(team.base, team.manager, { title: 'Write docs', status: 'DONE' });
    const gone = await makeTask(team.base, team.manager, { title: 'Removed', status: 'TODO' });
    await call('delete', `${team.base}/tasks/${gone.task.id}`, team.manager);

    const get = async (qs: string) =>
      (await call('get', `${team.base}/tasks${qs}`, team.dev)).body.data.tasks.map(
        (t: { title: string }) => t.title,
      );
    expect((await get('')).sort()).toEqual(['Fix login bug', 'Write docs']);
    expect(await get('?status=TODO')).toEqual(['Fix login bug']);
    expect(await get(`?assigneeId=${team.dev.id}`)).toEqual(['Fix login bug']);
    expect(await get('?q=DOCS')).toEqual(['Write docs']);
    expect((await call('get', `${team.base}/tasks?status=NOPE`, team.dev)).status).toBe(400);
  });

  it('a task id from another project (same workspace) is not reachable through this one', async () => {
    const team = await makeTeam('AAA');
    const other = await makeProject(team.ws.id, team.manager, 'BBB');
    const baseB = `/workspaces/${team.ws.id}/projects/${other.id}`;
    const { task } = await makeTask(baseB, team.manager);

    for (const [method, suffix] of [
      ['get', ''],
      ['patch', ''],
      ['delete', ''],
      ['post', '/move'],
      ['get', '/comments'],
      ['get', '/activity'],
    ] as const) {
      const res = await call(method, `${team.base}/tasks/${task.id}${suffix}`, team.manager).send(
        method === 'patch' ? { title: 'x' } : method === 'post' ? { status: 'DONE' } : undefined,
      );
      expect([method, suffix, res.status]).toEqual([method, suffix, 404]);
    }
    expect((await call('get', `${baseB}/tasks/${task.id}`, team.manager)).status).toBe(200);
  });

  it('malformed ids are a 404', async () => {
    const team = await makeTeam();
    expect((await call('get', `${team.base}/tasks/nope`, team.manager)).status).toBe(404);
  });
});

describe('editing permissions', () => {
  it('developers edit tasks they created, are assigned to, or that are unassigned; not others', async () => {
    const team = await makeTeam();
    const mine = await makeTask(team.base, team.dev, { title: 'mine' });
    const theirs = await makeTask(team.base, team.manager, {
      title: 'theirs',
      assigneeId: team.dev2.id,
    });
    const free = await makeTask(team.base, team.manager, { title: 'free' });
    const assignedToMe = await makeTask(team.base, team.manager, {
      title: 'assigned',
      assigneeId: team.dev.id,
    });

    const edit = (id: string) =>
      call('patch', `${team.base}/tasks/${id}`, team.dev).send({ priority: 'HIGH' });
    expect((await edit(mine.task.id)).status).toBe(200);
    expect((await edit(free.task.id)).status).toBe(200);
    expect((await edit(assignedToMe.task.id)).status).toBe(200);
    expect((await edit(theirs.task.id)).status).toBe(403);

    const move = await call('post', `${team.base}/tasks/${theirs.task.id}/move`, team.dev).send({
      status: 'DONE',
    });
    expect(move.status).toBe(403);
    expect(
      (
        await call('patch', `${team.base}/tasks/${theirs.task.id}`, team.manager).send({
          priority: 'LOW',
        })
      ).status,
    ).toBe(200);
  });

  it('records one history entry per real change and none for a no-op', async () => {
    const team = await makeTeam();
    const { task } = await makeTask(team.base, team.manager, { title: 'Old', priority: 'LOW' });
    const patch = (b: object) =>
      call('patch', `${team.base}/tasks/${task.id}`, team.manager).send(b);

    await patch({ title: 'New', priority: 'HIGH', assigneeId: team.dev.id, dueDate: '2027-02-01' });
    await patch({ title: 'New', priority: 'HIGH' }); // nothing changed
    await patch({ assigneeId: null });

    const log = await call('get', `${team.base}/tasks/${task.id}/activity`, team.manager);
    const types = log.body.data.activity.map((a: { type: string }) => a.type).sort();
    expect(types).toEqual(
      [
        'ASSIGNEE_CHANGED',
        'ASSIGNEE_CHANGED',
        'DUE_DATE_CHANGED',
        'PRIORITY_CHANGED',
        'TASK_CREATED',
        'TITLE_CHANGED',
      ].sort(),
    );
    const titleEntry = log.body.data.activity.find(
      (a: { type: string }) => a.type === 'TITLE_CHANGED',
    );
    expect(titleEntry).toMatchObject({
      meta: { from: 'Old', to: 'New' },
      actor: { id: team.manager.id },
    });
  });

  it('status and position cannot be changed through PATCH', async () => {
    const team = await makeTeam();
    const { task } = await makeTask(team.base, team.manager);
    const res = await call('patch', `${team.base}/tasks/${task.id}`, team.manager).send({
      status: 'DONE',
    });
    expect(res.status).toBe(400); // only unknown fields: nothing to update
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status).toBe(
      'BACKLOG',
    );
  });

  it('an empty patch is rejected', async () => {
    const team = await makeTeam();
    const { task } = await makeTask(team.base, team.manager);
    expect(
      (await call('patch', `${team.base}/tasks/${task.id}`, team.manager).send({})).status,
    ).toBe(400);
  });
});

describe('moving cards (board ordering)', () => {
  async function column(team: Team) {
    const a = (await makeTask(team.base, team.manager, { title: 'a', status: 'TODO' })).task;
    const b = (await makeTask(team.base, team.manager, { title: 'b', status: 'TODO' })).task;
    const c = (await makeTask(team.base, team.manager, { title: 'c', status: 'TODO' })).task;
    return { a, b, c };
  }
  const move = (team: Team, id: string, body: object, user = team.manager) =>
    call('post', `${team.base}/tasks/${id}/move`, user).send(body);

  it('reorders inside a column: top, after a card, bottom', async () => {
    const team = await makeTeam();
    const { a, b, c } = await column(team);

    await move(team, c.id, { status: 'TODO', afterTaskId: null }); // c to top
    expect(await titles(team, 'TODO')).toEqual(['c', 'a', 'b']);

    await move(team, c.id, { status: 'TODO', afterTaskId: a.id }); // c after a
    expect(await titles(team, 'TODO')).toEqual(['a', 'c', 'b']);

    await move(team, a.id, { status: 'TODO' }); // omitted = bottom
    expect(await titles(team, 'TODO')).toEqual(['c', 'b', 'a']);
    expect(b.id).toBeDefined();
  });

  it('moves between columns, logs the status change, and lands where requested', async () => {
    const team = await makeTeam();
    const { a, b } = await column(team);
    const done = (await makeTask(team.base, team.manager, { title: 'd1', status: 'DONE' })).task;

    const res = await move(team, a.id, { status: 'DONE', afterTaskId: done.id });
    expect(res.status).toBe(200);
    expect(res.body.data.task.status).toBe('DONE');
    expect(await titles(team, 'DONE')).toEqual(['d1', 'a']);
    expect(await titles(team, 'TODO')).toEqual(['b', 'c']);

    const log = await call('get', `${team.base}/tasks/${a.id}/activity`, team.manager);
    expect(log.body.data.activity[0]).toMatchObject({
      type: 'STATUS_CHANGED',
      meta: { from: 'TODO', to: 'DONE' },
    });
    expect(b.id).toBeDefined();
  });

  it('a reorder inside the same column is not a status change', async () => {
    const team = await makeTeam();
    const { a, c } = await column(team);
    await move(team, c.id, { status: 'TODO', afterTaskId: null });
    const log = await call('get', `${team.base}/tasks/${c.id}/activity`, team.manager);
    expect(log.body.data.activity.map((x: { type: string }) => x.type)).toEqual(['TASK_CREATED']);
    expect(a.id).toBeDefined();
  });

  it('rejects an "after" card that is not in the target column, or does not exist', async () => {
    const team = await makeTeam();
    const { a } = await column(team);
    const other = (await makeTask(team.base, team.manager, { status: 'DONE' })).task;

    const wrongColumn = await move(team, a.id, { status: 'TODO', afterTaskId: other.id });
    expect([wrongColumn.status, wrongColumn.body.error.code]).toEqual([400, 'INVALID_POSITION']);
    const ghost = await move(team, a.id, {
      status: 'TODO',
      afterTaskId: '00000000-0000-4000-8000-000000000000',
    });
    expect(ghost.status).toBe(400);
    const self = await move(team, a.id, { status: 'TODO', afterTaskId: a.id });
    expect(self.status).toBe(400);
  });

  it('keeps a strict order even when positions have become almost equal (renumbers)', async () => {
    const team = await makeTeam();
    const { a, b, c } = await column(team);
    // b and c sit exactly one floating-point step apart, as after a huge number of "drop between"
    // moves. Their midpoint is not representable: it rounds onto b, which would tie a with b and
    // let the task number (a=1 < b=2) decide, putting a before b. Renumbering must prevent that.
    const next = new Float64Array(
      new BigUint64Array([new BigUint64Array(new Float64Array([5]).buffer)[0]! + 1n]).buffer,
    )[0]!;
    expect(next).toBeGreaterThan(5);
    expect((5 + next) / 2 === 5 || (5 + next) / 2 === next).toBe(true);
    await prisma.task.update({ where: { id: b.id }, data: { position: 5 } });
    await prisma.task.update({ where: { id: c.id }, data: { position: next } });

    const res = await move(team, a.id, { status: 'TODO', afterTaskId: b.id }); // between b and c
    expect(res.status).toBe(200);
    expect(await titles(team, 'TODO')).toEqual(['b', 'a', 'c']);
    const positions = (await board(team, 'TODO')).map((t) => t.position);
    expect(new Set(positions).size).toBe(3);
    expect([...positions].sort((x, y) => x - y)).toEqual(positions);
  });

  it('many drops between the same two cards stay consistent', async () => {
    const team = await makeTeam();
    const first = (await makeTask(team.base, team.manager, { title: 'first', status: 'TODO' }))
      .task;
    await makeTask(team.base, team.manager, { title: 'last', status: 'TODO' });
    const movers = [];
    for (let i = 0; i < 12; i++) {
      movers.push(
        (await makeTask(team.base, team.manager, { title: `m${i}`, status: 'BACKLOG' })).task,
      );
    }
    for (const m of movers) await move(team, m.id, { status: 'TODO', afterTaskId: first.id });

    const order = await titles(team, 'TODO');
    expect(order[0]).toBe('first');
    expect(order[order.length - 1]).toBe('last');
    expect(order).toHaveLength(14);
    // each mover was dropped directly after "first", so the newest is nearest the top
    expect(order.slice(1, 13)).toEqual(movers.map((m, i) => `m${i}`).reverse());
  });

  it('concurrent moves in one project are applied one at a time and leave distinct positions', async () => {
    const team = await makeTeam();
    const tasks = [];
    for (let i = 0; i < 8; i++)
      tasks.push((await makeTask(team.base, team.manager, { title: `t${i}` })).task);
    const results = await Promise.all(
      tasks.map((t) => move(team, t.id, { status: 'TODO', afterTaskId: null })),
    );
    expect(results.every((r) => r.status === 200)).toBe(true);
    const positions = (await board(team, 'TODO')).map((t) => t.position);
    expect(positions).toHaveLength(8);
    expect(new Set(positions).size).toBe(8);
  });
});

describe('deleting tasks', () => {
  it('developers delete only their own tasks; managers any; deletion is soft and numbers are not reused', async () => {
    const team = await makeTeam();
    const mine = await makeTask(team.base, team.dev);
    const others = await makeTask(team.base, team.manager);

    expect((await call('delete', `${team.base}/tasks/${others.task.id}`, team.dev)).status).toBe(
      403,
    );
    expect((await call('delete', `${team.base}/tasks/${mine.task.id}`, team.dev)).status).toBe(200);
    expect(
      (await call('delete', `${team.base}/tasks/${others.task.id}`, team.manager)).status,
    ).toBe(200);
    expect((await call('get', `${team.base}/tasks/${mine.task.id}`, team.dev)).status).toBe(404);

    expect(await prisma.task.count({ where: { projectId: team.project.id } })).toBe(2);
    const next = await makeTask(team.base, team.manager);
    expect(next.task.number).toBe(3);
  });
});

describe('comments', () => {
  it('members comment; only the author edits; author or manager deletes', async () => {
    const team = await makeTeam();
    const { task } = await makeTask(team.base, team.manager);
    const c = `${team.base}/tasks/${task.id}/comments`;

    const added = await call('post', c, team.dev).send({ body: '  First!  ' });
    expect(added.status).toBe(201);
    expect(added.body.data.comment).toMatchObject({ body: 'First!', author: { id: team.dev.id } });
    const id = added.body.data.comment.id;

    expect((await call('patch', `${c}/${id}`, team.dev2).send({ body: 'hijack' })).status).toBe(
      403,
    );
    expect((await call('patch', `${c}/${id}`, team.manager).send({ body: 'hijack' })).status).toBe(
      403,
    );
    expect(
      (await call('patch', `${c}/${id}`, team.dev).send({ body: 'Edited' })).body.data.comment.body,
    ).toBe('Edited');
    expect((await call('delete', `${c}/${id}`, team.dev2)).status).toBe(403);

    const list = await call('get', c, team.dev2);
    expect(list.body.data.comments).toHaveLength(1);
    expect((await call('delete', `${c}/${id}`, team.manager)).status).toBe(200);
    expect((await call('get', c, team.dev2)).body.data.comments).toHaveLength(0);
  });

  it('validates the body and logs COMMENT_ADDED', async () => {
    const team = await makeTeam();
    const { task } = await makeTask(team.base, team.manager);
    const c = `${team.base}/tasks/${task.id}/comments`;
    expect((await call('post', c, team.dev).send({ body: '   ' })).status).toBe(400);
    expect((await call('post', c, team.dev).send({ body: 'x'.repeat(5001) })).status).toBe(400);
    await call('post', c, team.dev).send({ body: 'hi' });
    const log = await call('get', `${team.base}/tasks/${task.id}/activity`, team.dev);
    expect(log.body.data.activity[0].type).toBe('COMMENT_ADDED');
  });

  it('a comment id from another task cannot be edited or deleted through this task', async () => {
    const team = await makeTeam();
    const t1 = (await makeTask(team.base, team.manager)).task;
    const t2 = (await makeTask(team.base, team.manager)).task;
    const added = await call('post', `${team.base}/tasks/${t2.id}/comments`, team.dev).send({
      body: 'on t2',
    });
    const id = added.body.data.comment.id;

    const via = `${team.base}/tasks/${t1.id}/comments/${id}`;
    expect((await call('patch', via, team.dev).send({ body: 'x' })).status).toBe(404);
    expect((await call('delete', via, team.manager)).status).toBe(404);
    expect(await prisma.taskComment.count({ where: { id } })).toBe(1);
  });

  it('outsiders and non-project developers cannot read or write comments', async () => {
    const team = await makeTeam();
    const { task } = await makeTask(team.base, team.manager);
    const lone = await makeUser('Lone');
    const ws2 = await makeWorkspace([{ user: lone, role: 'DEVELOPER' }]);
    expect(ws2.id).toBeDefined();
    const c = `${team.base}/tasks/${task.id}/comments`;
    expect((await call('get', c, team.outsider)).status).toBe(404);
    expect((await call('post', c, lone).send({ body: 'x' })).status).toBe(404);
  });
});
