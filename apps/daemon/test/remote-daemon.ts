import { afterEach, beforeEach } from 'vitest';
import type { RunningDaemon } from '../src/daemon';
import type { FakeAdapter } from '../src/sessions';
import { startDaemonWithProfiles } from './daemon-with-profiles';
import { FakeGh } from './fake-gh';
import {
  createTempRepoWithOrigin,
  githubOrigin,
  NETWORK_ENV,
  tempDir,
  type TempDir,
} from './fixtures';

/**
 * Gives each test a repository with a GitHub remote, a `gh` stand-in and a data directory, and stops
 * the daemon it booted on them. Call it at the top of a test file: it registers the hooks.
 */
export function useRemoteDaemon(prefix: string) {
  let data: TempDir;
  let remote: ReturnType<typeof createTempRepoWithOrigin>;
  let network: ReturnType<typeof githubOrigin>;
  let gh: FakeGh;
  let daemon: RunningDaemon | null = null;
  const stop = async () => {
    await daemon?.stop();
    daemon = null;
  };
  beforeEach(() => {
    data = tempDir(prefix);
    remote = createTempRepoWithOrigin();
    network = githubOrigin(remote.repo.path, remote.origin.path);
    gh = new FakeGh();
  });
  afterEach(async () => {
    await stop();
    remote.cleanup();
    network.cleanup();
    data.cleanup();
  });
  return {
    get remote() {
      return remote;
    },
    get gh() {
      return gh;
    },
    get daemon() {
      return daemon;
    },
    stop,
    /** Starts a daemon on the test's data directory; a call after a stop is a restart. */
    async boot(adapter: FakeAdapter, github: FakeGh): Promise<RunningDaemon> {
      daemon = await startDaemonWithProfiles({
        sandbox: null,
        dataDir: data.path,
        port: 0,
        adapter,
        logLevel: 'warn',
        caffeinate: () => null,
        watch: false,
        gh: github,
        networkEnv: () => ({ ...NETWORK_ENV, GIT_CONFIG_GLOBAL: network.global }),
      });
      return daemon;
    },
  };
}
