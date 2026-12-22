import {
  StepRole,
  WorkstreamState,
  type ProjectId,
  type WorkstreamFailure,
  type WorkstreamId,
  type WorkstreamStep,
} from '@10db/contracts';
import { and, eq, inArray, sql } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader } from './store';

/** An ended run that started by building, with what its steps say of how it went. */
export interface BuildRun {
  readonly id: WorkstreamId;
  readonly failureKind: WorkstreamFailure | null;
  readonly steps: readonly WorkstreamStep[];
}

/**
 * A project's Done and Failed runs of the last `days` days that started by building, on tasks with at least
 * `criteria` acceptance criteria, whose first session was asked to run on `model`. Runs 10db started for work of its
 * own (a CI fix, a gate's fix) are left out; one Auto-start began is the builder's work and counts.
 */
export function listBuildRuns(
  db: DbReader,
  of: {
    readonly projectId: ProjectId;
    readonly model: string;
    readonly criteria: number;
    readonly days: number;
  },
): BuildRun[] {
  const { workstreams, tasks, sessions } = schema;
  return db
    .select({
      id: workstreams.id,
      failureKind: workstreams.failureKind,
      steps: workstreams.steps,
    })
    .from(workstreams)
    .innerJoin(tasks, eq(tasks.id, workstreams.taskId))
    .where(
      and(
        eq(workstreams.projectId, of.projectId),
        inArray(workstreams.state, [WorkstreamState.Done, WorkstreamState.Failed]),
        eq(workstreams.selfStarted, false),
        sql`${workstreams.createdAt} >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ${`-${String(of.days)} days`})`,
        sql`json_array_length(${tasks.acceptanceCriteria}) >= ${of.criteria}`,
        sql`json_extract(${workstreams.steps}, '$[0].role') = ${StepRole.Implement}`,
        sql`(select ${sessions.model} from ${sessions} where ${sessions.workstreamId} = ${workstreams.id} order by ${sessions.sequence} limit 1) = ${of.model}`,
      ),
    )
    .all();
}
