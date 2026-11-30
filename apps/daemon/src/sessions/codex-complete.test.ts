import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AccountKind, mintId, Provider } from '@10db/contracts';
import { parse } from 'smol-toml';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { z } from 'zod';
import { ManualClock } from '../clock';
import { CODEX_VERIFIED_ON } from '../environment';
import { silentLogger } from '../log';
import { completeWithCodex } from './codex-complete';
import { codexHomes } from './codex-home';
import { fakeAppServer } from './codex-test-support';
import { CompletionError } from './types';

const Pinned = z.looseObject({ projects: z.record(z.string(), z.unknown()).optional() });

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'codex-complete-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it('a one-shot question leaves no trust pin for its folder in the account Codex home', async () => {
  const cwd = join(root, 'question');
  await mkdir(cwd);
  const codexHome = join(root, 'account-home');
  // No account read is scripted, so the question fails after the home was prepared.
  const server = fakeAppServer({
    initialize: { userAgent: `codex/${CODEX_VERIFIED_ON}`, codexHome },
  });

  const asked = completeWithCodex(
    {
      cwd,
      prompt: 'Name these areas',
      model: 'gpt-5.6-sol',
      env: { CODEX_HOME: codexHome },
      account: {
        accountId: mintId('Account'),
        label: 'ChatGPT plan',
        kind: AccountKind.CodexSignin,
        harness: Provider.Codex,
        identity: 'me@example.com · ws-1',
      },
    },
    {
      codexPath: '/opt/homebrew/bin/codex',
      logger: silentLogger,
      // The fake exits only when killed outright; this one leaves on the first signal.
      spawn: (path, env) => {
        const child = server.spawn(path, env);
        return { ...child, kill: () => child.kill('SIGKILL') };
      },
      clock: new ManualClock(),
      socketDir: join(root, 'run'),
      homes: codexHomes(),
    },
  );

  await expect(asked).rejects.toBeInstanceOf(CompletionError);
  const config = Pinned.parse(parse(await readFile(join(codexHome, 'config.toml'), 'utf8')));
  expect(Object.keys(config.projects ?? {})).not.toContain(await realpath(cwd));
});
