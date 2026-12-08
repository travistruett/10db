// The db readers that build a whole DTO for every row they match, and the files that may import them.
// Engine code (the scheduler, timers, the inbox, trust, watchers, retention, summaries) asks small
// questions: it reads a narrow query that returns only the columns it needs. Only the daemon's wiring
// of the API's list routes (`apps/daemon/src/daemon/services.ts`) and tests import these readers freely.
//
// `listInbox` is not here: every caller asks for cards by state, project or a `recent` cap and reads the
// card itself (its kind, detail, options), so a card DTO is the answer, not a cost beyond it.

/** Each reader and what to read instead; the message is shown at the import. */
export const FULL_LIST_READERS: Record<string, string> = {
  listWorkstreams:
    "listWorkstreams builds every matching run's whole DTO (task titles, session counts, revert evidence). Read `listWorkstreamPlaces`, `listWorkstreamRows`, `countWorkstreams`, `liveWorkstreamIds`, `getWorkstreamRow` or `listRetryableFailedRuns`, or add a narrow query beside them in packages/db/src/store/workstreams.ts.",
  listTasks:
    "listTasks builds every task's whole DTO, with its dependencies, latest run and passes. Read `getTask`, `getTasks` or `findOpenTaskByFirstLine`, or add a narrow query beside them in packages/db/src/store/tasks.ts.",
  listBatches:
    "listBatches builds every matching batch's whole DTO. Read `listBatchIds`, `listUnfinishedBatches`, `findUnfinishedBatch`, `getBatchRow` or `findBatchByWorktreePath`, or add a narrow query beside them in packages/db/src/store/batches.ts.",
  listGoalSummaries:
    "listGoalSummaries builds every goal's digest. Read the one goal you need with `getGoal`, or add a narrow query in packages/db/src/store/goals.ts.",
  listGoals:
    "listGoals builds every goal's whole DTO. Read the one goal you need with `getGoal`, or add a narrow query in packages/db/src/store/goals.ts.",
};

/** The daemon file that wires the API's list routes to the readers. */
export const API_LIST_ROUTE_SERVICES = 'apps/daemon/src/daemon/services.ts';

/**
 * Engine files that imported a reader before the rule: each may keep only the readers named here.
 * A file leaves this table when its reads become narrow queries; nothing joins it. The scheduler, the
 * watcher, the inbox module and trust are not in it.
 */
export const IMPORTS_BEFORE_THE_RULE: Record<string, string[]> = {
  'apps/daemon/src/accounts/moves.ts': ['listWorkstreams'],
  'apps/daemon/src/accounts/pauses.ts': ['listWorkstreams'],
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
  'apps/daemon/src/delivery/pass-settle.ts': ['listBatches'],
  'apps/daemon/src/delivery/recover.ts': ['listBatches', 'listWorkstreams'],
  'apps/daemon/src/delivery/restart.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/retired-landings.ts': ['listBatches', 'listTasks'],
  'apps/daemon/src/delivery/run-commits.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/second-review.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/ship.ts': ['listBatches', 'listWorkstreams'],
  'apps/daemon/src/delivery/skip-follow-up.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/slack-picture-post.ts': ['listTasks'],
  'apps/daemon/src/delivery/slack-task-facts.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/start-siblings.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/start.ts': ['listBatches', 'listWorkstreams'],
  'apps/daemon/src/delivery/watchpoint-hold.ts': ['listWorkstreams'],
  'apps/daemon/src/delivery/worktree-cleanup.ts': ['listWorkstreams'],
  'apps/daemon/src/linear/reporter-brief.ts': ['listWorkstreams'],
  'apps/daemon/src/linear/reporter-events.ts': ['listWorkstreams'],
  'apps/daemon/src/load/card-project.ts': ['listWorkstreams'],
  'apps/daemon/src/load/monitor.ts': ['listBatches', 'listWorkstreams'],
  'apps/daemon/src/mcp/tools.ts': ['listWorkstreams'],
  'apps/daemon/src/ownership/shadow.ts': ['listWorkstreams'],
  'apps/daemon/src/pass/goal-pages.ts': ['listTasks', 'listWorkstreams'],
  'apps/daemon/src/pictures/pictures.ts': ['listBatches', 'listTasks', 'listWorkstreams'],
  'apps/daemon/src/projects/archive-refusal.ts': ['listWorkstreams'],
  'apps/daemon/src/recovery/recover.ts': ['listWorkstreams'],
  'apps/daemon/src/runner/lane-take-out.ts': ['listWorkstreams'],
  'apps/daemon/src/shape/preview.ts': ['listWorkstreams'],
  'apps/daemon/src/stalls/sweep.ts': ['listBatches', 'listWorkstreams'],
  'apps/daemon/src/team/candidates.ts': ['listTasks', 'listWorkstreams'],
  'apps/daemon/src/team/steps.ts': ['listWorkstreams'],
  'apps/daemon/src/test-value/test-value-follow-ups.ts': ['listTasks'],
};
