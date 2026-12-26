import { AccountCreatedDto, Provider } from '@10db/contracts';
import { listModelProfiles } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startDaemon, type RunningDaemon } from '../src/daemon';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { createTempRepo, tempDir, type TempDir } from './fixtures';

// A daemon that fetches nothing. The profiles come from the catalogue it holds, so it has none until one is stored
// or a snapshot is given.

let daemon: RunningDaemon;
let repo: TempDir;
let data: TempDir;
let worktrees: TempDir;
beforeEach(() => {
  repo = createTempRepo();
  data = tempDir('model list wait');
  worktrees = tempDir('model list wait worktrees');
});
afterEach(async () => {
  await daemon.stop();
  repo.cleanup();
  data.cleanup();
  worktrees.cleanup();
});

const start = async (catalogueSnapshot: string) => {
  daemon = await startDaemon({
    sandbox: null,
    dataDir: data.path,
    worktreeRoot: worktrees.path,
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'warn',
    caffeinate: () => null,
    watch: false,
    tickMs: 50,
    catalogueSnapshot,
  });
  return apiClient(daemon.url, daemon.token);
};

describe('a daemon that fetches no catalogue', () => {
  it('builds the profiles of an account added after start from the snapshot, with the fetch off', async () => {
    const api = await start(new URL('fixtures/catalogue.json', import.meta.url).pathname);
    const codex = () =>
      listModelProfiles(daemon.state.db).filter((p) => p.provider === Provider.Codex);
    expect(codex()).toEqual([]);
    await api.post('/accounts', AccountCreatedDto, { kind: 'codex_signin', label: 'ChatGPT' });
    expect(codex().length).toBeGreaterThan(0);
  });
});
