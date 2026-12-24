import {
  blockingFindings,
  clipText,
  isTerminal,
  nonBlockingFindings,
  planOf,
  reportOf,
  reviewRounds,
  ROLE_LABEL,
  type BatchDto,
  type InboxItemDto,
  type ReviewRound,
  type TaskDto,
  type WorkstreamDto,
} from '@10db/contracts';
import {
  getBatch,
  getWorkstream,
  latestWorkstreamOf,
  openItemsForWorkstream,
  pageActivity,
  type DbReader,
} from '@10db/db';

// What `get_task` answers: one task as its drawer shows it, small enough to read before each answer.

/** Characters kept of the plan and the build's report, whose first lines say the most. */
const LONG_TEXT = 5_000;
/** Characters kept of a review's summary and of an open question's text. */
const SHORT_TEXT = 2_500;
/** The latest reviews and notices sent along; older ones rarely bear on where the task stands. */
const REVIEWS = 4;
const NOTICES = 12;

const reviewView = (round: ReviewRound) => ({
  by: round.personaName || ROLE_LABEL[round.role],
  verdict: round.result.verdict,
  at: round.result.at,
  summary: clipText(round.result.summary, SHORT_TEXT),
  blocking: blockingFindings(round.result).map(({ location, text }) => ({ location, text })),
  notBlocking: nonBlockingFindings(round.result).map(({ location, text }) => ({ location, text })),
});

const questionView = (item: InboxItemDto) => ({
  title: item.title,
  text: clipText(item.body, SHORT_TEXT),
  options: item.options.map(({ label, description }) => ({ label, description })),
  recommendation: item.recommendation,
});

const runView = (run: WorkstreamDto) => ({
  state: run.state,
  startedAt: run.createdAt,
  lastActivityAt: run.lastActivityAt,
  // A run that ended holds no step now, whatever its index still points at.
  step: isTerminal(run.state) ? null : (run.steps[run.stepIndex]?.role ?? null),
  steps: run.steps.map((step) => ({
    role: step.role,
    status: step.status,
    timesSentBack: step.attempts,
    model: step.model,
  })),
  waitsFor: run.wait?.line ?? null,
  failure: run.failureReason,
  stopped: run.stopped,
});

const deliveryView = (batch: BatchDto) => ({
  branch: batch.branch,
  baseBranch: batch.baseBranch,
  state: batch.state,
  failure: batch.failure,
  mergesByItself: batch.autoMerge,
  pullRequest:
    batch.prUrl === null
      ? null
      : {
          url: batch.prUrl,
          state: batch.pr?.state ?? 'unknown',
          checks: batch.pr?.checks ?? 'unknown',
          failingChecks: batch.pr?.failingChecks.map((check) => check.name) ?? [],
          mergeBlocked: batch.prMergeBlocked,
        },
});

/** The task's words, where it stands, and what its latest run did, asked and delivered. */
export function taskForChat(db: DbReader, task: TaskDto) {
  const latest = latestWorkstreamOf(db, task.id);
  const run = latest === undefined ? null : getWorkstream(db, latest.id);
  const plan = run === null ? null : planOf(run.steps);
  const report = run === null ? null : reportOf(run.steps);
  return {
    task: {
      id: task.id,
      title: task.title,
      why: task.why,
      description: task.description,
      acceptanceCriteria: task.acceptanceCriteria,
      criterionMarks: task.criterionMarks,
      areas: task.areas,
      kinds: task.kinds.map((kind) => kind.key),
      rigor: task.effectiveRigor,
      issue: task.external?.url ?? null,
    },
    stands: {
      boardStatus: task.boardStatus,
      status: task.status,
      blocked: task.blocked ?? null,
      waitsOnTasks: task.unmetDependencies ?? [],
    },
    latestRun: run === null ? null : runView(run),
    plan: plan === null ? null : clipText(plan.summary, LONG_TEXT),
    buildReport: report === null ? null : clipText(report.summary, LONG_TEXT),
    reviews: run === null ? [] : reviewRounds(run.steps).slice(0, REVIEWS).map(reviewView),
    delivery: run === null || run.batchId === null ? null : deliveryView(getBatch(db, run.batchId)),
    openQuestions: run === null ? [] : openItemsForWorkstream(db, run.id).map(questionView),
    recentActivity: pageActivity(db, { task: task.id, pageSize: NOTICES }).rows.map((row) => ({
      at: row.at,
      line: row.line,
      body: row.body,
    })),
  };
}
