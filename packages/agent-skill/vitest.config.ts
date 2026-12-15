import { defineProject } from 'vitest/config';
import { localWorkerCap } from '../../tests/max-workers';

export default defineProject({
  test: {
    ...localWorkerCap,
    name: 'agent-skill',
    environment: 'node',
    // Files share one module graph per worker; a file that leaks state between tests runs in an
    // isolated project instead.
    isolate: false,
    setupFiles: ['../../tests/git-isolation.setup.ts'],
    globalSetup: ['../../tests/git-isolation.global.ts'],
  },
});
