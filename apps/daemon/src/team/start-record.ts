import {
  StepRole,
  Verdict,
  WorkstreamFailure,
  type ProjectId,
  type StepPlanDto,
  type WorkstreamStep,
} from '@10db/contracts';
import { listBuildRuns, type BuildRun, type DbReader } from '@10db/db';
import { readStoppedRun } from './stopped-run';

// Which model a project's larger tasks start on, learned from how its own runs went: a model that keeps stopping on
// them is passed over for one step up, until its record has aged out.

/** A task with this many acceptance criteria is a larger one. */
const LARGER = 3;
const RECORD_DAYS = 60;
/** Fewer runs than this say nothing of a model. */
const RUNS_NEEDED = 10;
const STOPPED_SHARE = 0.2;
/** One review that rejected the work this often stopped it, whatever became of the run after. */
const REJECTIONS = 3;

/** How a project's larger tasks went that started on one model. */
export interface StartRecord {
  readonly runs: number;
  readonly stopped: number;
}

function rejectionsOf(step: WorkstreamStep): number {
  return [...step.earlier, ...(step.result ? [step.result] : [])].filter(
    (result) => result.verdict === Verdict.Reject,
  ).length;
}

function hasStopped(db: DbReader, run: BuildRun): boolean {
  return (
    run.failureKind === WorkstreamFailure.RejectedAtLimit ||
    run.failureKind === WorkstreamFailure.NothingBuilt ||
    run.steps.some((step) => rejectionsOf(step) >= REJECTIONS) ||
    readStoppedRun(db, run.id) !== null
  );
}

export function startRecord(db: DbReader, projectId: ProjectId, model: string): StartRecord {
  const runs = listBuildRuns(db, { projectId, model, criteria: LARGER, days: RECORD_DAYS });
  return { runs: runs.length, stopped: runs.filter((run) => hasStopped(db, run)).length };
}

/** Pure: whether the record is long and bad enough to start the next larger task on a stronger model. */
export function startsStronger(record: StartRecord): boolean {
  return record.runs >= RUNS_NEEDED && record.stopped >= record.runs * STOPPED_SHARE;
}

/**
 * The plan with its building steps one model up, when it starts by building a larger task on a model that keeps
 * stopping on them here. `stronger` answers the step it moves to, or the same one where the model must stay.
 */
export function onItsRecord(
  db: DbReader,
  task: { readonly projectId: ProjectId; readonly acceptanceCriteria: readonly string[] },
  plan: StepPlanDto,
  stronger: (step: WorkstreamStep, why: string) => WorkstreamStep,
): StepPlanDto {
  const [first] = plan.steps;
  if (first?.role !== StepRole.Implement || task.acceptanceCriteria.length < LARGER) return plan;
  const record = startRecord(db, task.projectId, first.model);
  if (!startsStronger(record)) return plan;
  const why = `${String(record.stopped)} of ${String(record.runs)} tasks like it stopped on it here`;
  return {
    ...plan,
    steps: plan.steps.map((step) =>
      step.role === StepRole.Implement && step.model === first.model ? stronger(step, why) : step,
    ),
  };
}
