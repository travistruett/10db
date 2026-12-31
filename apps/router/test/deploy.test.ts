import { execFile } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

const DEPLOY = fileURLToPath(new URL('../scripts/deploy.ts', import.meta.url));

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), '10db-router-deploy-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

it('refuses to update a router with no keys, rather than make them and print one in a public log', async () => {
  const calls = join(dir, 'calls');
  // Stands in for `pnpm exec wrangler`: a Worker that holds only two of its four secrets.
  await writeFile(
    join(dir, 'pnpm'),
    `#!/bin/sh\necho "$*" >> "${calls}"\necho '[{"name":"LABEL_KEY"},{"name":"SESSION_KEY"}]'\n`,
  );
  await chmod(join(dir, 'pnpm'), 0o755);

  const run = await new Promise<{ code: unknown; out: string }>((resolve) => {
    execFile(
      process.execPath,
      [DEPLOY, '--update', '--account', 'a'.repeat(32), '--domain', 'preview.example'],
      {
        env: {
          PATH: `${dir}${delimiter}${process.env['PATH'] ?? ''}`,
          CLOUDFLARE_API_TOKEN: 'the-deploy-token',
        },
      },
      (error, stdout, stderr) => {
        resolve({ code: error?.code ?? 0, out: stdout + stderr });
      },
    );
  });

  expect(run).toEqual({
    code: 1,
    out: 'This router isn’t set up yet: it has no SETUP_KEY, CF_API_TOKEN. Deploy it once from a Mac (docs/review-router-setup.md).\n',
  });
  expect(await readFile(calls, 'utf8')).toBe('exec wrangler secret list --format json\n');
});
