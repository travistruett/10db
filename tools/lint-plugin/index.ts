import { definePlugin } from 'vite-plus/lint/plugins';
import gitEnvInTests from './git-env-in-tests.ts';
import noGlobalFetch from './no-global-fetch.ts';
import mutationReturnsNothing from './mutation-returns-nothing.ts';
import narrowDbReads from './narrow-db-reads.ts';
import noHarnessBranch from './no-harness-branch.ts';
import noSyncTreeRemoval from './no-sync-tree-removal.ts';

export default definePlugin({
  meta: { name: '10db' },
  rules: {
    'git-env-in-tests': gitEnvInTests,
    'no-global-fetch': noGlobalFetch,
    'mutation-returns-nothing': mutationReturnsNothing,
    'narrow-db-reads': narrowDbReads,
    'no-harness-branch': noHarnessBranch,
    'no-sync-tree-removal': noSyncTreeRemoval,
  },
});
