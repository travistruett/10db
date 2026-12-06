import { defineProject } from 'vitest/config';
import { localWorkerCap } from '../../tests/max-workers';

// The daemon tests that cannot share a module graph with other files: each one replaces a Node
// built-in with `vi.mock`, which the other files in its worker would otherwise see. They keep the
// per-file isolation the daemon project dropped. `tests/repo/src/daemon-test-projects.test.ts`
// checks that every daemon test file runs in exactly one project.
export default defineProject({
  test: {
    ...localWorkerCap,
    name: 'daemon-isolated',
    environment: 'node',
    include: ['src/watcher/allowed-writes.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    setupFiles: ['../../tests/git-isolation.setup.ts'],
    globalSetup: ['./test/repo-template.global.ts'],
  },
});
