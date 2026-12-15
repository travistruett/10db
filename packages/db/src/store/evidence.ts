import {
  BatchState,
  type AcceptanceDetail,
  type WatchpointDetail,
  type EvalCoverageDetail,
  GateCheckDetail,
  type LandingCheck,
  type LandingDetail,
  type LandingRoute,
  EventType,
  EvidenceKind,
  mintId,
  NotFoundError,
  PullRequestState,
  EvidenceDto,
  type EvidenceId,
  type ProjectId,
  type TaskId,
  type TaskScreenId,
  type BatchId,
  type WorkstreamId,
  WorkstreamState,
} from '@10db/contracts';
import { and, asc, desc, eq, gte, inArray, isNull, like, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import * as schema from '../schema';
import { ofActiveProject } from './projects';
import type { DbReader, WriteContext } from './store';

interface NewEvidenceBase {
  readonly workstreamId: WorkstreamId;
  readonly summary: string;
  readonly logPath: string | null;
  readonly commitShas: readonly string[];
}

/** A gate or agent check records its command and exit code; a note or `no_revert` record has neither; a browser record names its picture. */
export type NewEvidence =
  | (NewEvidenceBase & {
      readonly kind: typeof EvidenceKind.Agent;
      readonly command: string;
      readonly exitCode: number;
    })
  | (NewEvidenceBase & {
      readonly kind: typeof EvidenceKind.Gate;
      readonly command: string;
      readonly exitCode: number;
      /** What the check judged and how it ran; absent when the caller has no reading of it. */
      readonly detail?: GateCheckDetail | null;
    })
  | (NewEvidenceBase & {
      readonly kind: typeof EvidenceKind.Builder | typeof EvidenceKind.NoRevert;
      readonly command: null;
      readonly exitCode: null;
    })
  | (NewEvidenceBase & {
      readonly kind: typeof EvidenceKind.Watchpoint;
      readonly command: null;
      readonly exitCode: null;
      readonly detail: WatchpointDetail;
    })
  | (NewEvidenceBase & {
      readonly kind: typeof EvidenceKind.EvalCoverage;
      readonly command: null;
      readonly exitCode: null;
      readonly detail: EvalCoverageDetail;
    })
  | (NewEvidenceBase & {
      readonly kind: typeof EvidenceKind.Acceptance;
      readonly command: null;
      readonly exitCode: null;
      readonly detail: AcceptanceDetail;
    })
  | (NewEvidenceBase & {
      readonly kind: typeof EvidenceKind.Landing;
      readonly command: null;
      readonly exitCode: null;
      readonly detail: LandingDetail;
    })
  | (NewEvidenceBase & {
      readonly kind: typeof EvidenceKind.Browser;
      readonly command: null;
      readonly exitCode: null;
      readonly screenId: TaskScreenId;
    });

/** A stored evidence row does not satisfy the evidence contract. */
export class InvalidEvidenceRowError extends Error {
  override readonly name = 'InvalidEvidenceRowError';
  readonly evidenceId: string;

  constructor(evidenceId: string, cause: unknown) {
    super(`evidence ${evidenceId} is not a valid evidence record`, { cause });
    this.evidenceId = evidenceId;
  }
}

function parseRow(row: { readonly id: string }): EvidenceDto {
  const parsed = EvidenceDto.safeParse(row);
  if (!parsed.success) throw new InvalidEvidenceRowError(row.id, parsed.error);
  return parsed.data;
}

/** Validates the newest landing row of each finished run in a recent merged root or shipped fix. */
export function validateRecentMergedLandingEvidence(db: DbReader, sinceIso: string): void {
  const roots = alias(schema.batches, 'evidence_landing_roots');
  const rootId = sql<BatchId>`coalesce(${schema.batches.ciFixOf}, ${schema.batches.id})`;
  const rows = db
    .select({ evidence: schema.evidence, workstreamId: schema.workstreams.id })
    .from(schema.evidence)
    .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.evidence.workstreamId))
    .innerJoin(schema.batches, eq(schema.batches.id, schema.workstreams.batchId))
    .innerJoin(roots, eq(roots.id, rootId))
    .where(
      and(
        eq(schema.evidence.kind, EvidenceKind.Landing),
        eq(schema.workstreams.state, WorkstreamState.Done),
        eq(schema.batches.state, BatchState.Shipped),
        eq(schema.batches.projectId, roots.projectId),
        eq(schema.batches.prUrl, roots.prUrl),
        ofActiveProject(roots.projectId),
        eq(roots.state, BatchState.Shipped),
        gte(roots.updatedAt, sinceIso),
        isNull(roots.ciFixOf),
        eq(roots.prState, PullRequestState.Merged),
      ),
    )
    .orderBy(asc(schema.workstreams.id), desc(schema.evidence.id))
    .all();
  const seen = new Set<WorkstreamId>();
  for (const row of rows) {
    if (seen.has(row.workstreamId)) continue;
    seen.add(row.workstreamId);
    parseRow(row.evidence);
  }
}

export function insertEvidence(ctx: WriteContext, input: NewEvidence): EvidenceDto {
  const stamp = { id: mintId('Evidence'), commitShas: [...input.commitShas], createdAt: ctx.now };
  // Acceptance, Watchpoint and EvalCoverage rows keep the reading they carry; every other kind has none.
  const row: EvidenceDto =
    input.kind === EvidenceKind.Acceptance ||
    input.kind === EvidenceKind.Watchpoint ||
    input.kind === EvidenceKind.EvalCoverage ||
    input.kind === EvidenceKind.Landing
      ? { ...input, ...stamp }
      : input.kind === EvidenceKind.Gate
        ? // A detail that does not parse is dropped: a stored row that fails the contract would make every read of the run's evidence throw.
          { ...input, ...stamp, detail: GateCheckDetail.safeParse(input.detail).data ?? null }
        : { ...input, ...stamp, detail: null };
  ctx.tx
    .insert(schema.evidence)
    .values({ ...row, screenId: input.kind === EvidenceKind.Browser ? input.screenId : null })
    .run();
  ctx.emit({
    type: EventType.EvidenceRecorded,
    entityType: 'evidence',
    entityId: row.id,
    data: { workstreamId: input.workstreamId, exitCode: input.exitCode, kind: input.kind },
  });
  return row;
}

/** The run's newest landing record, or null when nothing has landed for it. */
export function landingOf(db: DbReader, id: WorkstreamId): LandingDetail | null {
  const row = db
    .select()
    .from(schema.evidence)
    .where(
      and(eq(schema.evidence.workstreamId, id), eq(schema.evidence.kind, EvidenceKind.Landing)),
    )
    .orderBy(desc(schema.evidence.id))
    .get();
  if (!row) return null;
  const parsed = parseRow(row);
  return parsed.kind === EvidenceKind.Landing ? parsed.detail : null;
}

/**
 * The check of the project's newest landing by one of `routes` that recorded one, or null when none did. A
 * landing with no check is passed over.
 */
export function lastLandingCheckOfProject(
  db: DbReader,
  projectId: ProjectId,
  routes: readonly LandingRoute[],
): LandingCheck | null {
  const rows = db
    .select({ evidence: schema.evidence })
    .from(schema.evidence)
    .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.evidence.workstreamId))
    .where(
      and(
        eq(schema.workstreams.projectId, projectId),
        eq(schema.evidence.kind, EvidenceKind.Landing),
      ),
    )
    .orderBy(desc(schema.evidence.id))
    .limit(LANDING_LOOKBACK)
    .all();
  for (const { evidence } of rows) {
    const parsed = parseRow(evidence);
    if (
      parsed.kind === EvidenceKind.Landing &&
      routes.includes(parsed.detail.route) &&
      parsed.detail.check !== null
    )
      return parsed.detail.check;
  }
  return null;
}

/** How many of a project's newest landings are looked through for one that recorded a check. */
const LANDING_LOOKBACK = 20;

export function getEvidence(db: DbReader, id: EvidenceId): EvidenceDto {
  const row = db.select().from(schema.evidence).where(eq(schema.evidence.id, id)).get();
  if (!row) throw new NotFoundError('evidence', id);
  return parseRow(row);
}

export function listEvidence(db: DbReader, workstreamId: WorkstreamId): EvidenceDto[] {
  return db
    .select()
    .from(schema.evidence)
    .where(eq(schema.evidence.workstreamId, workstreamId))
    .orderBy(asc(schema.evidence.id))
    .all()
    .map(parseRow);
}

/** One gate verdict of a run in a project, as the blame table reads it across the project's runs. */
export interface ProjectGateVerdict {
  readonly workstreamId: WorkstreamId;
  readonly taskId: TaskId;
  readonly command: string | null;
  readonly exitCode: number | null;
  readonly summary: string;
  readonly commitShas: readonly string[];
  readonly createdAt: string;
}

/**
 * The gate evidence of every run in a project, oldest first: recorded at or after `since`, and with a
 * commit among its `commitShas` named `sha`, when either is given.
 */
export function projectGateVerdicts(
  db: DbReader,
  projectId: ProjectId,
  filter: { readonly since?: string; readonly sha?: string } = {},
): ProjectGateVerdict[] {
  return db
    .select({
      workstreamId: schema.evidence.workstreamId,
      taskId: schema.workstreams.taskId,
      command: schema.evidence.command,
      exitCode: schema.evidence.exitCode,
      summary: schema.evidence.summary,
      commitShas: schema.evidence.commitShas,
      createdAt: schema.evidence.createdAt,
    })
    .from(schema.evidence)
    .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.evidence.workstreamId))
    .where(
      and(
        eq(schema.workstreams.projectId, projectId),
        eq(schema.evidence.kind, EvidenceKind.Gate),
        filter.since === undefined ? undefined : gte(schema.evidence.createdAt, filter.since),
        filter.sha === undefined
          ? undefined
          : like(schema.evidence.commitShas, `%"${filter.sha}"%`),
      ),
    )
    .orderBy(asc(schema.evidence.id))
    .all();
}

/** A workstream's newest evidence row of one kind, read without parsing its other rows; null when it has none. */
export function newestEvidenceOfKind(
  db: DbReader,
  workstreamId: WorkstreamId,
  kind: EvidenceKind,
): EvidenceDto | null {
  const row = db
    .select()
    .from(schema.evidence)
    .where(and(eq(schema.evidence.workstreamId, workstreamId), eq(schema.evidence.kind, kind)))
    .orderBy(desc(schema.evidence.id))
    .get();
  return row === undefined ? null : parseRow(row);
}

/** The newest evidence row of one kind for each of the workstreams, in one read; a workstream with none is absent. */
export function newestEvidenceOfKindIn(
  db: DbReader,
  workstreamIds: readonly WorkstreamId[],
  kind: EvidenceKind,
): Map<WorkstreamId, EvidenceDto> {
  const out = new Map<WorkstreamId, EvidenceDto>();
  if (workstreamIds.length === 0) return out;
  const rows = db
    .select()
    .from(schema.evidence)
    .where(
      and(
        inArray(schema.evidence.workstreamId, [...workstreamIds]),
        eq(schema.evidence.kind, kind),
      ),
    )
    .orderBy(asc(schema.evidence.id))
    .all();
  // Oldest first, so the last of each workstream wins.
  for (const row of rows) out.set(row.workstreamId, parseRow(row));
  return out;
}
