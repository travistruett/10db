import { defineProject } from 'vitest/config';
import { localWorkerCap } from '../../tests/max-workers';

// Desktop tests of plain TypeScript (rule tables, parsers, reducers) that touch no DOM, no MSW and no
// fixture daemon. They skip the jsdom environment and `src/test/setup.ts`, whose Mantine, MSW and
// fixture imports cost seconds per file. A test that starts needing the DOM moves back to the
// desktop project: add it to that project's `exclude` and take it off this list.
export const nodeTests = [
  'src/shell/dirty-reporters.test.ts',
  'src/screens/render-params.test.ts',
  'src/views/workbench/sent-message.test.ts',
  'src/views/sessions/plan/live-state.test.ts',
  'src/views/workbench/setup/setup-rules.test.ts',
  'src/views/board/drop-rules.test.ts',
  'src/views/workbench/start-pass-rules.test.ts',
  'src/views/factory/live-groups.test.ts',
  'src/views/workbench/pick-message.test.ts',
  'src/daemon/invalidation-batch.test.ts',
  'src/daemon/inbox-live.test.ts',
  'src/desktop/opener-scope.test.ts',
  'src/views/sessions/attached-files.test.ts',
];

export default defineProject({
  test: {
    ...localWorkerCap,
    name: 'desktop-node',
    environment: 'node',
    include: nodeTests,
    setupFiles: ['../../tests/git-isolation.setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
