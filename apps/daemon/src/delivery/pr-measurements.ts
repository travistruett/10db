import {
  asksForMeasurement,
  EvidenceKind,
  MeasurementKind,
  measurementOf,
  OWNED_MEASURE_NOTE,
  StepRole,
  WorkstreamState,
  type MeasurementRecord,
  type WorkstreamId,
  type WorkstreamStep,
} from '@10db/contracts';
import { getTask, getWorkstreamRow, newestEvidenceOfKind, type DbReader } from '@10db/db';
import { acceptedCriteria } from '../acceptance';
import type { MeasuredCriterion } from './pr-text';

/** What a run's sessions wrote that may record a measurement: the build's reports and the checks' notes. */
function accounts(steps: readonly WorkstreamStep[]): string[] {
  return steps
    .flatMap((step) => [
      step.report,
      // A Plan step's result says what is to be measured, never what was.
      step.role === StepRole.Review || step.role === StepRole.Qa ? step.result : null,
    ])
    .filter((account) => account !== undefined && account !== null)
    .sort((a, b) => b.at.localeCompare(a.at))
    .map((account) => account.summary);
}

/** The newest record with numbers; with none, the newest that says anything of the criterion. */
function recordIn(texts: readonly string[], criterion: string): MeasurementRecord | null {
  const records = texts
    .map((text) => measurementOf(text, criterion))
    .filter((record) => record !== null);
  return records.find((r) => r.kind === MeasurementKind.Measured) ?? records[0] ?? null;
}

/**
 * The criteria 10db times when the run lands: those its last acceptance read left to the landing, which the builder
 * has not accepted. Read from that row, never from what 10db could time today, since the row is what the landing
 * reads. Only a finished run records a landing, so a failed one that ships anyway has none timed.
 */
function timedAtLanding(db: DbReader, id: WorkstreamId, state: WorkstreamState): Set<string> {
  if (state !== WorkstreamState.Done) return new Set();
  const newest = newestEvidenceOfKind(db, id, EvidenceKind.Acceptance);
  if (newest?.kind !== EvidenceKind.Acceptance || newest.detail === null) return new Set();
  const accepted = acceptedCriteria(db, id);
  return new Set(
    newest.detail.criteria
      .filter((r) => r.note === OWNED_MEASURE_NOTE && !accepted.has(r.criterion))
      .map((r) => r.criterion),
  );
}

/**
 * What a pull request's "Measurements" section shows: every criterion of the given runs' tasks that 10db times at
 * landing, and every other that asks for a measurement, with what their sessions recorded for it.
 */
export function measurementsOfRuns(
  db: DbReader,
  runs: readonly WorkstreamId[],
): MeasuredCriterion[] {
  return runs.flatMap((id) => {
    const row = getWorkstreamRow(db, id);
    const task = getTask(db, row.taskId);
    const texts = accounts(row.steps);
    const timed = timedAtLanding(db, id, row.state);
    return task.acceptanceCriteria.flatMap((criterion): MeasuredCriterion[] => {
      if (timed.has(criterion))
        return [{ task: task.title, criterion, record: null, atLanding: true }];
      if (!asksForMeasurement(criterion)) return [];
      return [{ task: task.title, criterion, record: recordIn(texts, criterion) }];
    });
  });
}
