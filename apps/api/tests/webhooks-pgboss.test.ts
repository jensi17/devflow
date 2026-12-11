import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

/**
 * Runs the real pg-boss worker against the test database in a separate Node process
 * (see scripts/queue-e2e.ts for why it cannot run inside Jest).
 */
it('delivers through the real queue: HTTP -> outbox -> pg-boss -> worker -> task link', async () => {
  const tsxCli = require.resolve('tsx/cli');
  const script = path.join(__dirname, 'scripts', 'queue-e2e.ts');
  const { stdout } = await promisify(execFile)(process.execPath, [tsxCli, script], {
    timeout: 90_000,
    env: process.env,
  });
  expect(stdout).toContain('OK');
}, 100_000);
