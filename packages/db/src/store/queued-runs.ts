import {
  NotFoundError,
  WorkstreamState,
  type AccountId,
  type BatchDto,
  type BatchId,
  type ClaimKind,
  type PassDto,
  type PassId,
  type ProjectDto,
  type ProjectId,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import { asc, eq, inArray } from 'drizzle-orm';
import * as schema from '../schema';
import type { AccountRow } from './accounts';
import { toBatchDto } from './batches';
import { toPassDto } from './passes';
import { toProjectDto } from './projects';
import type { DbReader } from './store';
import type { WorkstreamRow } from './workstreams';

/** What the scheduler reads of a queued run's task. */
export interface QueuedTask {
  readonly id: TaskId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly areas: string[];
  readonly passId: PassId | null;
  /** The pass whose copy this task's session sets up (`tasks.copy_setup_pass_id`); null for any other task. */
  readonly setsUpPass: PassId | null;
  /** The project whose onboarding this task's session repairs (`tasks.onboarding_project_id`); null for any other task. */
  readonly repairsProject: ProjectId | null;
  readonly boardColumnId: string | null;
  /** The claims that own the task's saved work (`tasks.kept_claims`); empty with none saved. A start asks for them. */
  readonly keptClaims: readonly { readonly kind: ClaimKind; readonly name: string }[];
}

/** Every queued run and what the scheduler's checks read around it, as the tables stood when it was read. */
export interface QueuedRuns {
  /** The queued runs, oldest first; the caller puts them in queue order. */
  readonly runs: readonly WorkstreamRow[];
  readonly tasks: ReadonlyMap<TaskId, QueuedTask>;
  readonly projects: ReadonlyMap<ProjectId, ProjectDto>;
  readonly accounts: ReadonlyMap<AccountId, AccountRow>;
  readonly batches: ReadonlyMap<BatchId, BatchDto>;
  /** The passes that own the runs' tasks, whatever state they are in. */
  readonly passes: ReadonlyMap<PassId, PassDto>;
  /** The runs that have had a session. */
  readonly started: ReadonlySet<WorkstreamId>;
  /** The queued tasks that depend on another task. */
  readonly dependents: ReadonlySet<TaskId>;
}

/**
 * The queued runs and everything the scheduler's checks read around them, in a fixed number of queries
 * however many runs are queued: each table is read once, narrowed by a subquery on the queued runs.
 */
export function readQueuedRuns(db: DbReader): QueuedRuns {
  const queued = eq(schema.workstreams.state, WorkstreamState.Queued);
  const runs = db
    .select()
    .from(schema.workstreams)
    .where(queued)
    .orderBy(asc(schema.workstreams.createdAt), asc(schema.workstreams.id))
    .all();
  if (runs.length === 0) {
    return {
      runs,
      tasks: new Map(),
      projects: new Map(),
      accounts: new Map(),
      batches: new Map(),
      passes: new Map(),
      started: new Set(),
      dependents: new Set(),
    };
  }
  // Subqueries rather than bound lists of ids, so a long queue never meets SQLite's variable limit.
  const queuedIds = db.select({ id: schema.workstreams.id }).from(schema.workstreams).where(queued);
  const queuedTaskIds = db
    .select({ id: schema.workstreams.taskId })
    .from(schema.workstreams)
    .where(queued);
  const queuedProjectIds = db
    .select({ id: schema.workstreams.projectId })
    .from(schema.workstreams)
    .where(queued);
  const queuedBatchIds = db
    .select({ id: schema.workstreams.batchId })
    .from(schema.workstreams)
    .where(queued);

  const tasks = new Map(
    db
      .select({
        id: schema.tasks.id,
        projectId: schema.tasks.projectId,
        title: schema.tasks.title,
        areas: schema.tasks.areas,
        passId: schema.tasks.passId,
        setsUpPass: schema.tasks.copySetupPassId,
        repairsProject: schema.tasks.onboardingProjectId,
        boardColumnId: schema.tasks.boardColumnId,
        keptClaims: schema.tasks.keptClaims,
        keptWorkSha: schema.tasks.keptWorkSha,
      })
      .from(schema.tasks)
      .where(inArray(schema.tasks.id, queuedTaskIds))
      .all()
      .map(({ keptWorkSha, keptClaims, ...task }) => [
        task.id,
        // Saved work that went back leaves its claims on the row; a start asks for none of them.
        { ...task, keptClaims: keptWorkSha === null ? [] : keptClaims },
      ]),
  );
  const projects = new Map(
    db
      .select()
      .from(schema.projects)
      .where(inArray(schema.projects.id, queuedProjectIds))
      .all()
      .map((project) => [project.id, toProjectDto(project)]),
  );
  const accounts = new Map(
    db
      .select()
      .from(schema.accounts)
      .where(
        inArray(
          schema.accounts.id,
          db
            .select({ id: schema.projects.accountId })
            .from(schema.projects)
            .where(inArray(schema.projects.id, queuedProjectIds)),
        ),
      )
      .all()
      .map((account) => [account.id, account]),
  );
  const batches = new Map(
    db
      .select()
      .from(schema.batches)
      .where(inArray(schema.batches.id, queuedBatchIds))
      .all()
      .map((batch) => [batch.id, toBatchDto(batch)]),
  );
  const passes = new Map(
    db
      .select({ pass: schema.passes, folder: schema.batches.worktreePath })
      .from(schema.passes)
      .leftJoin(schema.batches, eq(schema.batches.id, schema.passes.batchId))
      .where(
        inArray(
          schema.passes.id,
          db
            .select({ id: schema.tasks.passId })
            .from(schema.tasks)
            .where(inArray(schema.tasks.id, queuedTaskIds)),
        ),
      )
      .all()
      .map((joined) => [joined.pass.id, toPassDto(joined)]),
  );
  const started = new Set(
    db
      .selectDistinct({ id: schema.sessions.workstreamId })
      .from(schema.sessions)
      .where(inArray(schema.sessions.workstreamId, queuedIds))
      .all()
      .flatMap((row) => (row.id === null ? [] : [row.id])),
  );
  const dependents = new Set(
    db
      .selectDistinct({ id: schema.taskDeps.taskId })
      .from(schema.taskDeps)
      .where(inArray(schema.taskDeps.taskId, queuedTaskIds))
      .all()
      .map((row) => row.id),
  );
  return { runs, tasks, projects, accounts, batches, passes, started, dependents };
}

/** A run that holds a claim, and its task. */
export interface ClaimHolderRun {
  readonly workstreamId: WorkstreamId;
  readonly taskId: TaskId;
  readonly title: string;
  readonly state: WorkstreamRow['state'];
}

/** The run with this id and its task's title, in one query. */
export function getClaimHolderRun(db: DbReader, id: WorkstreamId): ClaimHolderRun {
  const row = db
    .select({
      workstreamId: schema.workstreams.id,
      taskId: schema.workstreams.taskId,
      title: schema.tasks.title,
      state: schema.workstreams.state,
    })
    .from(schema.workstreams)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
    .where(eq(schema.workstreams.id, id))
    .get();
  if (!row) throw new NotFoundError('workstream', id);
  return row;
}
