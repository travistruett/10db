import {
  asksForMeasurement,
  MeasurementKind,
  measurementOf,
  ownedMeasureOf,
  StepRole,
  type MeasurementRecord,
  type WorkstreamId,
  type WorkstreamStep,
} from '@10db/contracts';
import { getTask, getWorkstreamRow, type DbReader } from '@10db/db';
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
 * What a pull request's "Measurements" section shows: every criterion of the given runs' tasks that asks for a
 * measurement, with what their sessions recorded for it.
 */
export function measurementsOfRuns(
  db: DbReader,
  runs: readonly WorkstreamId[],
): MeasuredCriterion[] {
  return runs.flatMap((id) => {
    const row = getWorkstreamRow(db, id);
    const task = getTask(db, row.taskId);
    const texts = accounts(row.steps);
    return task.acceptanceCriteria.filter(asksForMeasurement).map((criterion) => ({
      task: task.title,
      criterion,
      record: recordIn(texts, criterion),
      byTenDb: ownedMeasureOf(criterion) !== null,
    }));
  });
}
