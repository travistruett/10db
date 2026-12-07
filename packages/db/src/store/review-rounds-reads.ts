import {
  effectiveRigor,
  type Rigor,
  type StepRole,
  type TaskId,
  type WorkstreamStep,
} from '@10db/contracts';
import { desc, eq, inArray, sql } from 'drizzle-orm';
import * as schema from '../schema';
import { listKinds } from './kinds';
import type { DbReader } from './store';

export interface ReviewedRun {
  readonly taskId: TaskId;
  /** The rigor the task would run at now. */
  readonly rigor: Rigor;
  readonly steps: readonly WorkstreamStep[];
}

/**
 * Every run of the `limit` tasks with the newest verdict from one of `roles`. The tasks are picked in the
 * query, over the verdict a step holds and the ones it kept, so only their steps are read.
 */
export function readReviewedRuns(
  db: DbReader,
  input: { readonly roles: readonly StepRole[]; readonly limit: number },
): ReviewedRun[] {
  const roles = sql.join(
    input.roles.map((role) => sql`${role}`),
    sql`, `,
  );
  const newestVerdict = sql<string | null>`max((
    SELECT max(result.value ->> '$.at')
    FROM json_each(${schema.workstreams.steps}) AS step,
      json_each(json_insert(coalesce(step.value -> '$.earlier', '[]'), '$[#]', step.value -> '$.result')) AS result
    WHERE step.value ->> '$.role' IN (${roles}) AND result.value ->> '$.verdict' IS NOT NULL
  ))`;
  const taskIds = db
    .select({ taskId: schema.workstreams.taskId })
    .from(schema.workstreams)
    .groupBy(schema.workstreams.taskId)
    .having(sql`${newestVerdict} IS NOT NULL`)
    .orderBy(desc(newestVerdict))
    .limit(input.limit)
    .all()
    .map((row) => row.taskId);
  if (taskIds.length === 0) return [];
  const kinds = listKinds(db);
  return db
    .select({
      taskId: schema.workstreams.taskId,
      steps: schema.workstreams.steps,
      rigor: schema.tasks.rigor,
      taskKinds: schema.tasks.kinds,
      projectDefault: schema.projects.defaultRigor,
    })
    .from(schema.workstreams)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
    .innerJoin(schema.projects, eq(schema.projects.id, schema.workstreams.projectId))
    .where(inArray(schema.workstreams.taskId, taskIds))
    .all()
    .map(({ taskId, steps, ...rigor }) => ({
      taskId,
      steps,
      rigor: effectiveRigor({ ...rigor, kinds }),
    }));
}
