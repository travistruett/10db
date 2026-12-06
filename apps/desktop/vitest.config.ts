import { configDefaults, defineProject } from 'vitest/config';
import { localWorkerCap } from '../../tests/max-workers';
import { pickerSource } from './picker-source.ts';
import { nodeTests } from './vitest.node.config.ts';

export default defineProject({
  // The Preview's picker is bundled only if a test opens a Preview.
  plugins: [pickerSource()],
  test: {
    ...localWorkerCap,
    name: 'desktop',
    environment: 'jsdom',
    setupFiles: ['../../tests/git-isolation.setup.ts', './src/test/setup.ts'],
    // The pure TypeScript tests run in the desktop-node project (vitest.node.config.ts).
    exclude: [...configDefaults.exclude, 'e2e/**', 'scripts/**', ...nodeTests],
    // A test and its hooks must outlast testing-library's 10 s query wait (src/test/setup.ts), or
    // vitest would cut a slow render short on a busy machine. Only a hung test waits this long.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
