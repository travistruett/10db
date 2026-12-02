import { ClaimKind, EventType, WorkstreamId, WorkstreamState } from '@10db/contracts';
import {
  activeClaims,
  getProject,
  getTaskKeptWork,
  getTaskStartDirt,
  getWorkstreamRow,
  latestWorkstreamOf,
  listWorkstreamRows,
  releaseClaims,
  setTaskKeptWork,
  type DbReader,
  type WorkstreamRow,
  type WriteContext,
} from '@10db/db';
import {
  folderOwners,
  jobKey,
  JobQueue,
  laneBranchOf,
  otherTasksRuns,
  pathsLanesCommitted,
  runCommits,
  type DeliveryContext,
  type KeptWorkGate,
  type LaneBranch,
} from '../delivery';
import type { EventBus } from '../events';
import { SecretHandling } from '../git';
import { owningClaim } from '../guard';
import { addToFailedCard, CardTier, noteOnFailedCard, postNotice } from '../inbox';
import { recordTaken } from '../mcp';
import { withoutStartDirt } from './start-dirt';

export type ParkContext = Pick<DeliveryContext, 'state' | 'folderHold' | 'git' | 'jobs' | 'logger'>;

/** Why a lane run's work has to leave Your folder. */
export const ParkReason = {
  Failed: 'failed',
  Cancelled: 'cancelled',
  Prerequisite: 'prerequisite',
  ClaimWait: 'claim_wait',
  Yield: 'yield',
  Taken: 'taken',
} as const;
export type ParkReason = (typeof ParkReason)[keyof typeof ParkReason];

/** What parking a run's work came to. */
export type ParkOutcome =
  /** The work is on the lane branch and its files are back to the base's version. */
  | {
      readonly kind: 'kept';
      readonly keptSha: string;
      readonly keptBaseSha: string;
      readonly secrets: readonly string[];
    }
  /** The run committed nothing and left nothing in the folder. */
  | { readonly kind: 'nothing' }
  /** The base already holds the run's work: its landing was made before the run stopped. */
  | { readonly kind: 'landed' }
  /** Claims kept: the folder still holds the run's work. */
  | {
      readonly kind: 'held';
      readonly cause: 'off_base' | 'changed' | 'git';
      readonly detail: string;
    }
  /** The run no longer owes a park (started again, finished, taken over): nothing released. */
  | { readonly kind: 'not_owed' };

/** A claim a waiter needs from the holder: what `taken` releases it for and records with `recordTaken`. */
export interface NeededClaim {
  readonly waiter: WorkstreamId;
  readonly kind: ClaimKind;
  readonly name: string;
}

/** What a run owes: why, and for `taken` the waiters' claims. */
export interface OwedPark {
  readonly reason: ParkReason;
  readonly takenBy: readonly NeededClaim[];
}

/** The task notice a park leaves when no failed card speaks for the run. */
const parkKey = (row: WorkstreamRow): string => `lane-take-out:${row.taskId}`;

/**
 * When a Your-folder run of a Commit Directly project fails, its work comes out of the folder, so a
 * later lane's gate never meets it: what it left uncommitted is committed on its lane branch, each
 * of its files goes back to the base's version, and the lane's tip becomes the task's kept work,
 * which a Retry or a new start puts back before its lane launches. The base never had any of it.
 *
 * The failed run keeps its claims until its park has its work out, so no lane starts on its
 * files meanwhile; a park that could not move them keeps the claims until the run is retried
 * or cancelled. A failed run still holding claims when this starts listening has a park to
 * finish (a restart cut it short, or recovery failed the run before this listened), and gets one.
 */
export function subscribeLaneTakeOut(
  bus: EventBus,
  ctx: ParkContext,
  gate: Pick<KeptWorkGate, 'takingOut'>,
): () => void {
  const db = ctx.state.db;
  const owed = (row: WorkstreamRow): OwedPark | null =>
    row.state === WorkstreamState.Failed && isLatest(db, row) && activeClaims(db, row.id).length > 0
      ? { reason: ParkReason.Failed, takenBy: [] }
      : null;
  const queue = (failed: WorkstreamRow): void => {
    // From the failure until the work is out, a Retry of the run waits: it never launches on files
    // this job is still moving, and its start then puts the work back.
    const done = gate.takingOut(failed.id);
    void parkLane(ctx, failed.id, owed, new AbortController().signal).finally(done);
  };
  for (const row of listWorkstreamRows(db, { states: [WorkstreamState.Failed] })) {
    if (laneBranchOf(row) !== null && owed(row) !== null) queue(row);
  }
  return bus.subscribe((event) => {
    if (event.type !== EventType.WorkstreamChanged) return;
    if (event.data['to'] !== WorkstreamState.Failed) return;
    const id = WorkstreamId.safeParse(event.entityId);
    if (!id.success) return;
    const failed = getWorkstreamRow(db, id.data);
    if (laneBranchOf(failed) !== null) queue(failed);
  });
}

/** Whether `row` is its task's newest run, the one a park or a Retry acts on. */
const isLatest = (db: DbReader, row: WorkstreamRow): boolean =>
  latestWorkstreamOf(db, row.taskId)?.id === row.id;

/**
 * Parks `id` on the project's Cut queue; resolves once claims are released or kept. `owed` is asked at the job's
 * start and again inside the release write; the caller closes it over what it knows (running runs, waiters' needs).
 * Steps, each safe to rerun: commit the run's files on its lane branch, record them as the task's kept
 * work with the claims that own them, put the folder's files back to the base's version, release.
 */
export function parkLane(
  ctx: ParkContext,
  id: WorkstreamId,
  owed: (row: WorkstreamRow) => OwedPark | null,
  signal: AbortSignal,
): Promise<ParkOutcome> {
  const db = ctx.state.db;
  const project = getWorkstreamRow(db, id).projectId;
  return new Promise<ParkOutcome>((resolve, reject) => {
    ctx.jobs.run(jobKey({ projectId: project, worktreePath: null }, JobQueue.Cut), async (cut) => {
      try {
        resolve(await parkWhenFree(ctx, id, owed, AbortSignal.any([signal, cut])));
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  });
}

async function parkWhenFree(
  ctx: ParkContext,
  id: WorkstreamId,
  owed: (row: WorkstreamRow) => OwedPark | null,
  signal: AbortSignal,
): Promise<ParkOutcome> {
  const db = ctx.state.db;
  const started = Date.now();
  const first = getWorkstreamRow(db, id);
  let token: symbol;
  try {
    token = await ctx.folderHold.reserveGitWhenFree(
      first.projectId,
      'taking a run’s work out of Your folder',
      { signal },
    );
  } catch {
    // Cancelled by a shutdown: the run keeps its claims, and the next start finishes this.
    return { kind: 'not_owed' };
  }
  let reason: ParkReason | null = null;
  let paths = 0;
  let outcome: ParkOutcome = { kind: 'not_owed' };
  try {
    // The job waited its turn. A run started again meanwhile keeps its files: they are still in the
    // folder for its session, and its start puts back whatever was recorded.
    const row = getWorkstreamRow(db, id);
    const lane = laneBranchOf(row);
    const owes = owed(row);
    if (lane === null || owes === null || row.currentSessionId !== null || row.leaseOwner !== null)
      return outcome;
    reason = owes.reason;
    const done = await park(ctx, row, lane).catch((error: unknown) => {
      const detail = error instanceof Error ? error.message : String(error);
      ctx.logger.warn({ workstreamId: row.id, err: detail }, 'a run’s work was not parked');
      return {
        outcome: { kind: 'held', cause: 'git', detail } satisfies ParkOutcome,
        paths: 0,
        extra: [],
      };
    });
    outcome = done.outcome;
    paths = done.paths;
    outcome = settle(ctx, row, lane, owed, outcome, done.extra);
    return outcome;
  } finally {
    ctx.folderHold.releaseGit(token);
    ctx.logger.info(
      { workstreamId: id, reason, outcome: outcome.kind, paths, durationMs: Date.now() - started },
      'lane park finished',
    );
  }
}

/**
 * A new start of the task replaces its failed lane run, which a Retry would have continued: the
 * failed run lets go of the claims it kept because its work could not be taken out of Your folder
 * (or before its take-out's turn), so the new run and the tasks sharing its areas can start. A task
 * notice says where the replaced run's work may still be.
 */
export function releaseReplacedLaneRun(w: WriteContext, id: WorkstreamId): void {
  const row = getWorkstreamRow(w.tx, id);
  const lane = laneBranchOf(row);
  if (row.state !== WorkstreamState.Failed || lane === null) return;
  if (releaseClaims(w, id) === 0) return;
  postNotice(w, {
    projectId: row.projectId,
    tier: CardTier.Notice,
    taskId: row.taskId,
    key: parkKey(row),
    tone: 'warning',
    line: 'The replaced run’s files may still be in Your folder',
    body: `A new run of this task starts in place of a failed one whose work was not taken out of Your folder. What the failed run committed is on branch ${lane.lane}; any of its files still in Your folder stay there, and the new run starts with them.`,
  });
}

/**
 * A failed lane run whose take-out could not move its files, or has not run, keeps its claims; a
 * queued task that needs one of them gives them up here rather than wait for the builder to answer
 * the run's card. The card says so, with where the work is and that Retry takes the areas again.
 * Answers whether it released anything: it does nothing unless the run is still failed, is its
 * task's newest run and holds claims, so a Retry or a new start since the caller read it wins.
 */
export function releaseFailedLaneClaims(
  w: WriteContext,
  id: WorkstreamId,
  waiter: string,
): boolean {
  const row = getWorkstreamRow(w.tx, id);
  const lane = laneBranchOf(row);
  if (row.state !== WorkstreamState.Failed || lane === null || !isLatest(w.tx, row)) return false;
  if (releaseClaims(w, id) === 0) return false;
  const note = `10db gave up this run’s areas because “${waiter}” waits for them. Its files may still be in Your folder; what it committed is on branch ${lane.lane}. Retry takes the areas again and puts the work back.`;
  if (!addToFailedCard(w, row, note))
    postNotice(w, {
      projectId: row.projectId,
      tier: CardTier.Notice,
      taskId: row.taskId,
      key: `lane-claims-released:${row.taskId}`,
      tone: 'warning',
      line: 'The failed run gave up its areas to a waiting task',
      body: note,
    });
  return true;
}

/** What one park did, and what its notice adds. */
interface Parked {
  readonly outcome: ParkOutcome;
  readonly paths: number;
  /** Sentences for the notice: paths left for another lane, kept work set aside. */
  readonly extra: readonly string[];
}

type OwningClaims = readonly { readonly kind: ClaimKind; readonly name: string }[];

/** The claims that own `paths`, by the partition the guard enforces. */
function owningClaimsOf(db: DbReader, row: WorkstreamRow, paths: readonly string[]): OwningClaims {
  const project = getProject(db, row.projectId);
  const found = new Map<string, { kind: ClaimKind; name: string }>();
  for (const path of paths) {
    const owner = owningClaim(path, project);
    if (owner.kind === 'area')
      found.set(`area:${owner.name}`, { kind: ClaimKind.Area, name: owner.name });
    if (owner.kind === 'hazards')
      for (const name of owner.names) found.set(`hazard:${name}`, { kind: ClaimKind.Hazard, name });
  }
  return [...found.values()];
}

/** What the run holds in Your folder that its park moves: its files, less secrets and other lanes'. */
async function parkSet(
  ctx: ParkContext,
  row: WorkstreamRow,
  lane: LaneBranch,
  checkout: string,
  changed: readonly string[],
  committed: ReadonlySet<string>,
): Promise<{ paths: string[]; secrets: string[]; left: string[] }> {
  const db = ctx.state.db;
  const { git } = ctx;
  const owners = folderOwners(db, row.projectId, changed);
  // A secret file is never hashed (hashing writes its bytes to the object store), committed or put
  // back to the base's version: it stays in Your folder as it is, and the notice names it.
  const secret = new Set(await git.secretPaths(checkout, changed));
  const mine = withoutStartDirt(
    changed.filter((p) => owners.get(p) === row.id),
    checkout,
    getTaskStartDirt(db, row.taskId),
  );
  const chosen = new Set([
    ...mine,
    ...changed.filter((p) => committed.has(p) && owners.get(p) === null),
  ]);
  // Work the folder holds as the lane's tip has it is the run's whoever owns the claim now: it was
  // committed through the commit tool's claim check.
  const tip = await git.branchTip(checkout, lane.lane);
  const rest = changed.filter((p) => !chosen.has(p) && !secret.has(p) && owners.get(p) === null);
  if (tip !== null && rest.length > 0) {
    const onDisk = await git.hashOnDisk(checkout, rest);
    const atTip = new Map((await git.blobsAt(checkout, tip, rest)).map((e) => [e.path, e.blob]));
    for (const entry of onDisk)
      if (entry.blob !== null && entry.blob === atTip.get(entry.path)) chosen.add(entry.path);
  }
  const taken = [...chosen].sort();
  const plain = taken.filter((p) => !secret.has(p));
  // A file whose bytes are what another task's unfinished lane committed is that lane's work, whether
  // or not a claim of that lane covers it now: it stays in Your folder, never kept or put back here.
  const others = await pathsLanesCommitted(git, db, checkout, otherTasksRuns(db, row), plain);
  const left = plain.filter((p) => others.has(p) && owners.get(p) === row.id);
  if (left.length > 0)
    ctx.logger.warn(
      { workstreamId: row.id, paths: left },
      'a path the partition gives to a run was left in Your folder as another lane’s work',
    );
  return {
    paths: plain.filter((p) => !others.has(p)),
    secrets: taken.filter((p) => secret.has(p)),
    left,
  };
}

async function park(ctx: ParkContext, row: WorkstreamRow, lane: LaneBranch): Promise<Parked> {
  const db = ctx.state.db;
  const { git } = ctx;
  const checkout = getProject(db, row.projectId).repoPath;
  const held = (cause: 'off_base' | 'changed' | 'git', detail: string): Parked => ({
    outcome: { kind: 'held', cause, detail },
    paths: 0,
    extra: [],
  });
  // Files go back to the base's version only while the folder is on the base.
  const head = await git.currentBranch(checkout);
  if (head !== lane.base) return held('off_base', head ?? 'no branch');
  const baseTip = await git.branchTip(checkout, lane.base);
  if (baseTip === null) return held('git', `branch ${lane.base} is gone`);
  const changed = await git.changedPaths(checkout);
  const before = await runCommits({ db, git }, row, checkout, lane.base, lane.base);
  const committed = new Set(
    (
      await Promise.all(before.ranges.map((r) => git.filesChangedBetween(checkout, r.base, r.head)))
    ).flat(),
  );
  const set = await parkSet(ctx, row, lane, checkout, changed, committed);
  const extra: string[] = [];
  if (set.left.length > 0)
    extra.push(
      `These look like another lane’s work and were left in Your folder: ${set.left.join(', ')}.`,
    );
  if (set.paths.length === 0 && before.ranges.length === 0)
    return { outcome: { kind: 'nothing' }, paths: 0, extra };

  // Files that changed under the restore are committed and put back once more; still changed, the park holds.
  let pending = set.paths;
  let saved = { keptSha: '', keptBaseSha: '' };
  for (const landed of [committed, new Set<string>()]) {
    const step = await saveAndRestore(ctx, row, lane, {
      checkout,
      baseTip,
      paths: pending,
      landed,
    });
    extra.push(...step.extra);
    if (step.kind !== 'restored')
      return { outcome: { kind: step.kind }, paths: set.paths.length, extra };
    saved = step;
    pending = step.left;
    if (pending.length === 0) break;
  }
  const outcome: ParkOutcome =
    pending.length > 0
      ? { kind: 'held', cause: 'changed', detail: pending.join(', ') }
      : {
          kind: 'kept',
          keptSha: saved.keptSha,
          keptBaseSha: saved.keptBaseSha,
          secrets: set.secrets,
        };
  return { outcome, paths: set.paths.length, extra };
}

type Step =
  | { readonly kind: 'nothing' | 'landed'; readonly extra: readonly string[] }
  | {
      readonly kind: 'restored';
      readonly keptSha: string;
      readonly keptBaseSha: string;
      readonly left: string[];
      readonly extra: readonly string[];
    };

/** Steps S2 to S4: commit `paths` on the lane, record the kept work and its claims, put the files back. */
async function saveAndRestore(
  ctx: ParkContext,
  row: WorkstreamRow,
  lane: LaneBranch,
  input: {
    readonly checkout: string;
    readonly baseTip: string;
    readonly paths: readonly string[];
    readonly landed: ReadonlySet<string>;
  },
): Promise<Step> {
  const db = ctx.state.db;
  const { git } = ctx;
  const { checkout, baseTip, paths } = input;
  // Everything the folder holds of the run goes on the lane branch first, so nothing is lost below.
  const laneTip = await git.branchTip(checkout, lane.lane);
  const onDisk = await git.hashOnDisk(checkout, paths);
  const atTip = new Map(
    laneTip === null || paths.length === 0
      ? []
      : (await git.blobsAt(checkout, laneTip, paths)).map((e) => [e.path, e.blob]),
  );
  const unsaved = onDisk.filter((e) => laneTip === null || e.blob !== atTip.get(e.path));
  if (unsaved.length > 0)
    await git.commitOnBranch({
      repo: checkout,
      branch: lane.lane,
      checkedOut: lane.base,
      startAt: baseTip,
      paths: unsaved.map((e) => e.path),
      message: '10db: unfinished work kept',
      opId: `kept-${row.id}-${row.updatedAt}`,
      secrets: SecretHandling.LeaveOut,
    });
  const keptSha = await git.branchTip(checkout, lane.lane);
  if (keptSha === null) return { kind: 'nothing', extra: [] };
  // A landing made before the run stopped (a restart between it and the run's last write, then a
  // gate that failed on the run again) left the base holding the run's work: nothing comes out.
  if (unsaved.length === 0 && input.landed.size > 0) {
    const names = [...input.landed];
    const onBase = new Map(
      (await git.blobsAt(checkout, baseTip, names)).map((e) => [e.path, e.blob]),
    );
    const kept = await git.blobsAt(checkout, keptSha, names);
    if (kept.every((e) => onBase.get(e.path) === e.blob)) return { kind: 'landed', extra: [] };
  }
  // The base commit the lane started on: a put-back then merges only the run's own changes into a
  // base other runs moved since.
  const keptBaseSha = (await git.mergeBase(checkout, keptSha, baseTip)) ?? baseTip;
  const extra: string[] = [];
  const existing = getTaskKeptWork(db, row.taskId);
  // Kept work a put-back left unmerged is not in the new tip: it keeps a ref of its own, so no work is dropped.
  if (
    existing !== null &&
    existing.keptSha !== keptSha &&
    (await git.hasCommit(checkout, existing.keptSha)) &&
    !(await git.isAncestor(checkout, existing.keptSha, keptSha))
  ) {
    const ref = `refs/10db/kept/${row.taskId}-${existing.keptSha.slice(0, 8)}`;
    await git.keepRef(checkout, ref, existing.keptSha);
    extra.push(`Earlier kept work that the new work does not contain is at ${ref}.`);
  }
  const claims = new Map<string, { kind: ClaimKind; name: string }>();
  for (const c of [...(existing?.claims ?? []), ...owningClaimsOf(db, row, paths)])
    claims.set(`${c.kind}:${c.name}`, { kind: c.kind, name: c.name });
  ctx.state.write((w) => {
    setTaskKeptWork(w, row.taskId, { keptSha, keptBaseSha, claims: [...claims.values()] });
  });
  const restored = await git.restoreFiles(
    checkout,
    paths.map((path) => ({ path, from: baseTip })),
    onDisk.map((entry) => ({ path: entry.path, blob: entry.blob })),
  );
  return { kind: 'restored', keptSha, keptBaseSha, left: restored.left, extra };
}

/** What the failed card or the task notice says of the run's work once its park ended. */
function noteFor(
  reason: ParkReason,
  lane: LaneBranch,
  outcome: ParkOutcome,
  extra: readonly string[],
): string {
  const waits =
    'Tasks that share its areas wait until the run is started again or its task is cancelled.';
  const more = extra.length === 0 ? '' : ` ${extra.join(' ')}`;
  switch (outcome.kind) {
    case 'kept': {
      const secrets =
        outcome.secrets.length === 0
          ? ''
          : ` These are secret files 10db never commits, and were left in Your folder: ${outcome.secrets.join(', ')}.`;
      return `Nothing of this run reached ${lane.base}. Its work is on branch ${lane.lane}, and its files in Your folder are back to ${lane.base}; its next start puts the work back.${secrets}${more}`;
    }
    case 'nothing':
      return `Nothing of this run reached ${lane.base}, and it left no work to keep.${more}`;
    case 'landed':
      return `This run’s work had already landed on ${lane.base} before it stopped: ${lane.base} holds what branch ${lane.lane} does, so nothing was taken out of Your folder.`;
    case 'held':
      return outcome.cause === 'off_base'
        ? `Your folder is on ${outcome.detail}, not ${lane.base}, so the run’s files were left where they are; what it committed is on branch ${lane.lane}. ${waits}`
        : outcome.cause === 'changed'
          ? `These files changed while 10db moved them, so they are still in Your folder: ${outcome.detail}. The rest of the run’s work is on branch ${lane.lane}. ${waits}`
          : `The run’s work could not be taken out of Your folder (${outcome.detail}), so its files are still there; what it committed is on branch ${lane.lane}. ${waits}`;
    case 'not_owed':
      return `The run’s ${reason} park was not needed.`;
  }
}

const RUN_WORDS: Record<ParkReason, string> = {
  [ParkReason.Failed]: 'failed run',
  [ParkReason.Cancelled]: 'cancelled run',
  [ParkReason.Prerequisite]: 'run waiting on a prerequisite',
  [ParkReason.ClaimWait]: 'run waiting on a claim',
  [ParkReason.Yield]: 'run waiting its turn',
  [ParkReason.Taken]: 'run whose areas another task needs',
};

/** The one line of the notice a park leaves when no failed card speaks for the run. */
function lineFor(reason: ParkReason, lane: LaneBranch, outcome: ParkOutcome): string {
  const run = RUN_WORDS[reason];
  switch (outcome.kind) {
    case 'kept':
      return `The ${run}’s work is kept on branch ${lane.lane}`;
    case 'nothing':
      return `The ${run} left no work to keep`;
    case 'landed':
      return `The ${run}’s work is already on ${lane.base}`;
    case 'held':
      return `The ${run}’s files are still in Your folder`;
    case 'not_owed':
      return `The ${run} needed no park`;
  }
}

/**
 * Step S5, in one write: re-checks that the run still owes the park and has no session or lease, then
 * lets go of its claims (recording each waiter's take) and leaves the account of the run's work. A held
 * park keeps its claims. Answers the outcome, `not_owed` when the run no longer owes the park.
 */
function settle(
  ctx: ParkContext,
  parked: WorkstreamRow,
  lane: LaneBranch,
  owed: (row: WorkstreamRow) => OwedPark | null,
  outcome: ParkOutcome,
  extra: readonly string[],
): ParkOutcome {
  let result = outcome;
  ctx.state.write((w) => {
    const row = getWorkstreamRow(w.tx, parked.id);
    const owes = owed(row);
    if (owes === null || row.currentSessionId !== null || row.leaseOwner !== null) {
      result = { kind: 'not_owed' };
      return;
    }
    const out = outcome.kind !== 'held';
    if (out) {
      releaseClaims(w, row.id);
      for (const need of owes.takenBy)
        recordTaken(w, {
          from: row.id,
          to: need.waiter,
          claim: { kind: need.kind, name: need.name },
        });
    }
    const note = noteFor(owes.reason, lane, outcome, extra);
    if (row.state === WorkstreamState.Failed && noteOnFailedCard(w, row, note)) return;
    postNotice(w, {
      projectId: row.projectId,
      tier: CardTier.Notice,
      taskId: row.taskId,
      key: parkKey(row),
      tone: out ? 'info' : 'warning',
      line: lineFor(owes.reason, lane, outcome),
      body: note,
    });
  });
  return result;
}
