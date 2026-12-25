import {
  ACTIVE_STATES,
  BaseVerdict,
  mintId,
  type BatchId,
  type EvidenceId,
  type ProjectId,
  type TaskId,
  type VerdictSource,
  type WorkstreamId,
} from '@10db/contracts';
import { and, desc, eq, inArray, notInArray } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

export type BaseGateVerdictRow = typeof schema.baseGateVerdicts.$inferSelect;
export type GateFailureRunRow = typeof schema.gateFailureRuns.$inferSelect;

/**
 * The records kept per project and gate command. The cap bounds every read of a line, so the readers
 * return all of it and take no page.
 */
export const BASE_GATE_VERDICT_CAP = 200;

const newestFirst = [
  desc(schema.baseGateVerdicts.committedAt),
  desc(schema.baseGateVerdicts.createdAt),
  desc(schema.baseGateVerdicts.id),
];

export interface NewBaseGateVerdict {
  readonly projectId: ProjectId;
  readonly gateCommand: string;
  readonly commit: string;
  /** The commit's own date, ISO: retention orders by it. */
  readonly committedAt: string;
  readonly verdict: BaseVerdict;
  /** The failure keys of a red verdict; a green one keeps none. */
  readonly keys: readonly string[];
  readonly source: VerdictSource;
  readonly evidenceId: EvidenceId;
}

/**
 * Records what a gate run said of `commit`, then drops all but the newest 200 records of the project's
 * gate command by commit date, so a record derived at an older commit never outlives a newer one.
 */
export function recordBaseGateVerdict(
  ctx: WriteContext,
  input: NewBaseGateVerdict,
): BaseGateVerdictRow {
  const row: BaseGateVerdictRow = {
    id: mintId('BaseGateVerdict'),
    projectId: input.projectId,
    gateCommand: input.gateCommand,
    commitSha: input.commit,
    committedAt: input.committedAt,
    verdict: input.verdict,
    keys: input.verdict === BaseVerdict.Green ? [] : [...input.keys],
    source: input.source,
    evidenceId: input.evidenceId,
    createdAt: ctx.now,
  };
  ctx.tx.insert(schema.baseGateVerdicts).values(row).run();
  const line = and(
    eq(schema.baseGateVerdicts.projectId, input.projectId),
    eq(schema.baseGateVerdicts.gateCommand, input.gateCommand),
  );
  const newest = ctx.tx
    .select({ id: schema.baseGateVerdicts.id })
    .from(schema.baseGateVerdicts)
    .where(line)
    .orderBy(...newestFirst)
    .limit(BASE_GATE_VERDICT_CAP);
  ctx.tx
    .delete(schema.baseGateVerdicts)
    .where(and(line, notInArray(schema.baseGateVerdicts.id, newest)))
    .run();
  return row;
}

/** Every record of a project's gate command, newest commit first. */
export function listBaseGateVerdicts(
  db: DbReader,
  projectId: ProjectId,
  gateCommand: string,
): BaseGateVerdictRow[] {
  return db
    .select()
    .from(schema.baseGateVerdicts)
    .where(
      and(
        eq(schema.baseGateVerdicts.projectId, projectId),
        eq(schema.baseGateVerdicts.gateCommand, gateCommand),
      ),
    )
    .orderBy(...newestFirst)
    .all();
}

/** The records at one commit, newest first: a commit can carry a green and a red from different gates. */
export function baseGateVerdictsAt(
  db: DbReader,
  projectId: ProjectId,
  gateCommand: string,
  commit: string,
): BaseGateVerdictRow[] {
  return db
    .select()
    .from(schema.baseGateVerdicts)
    .where(
      and(
        eq(schema.baseGateVerdicts.projectId, projectId),
        eq(schema.baseGateVerdicts.gateCommand, gateCommand),
        eq(schema.baseGateVerdicts.commitSha, commit),
      ),
    )
    .orderBy(...newestFirst)
    .all();
}

export interface NewGateFailureRun {
  readonly workstreamId: WorkstreamId;
  readonly projectId: ProjectId;
  readonly gateCommand: string;
  readonly taskId: TaskId;
  readonly batchId: BatchId | null;
  readonly baseBranch: string;
  readonly base: string;
  readonly head: string;
  readonly keys: readonly string[];
  readonly evidenceId: EvidenceId;
}

/** Keeps a run's latest failing gate: a run's next failing gate replaces its row, and an ended run's row goes. */
export function upsertGateFailureRun(ctx: WriteContext, input: NewGateFailureRun): void {
  const values = { ...input, keys: [...input.keys], createdAt: ctx.now };
  ctx.tx
    .insert(schema.gateFailureRuns)
    .values(values)
    .onConflictDoUpdate({ target: schema.gateFailureRuns.workstreamId, set: values })
    .run();
  const live = ctx.tx
    .select({ id: schema.workstreams.id })
    .from(schema.workstreams)
    .where(inArray(schema.workstreams.state, [...ACTIVE_STATES]));
  ctx.tx
    .delete(schema.gateFailureRuns)
    .where(notInArray(schema.gateFailureRuns.workstreamId, live))
    .run();
}

/** Drops a run's row, when its gate passes. */
export function deleteGateFailureRun(ctx: WriteContext, workstreamId: WorkstreamId): void {
  ctx.tx
    .delete(schema.gateFailureRuns)
    .where(eq(schema.gateFailureRuns.workstreamId, workstreamId))
    .run();
}

/** The runs on a base branch whose latest gate of `gateCommand` failed. */
export function listGateFailureRuns(
  db: DbReader,
  projectId: ProjectId,
  gateCommand: string,
  baseBranch: string,
): GateFailureRunRow[] {
  return db
    .select()
    .from(schema.gateFailureRuns)
    .where(
      and(
        eq(schema.gateFailureRuns.projectId, projectId),
        eq(schema.gateFailureRuns.gateCommand, gateCommand),
        eq(schema.gateFailureRuns.baseBranch, baseBranch),
      ),
    )
    .all();
}
