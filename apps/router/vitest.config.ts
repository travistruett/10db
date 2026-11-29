import { defineProject } from 'vitest/config';
import { localWorkerCap } from '../../tests/max-workers';

export default defineProject({
  test: {
    ...localWorkerCap,
    name: 'router',
    environment: 'node',
    setupFiles: ['../../tests/git-isolation.setup.ts'],
  },
});
