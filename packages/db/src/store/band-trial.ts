import {
  BAND_TRIAL_CROSSING_LINE,
  BandTrialState,
  HandoffArm,
  INITIAL_BAND_TRIAL,
  WorkstreamState,
  TRIAL_ARMS,
  type BandArmName,
  type WorkstreamStep,
} from '@10db/contracts';
import { and, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import * as schema from '../schema';
import { getAppSetting, setAppSetting } from './settings';
import type { DbReader, WriteContext } from './store';

const BAND_TRIAL_KEY = 'handoff-band-trial';

/** Where the trial stands; the start of one when nothing was stored or what is stored does not parse. */
export function getBandTrial(db: DbReader): BandTrialState {
  const stored = BandTrialState.safeParse(getAppSetting(db, BAND_TRIAL_KEY));
  return stored.success ? stored.data : INITIAL_BAND_TRIAL;
}

export function setBandTrial(ctx: WriteContext, state: BandTrialState): void {
  setAppSetting(ctx, BAND_TRIAL_KEY, state);
}

/** What a task's sessions spent, in the pieces a weighted total is made of. */
export interface BandSpend {
  readonly uncachedInputTokens: number;
  readonly cacheWriteTokens: number;
  readonly cacheReadTokens: number;
  readonly outputTokens: number;
}

/** A finished task on a trial arm, with what its first review said and what it cost. */
export interface FinishedBandTask {
  readonly arm: BandArmName;
  readonly steps: readonly WorkstreamStep[];
  readonly spent: BandSpend;
  /** What it had spent when its context first crossed the line; null when it never did. */
  readonly spentAtCrossing: BandSpend | null;
}

const isArm = (arm: string | null): arm is BandArmName =>
  TRIAL_ARMS.some((candidate) => candidate === arm);

/**
 * The workstreams that ended `DONE` on a trial arm, outside Workbench passes, with their steps and what
 * their sessions spent. Rows are as stored: the weights and the verdict reading belong to the caller.
 *
 * Only tasks made since the trial began count. Every task before it ran `control`, and counting those would
 * spend the looks on the control alone, so the trial begins at the first workstream drawn onto `a` or `c`.
 */
export function listFinishedBandTasks(db: DbReader): FinishedBandTask[] {
  const w = schema.workstreams;
  const s = schema.sessions;
  const began = db
    .select({ at: sql<string | null>`min(${w.createdAt})` })
    .from(w)
    .where(inArray(w.handoffArm, [HandoffArm.A, HandoffArm.C]))
    .get()?.at;
  if (began === null || began === undefined) return [];
  const rows = db
    .select({ id: w.id, arm: w.handoffArm, steps: w.steps })
    .from(w)
    .leftJoin(schema.batches, eq(schema.batches.id, w.batchId))
    .where(
      and(
        eq(w.state, WorkstreamState.Done),
        inArray(w.handoffArm, [HandoffArm.Control, HandoffArm.A, HandoffArm.C]),
        gte(w.createdAt, began),
        isNull(schema.batches.passId),
      ),
    )
    .all();
  if (rows.length === 0) return [];
  const spent = new Map<string, BandSpend>(
    db
      .select({
        id: s.workstreamId,
        uncachedInputTokens: sql<number>`coalesce(sum(max(${s.inputTokens} - ${s.cacheWriteTokens}, 0)), 0)`,
        cacheWriteTokens: sql<number>`coalesce(sum(${s.cacheWriteTokens}), 0)`,
        cacheReadTokens: sql<number>`coalesce(sum(${s.cachedTokens}), 0)`,
        outputTokens: sql<number>`coalesce(sum(${s.outputTokens}), 0)`,
      })
      .from(s)
      .where(inArray(s.workstreamId, [...new Set(rows.map((r) => r.id))]))
      .groupBy(s.workstreamId)
      .all()
      .flatMap(({ id, ...rest }) => (id === null ? [] : [[id, rest] as const])),
  );
  const crossed = new Map<string, BandSpend>(
    db
      .select({
        id: schema.handoffCrossings.workstreamId,
        uncachedInputTokens: schema.handoffCrossings.uncachedInputTokens,
        cacheWriteTokens: schema.handoffCrossings.cacheWriteTokens,
        cacheReadTokens: schema.handoffCrossings.cacheReadTokens,
        outputTokens: schema.handoffCrossings.outputTokens,
      })
      .from(schema.handoffCrossings)
      .where(
        and(
          eq(schema.handoffCrossings.line, BAND_TRIAL_CROSSING_LINE),
          inArray(schema.handoffCrossings.workstreamId, [...new Set(rows.map((r) => r.id))]),
        ),
      )
      .all()
      .map(({ id, ...rest }) => [id, rest]),
  );
  const none: BandSpend = {
    uncachedInputTokens: 0,
    cacheWriteTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
  };
  return rows.flatMap((r) =>
    isArm(r.arm)
      ? [
          {
            arm: r.arm,
            steps: r.steps,
            spent: spent.get(r.id) ?? none,
            spentAtCrossing: crossed.get(r.id) ?? null,
          },
        ]
      : [],
  );
}
