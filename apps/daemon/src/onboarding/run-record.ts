import {
  AppPreviewHealthState,
  EventType,
  OnboardingCommit,
  OnboardingRow,
  OnboardingRowState,
  OnboardingRunDto,
  OnboardingState,
  OnboardingStep,
  OnboardingWhy,
  ProjectFileActions,
  TaskId,
  type ProjectId,
} from '@10db/contracts';
import {
  deleteAppSetting,
  getAppSetting,
  setAppSetting,
  type DbReader,
  type Json,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';

// The run's stored form: an app-setting per project, `onboarding:<projectId>`. It is the DTO without what a
// reader works out (a row's last log line and elapsed time), plus what Notice found and the next steps read.

// A row keeps its last line as the run left it: the sentence a finished step ends with.
const RecordRow = OnboardingRow.omit({ elapsedMs: true }).extend({
  lastLine: z.string().default(''),
});
export type RecordRow = z.infer<typeof RecordRow>;

export const OnboardingRecord = OnboardingRunDto.omit({ rows: true }).extend({
  rows: z.array(RecordRow),
  /** Paths whose change on base re-proves a committed setup. */
  reads: z.array(z.string()).default([]),
  /** The compose `name:` a copy would take over; null when the start gives the copy its own. */
  fixedComposeName: z.string().nullable().default(null),
  /** Why the copy's teardown may delete data of the builder's own stack; null when it can't. */
  teardownRisk: z.string().nullable().default(null),
  /** Nothing in the repository serves pages. */
  noApp: z.boolean().default(false),
  /** The draft's commit on the base, once made; the ref `refs/10db/onboarding/<id>` keeps it. */
  tip: z.string().nullable().default(null),
  /** The last commit whose start took over a stack that stood before its copy: no repair proves it again unchanged. */
  tookOverAt: z.string().nullable().default(null),
  /** The last proof of the base found that a copy would touch the builder's own stack or data, or left something behind. */
  unsafe: z.boolean().default(false),
  /** Accepted from a stored record that has it, which a strict object would otherwise refuse whole; nothing reads it. */
  tookOver: z.boolean().optional(),
  /** The Board task Open as a Task made of this run; one a run. */
  openedTask: TaskId.nullable().default(null),
  /** The builder closed the proof's Inbox item without committing; the start page still offers Review. */
  notNow: z.boolean().default(false),
  /** A commit the builder asked for and that has not finished: what a restart looks for. */
  pending: z
    .strictObject({
      sha: z.string(),
      branch: z.string().nullable(),
      /** What the branch held on origin when the push began; the lease the push is made against. */
      expect: z.string().nullable(),
    })
    .nullable()
    .default(null),
  /** The tip the proposal's branch held when its pull request was closed unmerged; the next push leases it. */
  closedSha: z.string().nullable().default(null),
  /** The app was set up when this run began. Absent from a record stored without it. */
  setUpBefore: z.boolean().optional(),
  /**
   * A commit of the file alone, landed in the folder and not pushed, while it is proved again: the run's own
   * `commit` and `draft` start empty. `sha` is the base it was proved on.
   */
  landed: z
    .strictObject({ commit: OnboardingCommit, actions: ProjectFileActions, sha: z.string() })
    .nullable()
    .default(null),
});
export type OnboardingRecord = z.infer<typeof OnboardingRecord>;

/** The daemon's own re-proofs, which it starts for an app that is set up. */
const REPROOFS: ReadonlySet<OnboardingWhy> = new Set([
  OnboardingWhy.FileChanged,
  OnboardingWhy.BaseMoved,
]);

/**
 * Whether the project's app has been set up at least once: its run proved or was committed, or an earlier one
 * did. A project that works with no run counts. A record that does not say is read from why it ran.
 */
export function wasSetUp(record: OnboardingRecord | null, health: AppPreviewHealthState): boolean {
  if (record === null) return health === AppPreviewHealthState.Working;
  if (record.state === OnboardingState.Proved || record.state === OnboardingState.Committed)
    return true;
  return record.setUpBefore ?? REPROOFS.has(record.why);
}

const ROW_LABELS: Readonly<Record<OnboardingStep, string>> = {
  [OnboardingStep.Read]: 'Read the repository',
  [OnboardingStep.Copy]: 'Make a copy',
  [OnboardingStep.Setup]: 'Set it up',
  [OnboardingStep.Start]: 'Start the app',
  [OnboardingStep.SignIn]: 'Sign in for pictures',
  [OnboardingStep.Page]: 'Load the first page signed in and take its picture',
  [OnboardingStep.CleanUp]: 'Tear the copy down and check nothing is left',
};

const STEPS: readonly OnboardingStep[] = Object.values(OnboardingStep);

/** The rows of a run that has only begun: the first running, the rest waiting. */
export function initialRows(startedAt: string): RecordRow[] {
  return STEPS.map((step) => ({
    step,
    state: step === OnboardingStep.Read ? OnboardingRowState.Running : OnboardingRowState.Waiting,
    label: ROW_LABELS[step],
    startedAt: step === OnboardingStep.Read ? startedAt : null,
    lastLine: '',
    repairSteps: [],
  }));
}

/** `rows` with one step's row changed. */
export function withRow(
  rows: readonly RecordRow[],
  step: OnboardingStep,
  change: Partial<Pick<RecordRow, 'state' | 'label' | 'startedAt' | 'lastLine'>>,
): RecordRow[] {
  return rows.map((row) => (row.step === step ? { ...row, ...change } : row));
}

export function recordKey(projectId: ProjectId): string {
  return `onboarding:${projectId}`;
}

/** The project's run; null when there is none or what is stored is not a run. */
export function readRecord(db: DbReader, projectId: ProjectId): OnboardingRecord | null {
  const stored = getAppSetting(db, recordKey(projectId));
  if (stored === undefined) return null;
  const parsed = OnboardingRecord.safeParse(stored);
  return parsed.success ? parsed.data : null;
}

/** Stores the run and says it changed. */
export function writeRecord(ctx: WriteContext, record: OnboardingRecord): void {
  // The record is zod output, so it is JSON; the round trip drops its optional keys' `undefined`.
  setAppSetting(ctx, recordKey(record.projectId), JSON.parse(JSON.stringify(record)) as Json);
  ctx.emit({
    type: EventType.OnboardingChanged,
    entityType: 'onboarding',
    entityId: record.projectId,
  });
}

/** Removes the run, and says it changed. */
export function deleteRecord(ctx: WriteContext, projectId: ProjectId): void {
  deleteAppSetting(ctx, recordKey(projectId));
  ctx.emit({ type: EventType.OnboardingChanged, entityType: 'onboarding', entityId: projectId });
}

/** Whether a row's step is being worked on now, by the proof or by a repair. */
export const isWorking = (state: OnboardingRowState): boolean =>
  state === OnboardingRowState.Running || state === OnboardingRowState.Fixing;

/**
 * A run that ended works on nothing, whatever its record says: a row left working is the one that failed, one the
 * run got past, or one it never finished. Without this the window counts its time for ever.
 */
function endedRows(record: OnboardingRecord): readonly RecordRow[] {
  if (record.endedAt === null) return record.rows;
  const failed = record.failure === null ? -1 : STEPS.indexOf(record.failure.step);
  return record.rows.map((row) => {
    if (!isWorking(row.state)) return row;
    const at = STEPS.indexOf(row.step);
    const state =
      at === failed
        ? OnboardingRowState.Failed
        : at < failed
          ? OnboardingRowState.Passed
          : OnboardingRowState.Skipped;
    return { ...row, state };
  });
}

/**
 * The run as the window reads it. A row's time runs to the next row's start, else to the run's end, else to
 * `now`; its last line is the log's, which only Prove has.
 */
export function runDto(record: OnboardingRecord, now: Date): OnboardingRunDto {
  const {
    reads: _reads,
    fixedComposeName: _fixed,
    teardownRisk: _teardownRisk,
    noApp: _noApp,
    tip: _tip,
    tookOverAt: _tookOverAt,
    tookOver: _tookOver,
    unsafe: _unsafe,
    notNow: _notNow,
    openedTask: _openedTask,
    pending: _pending,
    closedSha: _closedSha,
    setUpBefore: _setUpBefore,
    landed: _landed,
    ...run
  } = record;
  const rows = endedRows(record).map((row, at) => {
    const next = record.rows.slice(at + 1).find((r) => r.startedAt !== null)?.startedAt;
    const end =
      row.state === OnboardingRowState.Running ? now.toISOString() : (next ?? record.endedAt);
    const elapsed =
      row.startedAt === null || end === null
        ? null
        : Math.max(0, Date.parse(end) - Date.parse(row.startedAt));
    return { ...row, elapsedMs: elapsed };
  });
  return { ...run, rows };
}
