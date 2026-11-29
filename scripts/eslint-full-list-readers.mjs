// The db readers that build a whole DTO for every row they match, and the files that may import them.
// Engine code (the scheduler, timers, the inbox, trust, watchers, retention, summaries) asks small
// questions: it reads a narrow query that returns only the columns it needs. Only the daemon's wiring
// of the API's list routes (`apps/daemon/src/daemon/services.ts`) and tests import these readers freely.

/** Each reader and what to read instead; the message is shown at the import. */
export const FULL_LIST_READERS = {
  listWorkstreams:
    "listWorkstreams builds every matching run's whole DTO (task titles, session counts, revert evidence). Read `listWorkstreamPlaces`, `liveWorkstreamIds`, `getWorkstreamRow` or `listRetryableFailedRuns`, or add a narrow query beside them in packages/db/src/store/workstreams.ts.",
  listTasks:
    "listTasks builds every task's whole DTO, with its dependencies, latest run and passes. Read `getTask`, `getTasks` or `findOpenTaskByFirstLine`, or add a narrow query beside them in packages/db/src/store/tasks.ts.",
  listBatches:
    "listBatches builds every matching batch's whole DTO. Read `listUnfinishedBatches`, `findUnfinishedBatch`, `getBatchRow` or `findBatchByWorktreePath`, or add a narrow query beside them in packages/db/src/store/batches.ts.",
  listInbox:
    "listInbox builds every matching card's whole DTO, with its sends and people. Read `findOpenByFoldKey`, `listOpenByFoldKeyPrefix`, `hasAnsweredByFoldKey`, `openItemsForWorkstream` or `listOpenFlagRows`, or add a narrow query beside them in packages/db/src/store/inbox.ts.",
  listGoalSummaries:
    "listGoalSummaries builds every goal's digest. Read the one goal you need with `getGoal`, or add a narrow query in packages/db/src/store/goals.ts.",
  listGoals:
    "listGoals builds every goal's whole DTO. Read the one goal you need with `getGoal`, or add a narrow query in packages/db/src/store/goals.ts.",
};

/** The daemon file that wires the API's list routes to the readers. */
export const API_LIST_ROUTE_SERVICES = 'apps/daemon/src/daemon/services.ts';

/**
 * Engine files that imported a reader before the rule: each may keep only the readers named here.
 * A file leaves this table when its reads become narrow queries; nothing joins it.
 */
export const IMPORTS_BEFORE_THE_RULE = {
  'apps/daemon/src/accounts/moves.ts': ['listWorkstreams'],
  'apps/daemon/src/accounts/pauses.ts': ['listWorkstreams'],
  'apps/daemon/src/accounts/preparer.ts': ['listInbox'],
  'apps/daemon/src/accounts/stale-cards.ts': ['listInbox'],
  'apps/daemon/src/daemon/page-label-guess.ts': ['listTasks'],
  'apps/daemon/src/delivery/base-update.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/batch-members.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/branch-sweep.ts': ['listBatches'],
  'apps/daemon/src/delivery/checkout.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/ci-fix.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/ci-stop.ts': ['listBatches', 'listWorkstreams'],
  'apps/daemon/src/delivery/cutting-tasks.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/flaky-tests.ts': ['listTasks'],
  'apps/daemon/src/delivery/folder-edits.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/kept-work-start.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/landing-join.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/landing.ts': ['listBatches', 'listTasks', 'listWorkstreams'],
  'apps/daemon/src/delivery/pass-open.ts': ['listBatches'],
  'apps/daemon/src/delivery/pass-recover.ts': ['listInbox'],
  'apps/daemon/src/delivery/pass-settle.ts': ['listBatches'],
  'apps/daemon/src/delivery/pass-stack.ts': ['listInbox'],
  'apps/daemon/src/delivery/recover.ts': ['listBatches', 'listWorkstreams'],
  'apps/daemon/src/delivery/restart.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/retired-landings.ts': ['listBatches', 'listTasks'],
  'apps/daemon/src/delivery/run-commits.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/second-review.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/ship.ts': ['listBatches', 'listWorkstreams'],
  'apps/daemon/src/delivery/skip-follow-up.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/skipped-card.ts': ['listInbox'],
  'apps/daemon/src/delivery/slack-picture-post.ts': ['listTasks'],
  'apps/daemon/src/delivery/slack-task-facts.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/stale-cards.ts': ['listInbox'],
  'apps/daemon/src/delivery/start-siblings.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/start.ts': ['listBatches', 'listWorkstreams'],
  'apps/daemon/src/delivery/watchpoint-hold.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/worktree-cleanup.ts': ['listWorkstreams'],
  'apps/daemon/src/inbox/conversation-cards.ts': ['listInbox'],
  'apps/daemon/src/inbox/out-of-moves-card.ts': ['listWorkstreams'],
  'apps/daemon/src/inbox/resolve-cards.ts': ['listInbox'],
  'apps/daemon/src/inbox/service.ts': ['listInbox'],
  'apps/daemon/src/linear/reporter-brief.ts': ['listWorkstreams'],
  'apps/daemon/src/linear/reporter-events.ts': ['listWorkstreams'],
  'apps/daemon/src/load/card-project.ts': ['listWorkstreams'],
  'apps/daemon/src/load/monitor.ts': ['listBatches', 'listWorkstreams'],
  'apps/daemon/src/mcp/claim-wait.ts': ['listInbox'],
  'apps/daemon/src/mcp/tools.ts': ['listWorkstreams'],
  'apps/daemon/src/ownership/shadow.ts': ['listWorkstreams'],
  'apps/daemon/src/pass/goal-pages.ts': ['listTasks', 'listWorkstreams'],
  'apps/daemon/src/pass/move-copy.ts': ['listInbox'],
  'apps/daemon/src/pictures/pictures.ts': ['listBatches', 'listTasks', 'listWorkstreams'],
  'apps/daemon/src/projects/archive-refusal.ts': ['listWorkstreams'],
  'apps/daemon/src/recovery/recover.ts': ['listInbox', 'listWorkstreams'],
  'apps/daemon/src/runner/lane-take-out.ts': ['listWorkstreams'],
  'apps/daemon/src/scheduler/admission.ts': ['listWorkstreams'],
  'apps/daemon/src/scheduler/scheduler.ts': ['listBatches', 'listWorkstreams'],
  'apps/daemon/src/shape/preview.ts': ['listWorkstreams'],
  'apps/daemon/src/stakeholders/drafts.ts': ['listInbox'],
  'apps/daemon/src/stalls/sweep.ts': ['listBatches', 'listWorkstreams'],
  'apps/daemon/src/team/candidates.ts': ['listTasks', 'listWorkstreams'],
  'apps/daemon/src/team/steps.ts': ['listWorkstreams'],
  'apps/daemon/src/test-value/test-value-follow-ups.ts': ['listTasks'],
  'apps/daemon/src/watcher/watcher.ts': ['listInbox'],
};

/**
 * The `no-restricted-imports` `paths` entries that forbid every reader but `readers` from `@10db/db`.
 */
function pathsFor(readers) {
  const forbidden = Object.keys(FULL_LIST_READERS).filter((name) => !readers.includes(name));
  return forbidden.map((name) => ({
    name: '@10db/db',
    importNames: [name],
    message: FULL_LIST_READERS[name],
  }));
}

/** The paths entries for a file that may import none of the readers. */
export const fullListReaderPaths = pathsFor([]);

/**
 * ESLint config blocks that keep the full-list readers out of engine code. `patterns` are the import
 * patterns the daemon's module blocks already enforce: a block replaces a rule's options rather than
 * merging them, so each block here repeats them.
 */
export function fullListReaderBlocks(patterns) {
  const baselineFiles = Object.keys(IMPORTS_BEFORE_THE_RULE);
  const byAllowed = new Map();
  for (const [file, readers] of Object.entries(IMPORTS_BEFORE_THE_RULE)) {
    const key = [...readers].sort().join(',');
    byAllowed.set(key, [...(byAllowed.get(key) ?? []), file]);
  }
  const options = (readers) => ['error', { patterns, paths: pathsFor(readers) }];
  return [
    {
      files: ['apps/daemon/src/*/**/*.ts'],
      ignores: ['**/*.test.ts', API_LIST_ROUTE_SERVICES, ...baselineFiles],
      rules: { 'no-restricted-imports': options([]) },
    },
    {
      files: ['apps/daemon/src/*/**/*.test.ts', API_LIST_ROUTE_SERVICES],
      rules: { 'no-restricted-imports': options(Object.keys(FULL_LIST_READERS)) },
    },
    ...[...byAllowed].map(([key, files]) => ({
      files,
      ignores: ['**/*.test.ts'],
      rules: { 'no-restricted-imports': options(key.split(',')) },
    })),
  ];
}
