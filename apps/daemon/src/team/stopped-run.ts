import {
  EvidenceKind,
  RunStopState,
  WorkstreamFailure,
  WorkstreamId,
  WorkstreamState,
  type EvidenceDto,
  type RunStop,
  type WorkstreamDto,
} from '@10db/contracts';
import {
  getAppSetting,
  getWorkstreamRow,
  listAppSettings,
  listEvidence,
  setAppSetting,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';

// A run its review stopped, that built nothing, or that ran out of moves on its checks, its own files or its
// hand-offs, is 10db's to finish: it works out why, tries again at most `MOST_TRIES` times, and then parks it. This is
// the record of that, one per run, so a restart carries on where the last daemon was and never gives a run more tries
// than it has.

/** How many times 10db tries a stopped run again by itself before it parks it. */
export const MOST_TRIES = 2;

export const StopState = {
  /** Stopped, and 10db has not chosen what to do about it yet. */
  Due: 'due',
  /** 10db started it again. */
  Trying: 'trying',
  /** 10db could not finish it. */
  Parked: 'parked',
  /** Someone else took it on, so 10db leaves it alone until it stops again. */
  Theirs: 'theirs',
} as const;
export type StopState = (typeof StopState)[keyof typeof StopState];

export const TryMove = {
  /** The work is mostly there: fix what the review found. */
  Fix: 'fix',
  /** Most of it is missing or wrong: plan it again, then build. */
  Rebuild: 'rebuild',
} as const;
export type TryMove = (typeof TryMove)[keyof typeof TryMove];

const StoppedTry = z.object({
  at: z.iso.datetime(),
  move: z.enum(TryMove),
  why: z.string(),
  /** How many sessions the run had when the try began, so what the try used can be told apart. */
  sessions: z.int().nonnegative(),
});
export type StoppedTry = z.infer<typeof StoppedTry>;

const StoppedRun = z.object({
  state: z.enum(StopState),
  firstStoppedAt: z.iso.datetime(),
  /** When `state` was set. */
  since: z.iso.datetime(),
  tries: z.array(StoppedTry),
  /** Someone other than 10db started it again at some point, so its end is not 10db's doing alone. */
  helped: z.boolean(),
  parkedWhy: z.string().nullable(),
});
export type StoppedRun = z.infer<typeof StoppedRun>;

const PREFIX = 'stopped_run.';
const key = (id: WorkstreamId): string => `${PREFIX}${id}`;

/** What 10db holds on a run it was or is finishing; null for a run that never stopped this way. */
export function readStoppedRun(db: DbReader, id: WorkstreamId): StoppedRun | null {
  // The setting is JSON read back from the database: a boundary, so parse it.
  return StoppedRun.safeParse(getAppSetting(db, key(id))).data ?? null;
}

/** Every run with a record, whatever became of it. */
export function listStoppedRuns(db: DbReader): { id: WorkstreamId; run: StoppedRun }[] {
  return listAppSettings(db, PREFIX).flatMap((setting) => {
    const id = WorkstreamId.safeParse(setting.key.slice(PREFIX.length));
    const run = StoppedRun.safeParse(setting.value);
    return id.success && run.success ? [{ id: id.data, run: run.data }] : [];
  });
}

const FINISHABLE: readonly (string | null)[] = [
  WorkstreamFailure.RejectedAtLimit,
  WorkstreamFailure.NothingBuilt,
  WorkstreamFailure.GateFailed,
  WorkstreamFailure.RetryLimit,
  WorkstreamFailure.HandoffLoop,
];

/** Whether 10db can finish a run that failed this way by itself; `isOursToFinish` says whether it does. */
export function isFinishable(kind: string | null): boolean {
  return FINISHABLE.includes(kind);
}

/** The newest check of the run that failed, with its output; null when none has. */
export function lastFailedGate(db: DbReader, id: WorkstreamId): EvidenceDto | null {
  return (
    listEvidence(db, id).findLast((e) => e.kind === EvidenceKind.Gate && e.exitCode !== 0) ?? null
  );
}

/** What the call that fails a run knows of the stop, beside what the run's row says. */
export interface StopCause {
  readonly kind: WorkstreamFailure;
  /** Another try can't help, or somebody chose the stop: it stays the builder's. */
  readonly notOurs?: true;
}

/**
 * Pure: whether the stop is 10db's to finish. `redo` says an earlier step can do the rejected work again, `builds`
 * that an implement step can fix a failed check.
 */
export function isOursToFinish(
  cause: StopCause,
  at: { readonly redo: boolean; readonly builds: boolean },
): boolean {
  if (cause.notOurs === true || !isFinishable(cause.kind)) return false;
  if (cause.kind === WorkstreamFailure.GateFailed) return at.builds;
  return (
    at.redo ||
    cause.kind === WorkstreamFailure.RetryLimit ||
    cause.kind === WorkstreamFailure.HandoffLoop
  );
}

/** Marks a run 10db is to finish, in the write that fails it. The tries it has had still count. */
export function markStopDue(ctx: WriteContext, id: WorkstreamId): void {
  const kept = readStoppedRun(ctx.tx, id);
  setAppSetting(ctx, key(id), {
    state: StopState.Due,
    firstStoppedAt: kept?.firstStoppedAt ?? ctx.now,
    since: ctx.now,
    tries: kept?.tries ?? [],
    helped: kept?.helped ?? false,
    parkedWhy: null,
  });
}

/** Counts a try, in the write that starts the run again. */
export function recordTry(
  ctx: WriteContext,
  id: WorkstreamId,
  tried: Pick<StoppedTry, 'move' | 'why' | 'sessions'>,
): void {
  const run = readStoppedRun(ctx.tx, id);
  if (run === null) return;
  setAppSetting(ctx, key(id), {
    ...run,
    state: StopState.Trying,
    since: ctx.now,
    tries: [...run.tries, { ...tried, at: ctx.now }],
  });
}

/** Records that 10db stops trying, and why in the builder's words. */
export function recordParked(ctx: WriteContext, id: WorkstreamId, why: string): void {
  const run = readStoppedRun(ctx.tx, id);
  if (run === null) return;
  setAppSetting(ctx, key(id), { ...run, state: StopState.Parked, since: ctx.now, parkedWhy: why });
}

/** Someone other than 10db took the run on: it is theirs, and a later stop of it has every try again. */
export function handOverStoppedRun(ctx: WriteContext, id: WorkstreamId): void {
  const run = readStoppedRun(ctx.tx, id);
  if (run === null) return;
  setAppSetting(ctx, key(id), {
    ...run,
    state: StopState.Theirs,
    since: ctx.now,
    tries: [],
    helped: true,
    parkedWhy: null,
  });
}

/** Whether 10db has yet to decide what to do about the failed run, so nothing asks or tells the builder of it. */
export function isStopDue(db: DbReader, id: WorkstreamId): boolean {
  if (readStoppedRun(db, id)?.state !== StopState.Due) return false;
  const row = getWorkstreamRow(db, id);
  return row.state === WorkstreamState.Failed && isFinishable(row.failureKind);
}

/** What clients are told of a failed run's stop, from its record; null when the run is not 10db's to finish. */
export function stopOf(
  run: Pick<WorkstreamDto, 'state'>,
  record: StoppedRun | null | undefined,
): RunStop | null {
  if (run.state !== WorkstreamState.Failed || record == null) return null;
  const tries = record.tries.length;
  switch (record.state) {
    case StopState.Due:
      return { state: RunStopState.Working, why: null, tries };
    case StopState.Parked:
      return { state: RunStopState.Parked, why: record.parkedWhy, tries };
    case StopState.Trying:
    case StopState.Theirs:
      return null;
  }
}

/** The try the run is in, when 10db started it again; null for a run anyone else started. */
export function tryOf(db: DbReader, id: WorkstreamId): StoppedTry | null {
  const run = readStoppedRun(db, id);
  return run?.state === StopState.Trying ? (run.tries.at(-1) ?? null) : null;
}
