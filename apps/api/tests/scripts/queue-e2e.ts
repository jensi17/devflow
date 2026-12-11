/**
 * End-to-end check of the real queue. Run as a plain Node script (not inside Jest) because
 * pg-boss 12 is an ES module and Jest's CommonJS runtime cannot load it. The Jest test
 * `webhooks-pgboss.test.ts` launches this file and asserts that it exits with code 0.
 *
 * Path under test: HTTP -> signature check -> outbox row -> pg-boss -> worker -> task link.
 */
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../../src/app';
import { encryptSecret } from '../../src/common/token-crypto';
import { createPrismaClient } from '../../src/db/client';
import { startWebhookRuntime } from '../../src/modules/webhooks/webhook.runtime';
import { signBody } from '../../src/modules/webhooks/webhook.signature';
import { testEnv } from '../helpers/app';
import { makeTask, makeTeam } from '../helpers/world';
import { getTestDatabaseUrl } from '../setup/test-env';

const KEY = 'f'.repeat(64);
const SECRET = 'pgboss-integration-secret';

async function main() {
  const env = testEnv({ TOKEN_ENCRYPTION_KEY: KEY });
  const db = createPrismaClient(getTestDatabaseUrl());
  const runtime = await startWebhookRuntime({ env, prisma: db });
  try {
    const t = await makeTeam('DEV');
    const { task } = await makeTask(t.base, t.manager, { title: 'linked by webhook' });
    const githubRepoId = 8_000_000 + Math.floor(Math.random() * 1_000_000);
    const repo = await db.gitHubRepository.create({
      data: {
        projectId: t.project.id,
        githubRepoId: BigInt(githubRepoId),
        owner: 'acme',
        name: 'queue',
        url: 'https://github.com/acme/queue',
        defaultBranch: 'main',
        webhookSecretEnc: encryptSecret(SECRET, KEY),
      },
    });
    const body = JSON.stringify({
      ref: 'refs/heads/main',
      repository: { id: githubRepoId },
      commits: [
        {
          id: `pgboss-${githubRepoId}`,
          message: 'DEV-1 end to end',
          timestamp: '2026-12-01T10:00:00Z',
          url: 'https://github.com/acme/queue/commit/x',
          author: { name: 'Octo', username: 'octo' },
        },
      ],
    });
    const app = createApp(env, { prisma: db, queue: runtime.queue });
    const res = await request(app)
      .post(`/api/v1/webhooks/github/${repo.id}`)
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', signBody(body, SECRET))
      .set('X-GitHub-Event', 'push')
      .set('X-GitHub-Delivery', crypto.randomUUID())
      .send(body);
    assert.equal(res.status, 202);

    // The worker polls, so wait (up to 30 s) for it to pick the job up.
    let status = 'RECEIVED';
    for (let i = 0; i < 60 && status !== 'PROCESSED'; i++) {
      await new Promise((r) => setTimeout(r, 500));
      status = (await db.gitHubWebhookEvent.findFirstOrThrow({ where: { repositoryId: repo.id } }))
        .status;
    }
    assert.equal(status, 'PROCESSED');
    assert.equal(await db.taskGitHubLink.count({ where: { taskId: task.id } }), 1);
    console.log('OK');
  } finally {
    await runtime.stop();
    await db.$disconnect();
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
