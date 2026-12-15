import { configDefaults, defineProject } from 'vitest/config';
import { localWorkerCap } from '../../tests/max-workers';

export default defineProject({
  test: {
    ...localWorkerCap,
    name: 'daemon',
    environment: 'node',
    // Files share one module graph per worker; a file that leaks state between tests runs in an
    // isolated project instead.
    isolate: false,
    // The delivery tests are their own project (vitest.delivery.config.ts): capped in workers and
    // run after this one. The files that need their own module graph are vitest.isolated.config.ts.
    exclude: [...configDefaults.exclude, 'src/delivery/**', 'src/watcher/allowed-writes.test.ts'],
    // The pass tests drive real git across worktrees and restart the daemon: up to 13 s each at load
    // average 15, and past 30 s at 55, where several Claude sessions share the Mac. Hooks build temp git
    // repos too. The delivery project has the same margin.
    testTimeout: 60_000,
    hookTimeout: 60_000,
    setupFiles: ['../../tests/git-isolation.setup.ts'],
    globalSetup: ['../../tests/git-isolation.global.ts', './test/repo-template.global.ts'],
  },
});
