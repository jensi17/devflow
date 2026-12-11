import { resetDatabase } from './helpers/db';
import {
  addProjectMember,
  call,
  makeProject,
  makeTask,
  makeTeam,
  makeUser,
  makeWorkspace,
  prisma,
} from './helpers/world';

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('creating projects', () => {
  it('a manager creates a project, the key is upper-cased and the creator becomes a member', async () => {
    const { ws, manager } = await makeTeam('ZZZ');
    const res = await call('post', `/workspaces/${ws.id}/projects`, manager).send({
      key: ' web2 ',
      name: 'Website',
      description: 'Marketing site',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.project).toMatchObject({ key: 'WEB2', name: 'Website' });
    const members = await prisma.projectMember.findMany({
      where: { projectId: res.body.data.project.id },
    });
    expect(members.map((m) => m.userId)).toEqual([manager.id]);
    expect(
      await prisma.activityLog.count({ where: { action: 'PROJECT_CREATED' } }),
    ).toBeGreaterThan(0);
  });

  it('developers cannot create projects', async () => {
    const { ws, dev } = await makeTeam();
    const res = await call('post', `/workspaces/${ws.id}/projects`, dev).send({
      key: 'NEW',
      name: 'New',
    });
    expect(res.status).toBe(403);
  });

  it.each(['A', '1AB', 'TOOLONGKEY12', 'ab cd', 'a-b'])('rejects the key %j', async (key) => {
    const { ws, manager } = await makeTeam();
    const res = await call('post', `/workspaces/${ws.id}/projects`, manager).send({
      key,
      name: 'Nope',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.fields.key).toBeDefined();
  });

  it('keys are unique per workspace but reusable across workspaces', async () => {
    const { ws, manager } = await makeTeam('DEV');
    const dup = await call('post', `/workspaces/${ws.id}/projects`, manager).send({
      key: 'dev',
      name: 'Again',
    });
    expect([dup.status, dup.body.error.code]).toEqual([409, 'KEY_TAKEN']);

    const other = await makeTeam('DEV'); // another workspace, same key: fine
    expect(other.project.key).toBe('DEV');
  });

  it('a deleted project keeps its key reserved', async () => {
    const { ws, manager, base } = await makeTeam('OLD');
    expect((await call('delete', base, manager)).status).toBe(200);
    const again = await call('post', `/workspaces/${ws.id}/projects`, manager).send({
      key: 'OLD',
      name: 'Reborn',
    });
    expect(again.status).toBe(409);
  });
});

describe('who can see which project', () => {
  it('developers only see projects they belong to; managers and admins see all', async () => {
    const { ws, manager, admin, dev, base } = await makeTeam('ONE');
    const hidden = await makeProject(ws.id, manager, 'TWO'); // dev is NOT a member of TWO

    const names = async (user: typeof dev) =>
      (await call('get', `/workspaces/${ws.id}/projects`, user)).body.data.projects.map(
        (p: { key: string }) => p.key,
      );
    expect(await names(dev)).toEqual(['ONE']);
    expect((await names(manager)).sort()).toEqual(['ONE', 'TWO']);
    expect((await names(admin)).sort()).toEqual(['ONE', 'TWO']);

    // Direct access by id is blocked the same way as the list, with a plain 404.
    const direct = await call('get', `/workspaces/${ws.id}/projects/${hidden.id}`, dev);
    expect(direct.status).toBe(404);
    expect((await call('get', base, dev)).status).toBe(200);
  });

  it('a hidden project looks exactly like a missing one, on every project route', async () => {
    const { ws, manager, dev } = await makeTeam('ONE');
    const hidden = await makeProject(ws.id, manager, 'TWO');
    const ghost = '00000000-0000-4000-8000-000000000000';
    const h = `/workspaces/${ws.id}/projects/${hidden.id}`;
    const g = `/workspaces/${ws.id}/projects/${ghost}`;

    for (const suffix of ['', '/members', '/labels', '/tasks']) {
      const a = await call('get', h + suffix, dev);
      const b = await call('get', g + suffix, dev);
      expect([suffix, a.status]).toEqual([suffix, 404]);
      expect(a.body).toEqual(b.body);
    }
    expect((await call('post', `${h}/tasks`, dev).send({ title: 'x' })).status).toBe(404);
  });

  it('a project id from another workspace never resolves through this workspace', async () => {
    const a = await makeTeam('AAA');
    const b = await makeTeam('BBB');
    // manager of A uses A's workspace id with B's project id
    const res = await call('get', `/workspaces/${a.ws.id}/projects/${b.project.id}`, a.manager);
    expect(res.status).toBe(404);
    const tasks = await call(
      'get',
      `/workspaces/${a.ws.id}/projects/${b.project.id}/tasks`,
      a.manager,
    );
    expect(tasks.status).toBe(404);
  });

  it('non-members of the workspace get 404 for the whole project API', async () => {
    const { ws, outsider, base } = await makeTeam();
    for (const path of [
      `/workspaces/${ws.id}/projects`,
      base,
      `${base}/tasks`,
      `${base}/members`,
    ]) {
      expect([path, (await call('get', path, outsider)).status]).toEqual([path, 404]);
    }
  });

  it('a developer removed from the project loses access immediately', async () => {
    const { ws, manager, dev, project, base } = await makeTeam();
    expect((await call('get', `${base}/tasks`, dev)).status).toBe(200);
    await call('delete', `/workspaces/${ws.id}/projects/${project.id}/members/${dev.id}`, manager);
    expect((await call('get', `${base}/tasks`, dev)).status).toBe(404);
  });
});

describe('updating and deleting', () => {
  it('a manager updates name, description and the merged-PR rule', async () => {
    const { manager, base } = await makeTeam();
    const res = await call('patch', base, manager).send({
      name: 'Renamed',
      description: null,
      onPrMergedStatus: 'DONE',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.project).toMatchObject({ name: 'Renamed', onPrMergedStatus: 'DONE' });
    const off = await call('patch', base, manager).send({ onPrMergedStatus: null });
    expect(off.body.data.project.onPrMergedStatus).toBeNull();
  });

  it('the key cannot be changed', async () => {
    const { manager, base } = await makeTeam('KEEP');
    const res = await call('patch', base, manager).send({ key: 'NEW' });
    expect(res.status).toBe(400); // unknown field dropped, nothing left to update
    expect((await call('get', base, manager)).body.data.project.key).toBe('KEEP');
  });

  it('developers cannot update or delete', async () => {
    const { dev, base } = await makeTeam();
    expect((await call('patch', base, dev).send({ name: 'Nope' })).status).toBe(403);
    expect((await call('delete', base, dev)).status).toBe(403);
  });

  it('delete is soft: the project disappears but its tasks and rows remain', async () => {
    const { ws, manager, project, base } = await makeTeam();
    await makeTask(base, manager);
    expect((await call('delete', base, manager)).status).toBe(200);

    expect((await call('get', base, manager)).status).toBe(404);
    const list = await call('get', `/workspaces/${ws.id}/projects`, manager);
    expect(list.body.data.projects).toHaveLength(0);
    const row = await prisma.project.findUniqueOrThrow({ where: { id: project.id } });
    expect(row.deletedAt).not.toBeNull();
    expect(await prisma.task.count({ where: { projectId: project.id } })).toBe(1);
  });
});

describe('project members', () => {
  it('adds a workspace member, rejects duplicates and outsiders', async () => {
    const { ws, manager, admin, outsider, base } = await makeTeam();
    const add = await call('post', `${base}/members`, manager).send({ userId: admin.id });
    expect(add.status).toBe(201);
    const dup = await call('post', `${base}/members`, manager).send({ userId: admin.id });
    expect([dup.status, dup.body.error.code]).toEqual([409, 'ALREADY_MEMBER']);

    // Someone who is not in the workspace is reported as not found, and nothing is created.
    const out = await call('post', `${base}/members`, manager).send({ userId: outsider.id });
    expect(out.status).toBe(404);
    expect(await prisma.projectMember.count({ where: { userId: outsider.id } })).toBe(0);
    expect(ws.id).toBeDefined();
  });

  it('only managers manage members', async () => {
    const { dev, dev2, base } = await makeTeam();
    expect((await call('post', `${base}/members`, dev).send({ userId: dev2.id })).status).toBe(403);
    expect((await call('delete', `${base}/members/${dev2.id}`, dev)).status).toBe(403);
    expect((await call('get', `${base}/members`, dev)).status).toBe(200);
  });

  it('removing a member unassigns their tasks in that project only', async () => {
    const a = await makeTeam('AAA');
    const second = await makeProject(a.ws.id, a.manager, 'BBB');
    await addProjectMember(second.id, a.ws.id, a.dev);
    const baseB = `/workspaces/${a.ws.id}/projects/${second.id}`;

    const { task: inA } = await makeTask(a.base, a.manager, { assigneeId: a.dev.id });
    const { task: inB } = await makeTask(baseB, a.manager, { assigneeId: a.dev.id });

    await call('delete', `${a.base}/members/${a.dev.id}`, a.manager);

    expect((await prisma.task.findUniqueOrThrow({ where: { id: inA.id } })).assigneeId).toBeNull();
    expect((await prisma.task.findUniqueOrThrow({ where: { id: inB.id } })).assigneeId).toBe(
      a.dev.id,
    );
  });

  it('removing someone from the workspace unassigns their tasks (Phase 3 route)', async () => {
    const { ws, admin, manager, dev, base } = await makeTeam();
    const { task } = await makeTask(base, manager, { assigneeId: dev.id });
    const res = await call('delete', `/workspaces/${ws.id}/members/${dev.id}`, admin);
    expect(res.status).toBe(200);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).assigneeId).toBeNull();
    expect(await prisma.projectMember.count({ where: { userId: dev.id } })).toBe(0);
  });
});

describe('labels', () => {
  it('manager creates labels; names are unique per project; colours are validated', async () => {
    const { manager, dev, base } = await makeTeam();
    const ok = await call('post', `${base}/labels`, manager).send({
      name: 'bug',
      color: '#D73A4A',
    });
    expect(ok.status).toBe(201);
    expect(ok.body.data.label.color).toBe('#d73a4a');

    const dup = await call('post', `${base}/labels`, manager).send({
      name: 'bug',
      color: '#000000',
    });
    expect([dup.status, dup.body.error.code]).toEqual([409, 'LABEL_EXISTS']);
    expect(
      (await call('post', `${base}/labels`, manager).send({ name: 'x', color: 'red' })).status,
    ).toBe(400);
    expect(
      (await call('post', `${base}/labels`, dev).send({ name: 'x', color: '#000000' })).status,
    ).toBe(403);
    expect((await call('get', `${base}/labels`, dev)).body.data.labels).toHaveLength(1);
  });

  it('a label id from another project cannot be deleted through this one', async () => {
    const a = await makeTeam('AAA');
    const b = await makeTeam('BBB');
    const label = await prisma.label.create({
      data: { projectId: b.project.id, name: 'secret', color: '#111111' },
    });
    const res = await call('delete', `${a.base}/labels/${label.id}`, a.manager);
    expect(res.status).toBe(404);
    expect(await prisma.label.count({ where: { id: label.id } })).toBe(1);
  });
});

describe('database guarantees behind the API', () => {
  it('rejects a project member who is not in the workspace (composite foreign key)', async () => {
    const { ws, outsider, project } = await makeTeam();
    await expect(addProjectMember(project.id, ws.id, outsider)).rejects.toThrow();
  });

  it('rejects a project member pointing at another workspace project', async () => {
    const a = await makeTeam('AAA');
    const stranger = await makeUser();
    const other = await makeWorkspace([{ user: stranger, role: 'DEVELOPER' }]);
    await expect(addProjectMember(a.project.id, other.id, stranger)).rejects.toThrow();
  });
});
