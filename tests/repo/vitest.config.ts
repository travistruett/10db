import { defineProject } from 'vitest/config';
import { localWorkerCap } from '../max-workers';

export default defineProject({
  test: {
    ...localWorkerCap,
    name: 'repo',
    environment: 'node',
    // Files share one module graph per worker; a file that leaks state between tests runs in an
    // isolated project instead.
    isolate: false,
    include: ['src/**/*.test.ts'],
    setupFiles: ['../git-isolation.setup.ts'],
    globalSetup: ['../git-isolation.global.ts'],
    // These tests spawn real shell scripts and git; under the full gate's load one can pass
    // vitest's 5s default (install-app.sh's first test took 5.1s). The daemon uses the same cap.
    testTimeout: 30_000,
    // Hooks build the throwaway repositories, one blocking git process after another, so a starved
    // Mac can stretch one past vitest's 10 s default. This cap is a ceiling for a hang, not a speed
    // check.
    hookTimeout: 120_000,
  },
});
