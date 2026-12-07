import type { WorkstreamId } from '@10db/contracts';
import { ClaimKind, WorkstreamState } from '@10db/contracts';
import {
  getProject,
  getTaskKeptWork,
  getTaskStartDirt,
  getWorkstreamRow,
  latestProjectNoticeBody,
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
  type LaneBranch,
} from '../delivery';
import { SecretHandling } from '../git';
import { owningClaim } from '../guard';
import {
  CardTier,
  holdOffBaseCard,
  noteOnFailedCard,
  postNotice,
  settleOffBaseCard,
} from '../inbox';
import { recordTaken } from '../mcp';
import { pinKeptRef } from '../pass';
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
  Held: 'held',
} as const;
export type ParkReason = (typeof ParkReason)[keyof typeof ParkReason];

/** What parking a run's work came to. */
export type ParkOutcome =
  /** The work is on the lane branch and its files are back to the base's version. */
  | { readonly kind: 'kept'; readonly keptSha: string; readonly keptBaseSha: string }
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
const parkKey = (row: WorkstreamRow): string => `lane-park:${row.taskId}`;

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
    const done: Parked = await park(ctx, row, lane).catch((error: unknown): Parked => {
      const detail = error instanceof Error ? error.message : String(error);
      ctx.logger.warn({ workstreamId: row.id, err: detail }, 'a run’s work was not parked');
      return {
        outcome: { kind: 'held', cause: 'git', detail } satisfies ParkOutcome,
        paths: 0,
        extra: [],
      };
    });
    paths = done.paths;
    // A run can stop having committed nothing, so a held park names the lane branch only if it is there.
    const checkout = getProject(db, row.projectId).repoPath;
    const onLane =
      done.outcome.kind === 'held' &&
      (await ctx.git.branchTip(checkout, lane.lane).catch(() => null)) !== null;
    outcome = settle(ctx, row, lane, owed, done, onLane);
    return outcome;
  } finally {
    ctx.folderHold.releaseGit(token);
    ctx.logger.info(
      { workstreamId: id, reason, outcome: outcome.kind, paths, durationMs: Date.now() - started },
      'lane park finished',
    );
  }
}

/** What one park did, and what its notice adds. */
interface Parked {
  readonly outcome: ParkOutcome;
  readonly paths: number;
  /** Sentences for the notice: paths left for another lane, kept work set aside. */
  readonly extra: readonly string[];
  /** Changed files in Your folder that no task holds a claim for; nothing is done to them. */
  readonly unowned?: readonly string[];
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
): Promise<{ paths: string[]; secrets: string[]; left: string[]; unowned: string[] }> {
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
  const unowned = withoutStartDirt(
    changed.filter(
      (p) => owners.get(p) === null && !chosen.has(p) && !secret.has(p) && !others.has(p),
    ),
    checkout,
    getTaskStartDirt(db, row.taskId),
  );
  return {
    paths: plain.filter((p) => !others.has(p)),
    secrets: taken.filter((p) => secret.has(p)),
    left,
    unowned,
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
  if (set.secrets.length > 0)
    extra.push(
      `These are secret files 10db never commits, and were left in Your folder: ${set.secrets.join(', ')}.`,
    );
  if (set.paths.length === 0 && before.ranges.length === 0)
    return { outcome: { kind: 'nothing' }, paths: 0, extra, unowned: set.unowned };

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
      return { outcome: { kind: step.kind }, paths: set.paths.length, extra, unowned: set.unowned };
    saved = step;
    pending = step.left;
    if (pending.length === 0) break;
  }
  const outcome: ParkOutcome =
    pending.length > 0
      ? { kind: 'held', cause: 'changed', detail: pending.join(', ') }
      : { kind: 'kept', keptSha: saved.keptSha, keptBaseSha: saved.keptBaseSha };
  return { outcome, paths: set.paths.length, extra, unowned: set.unowned };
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
      // Named by the lane's tip, so a save after the tip moved is its own commit and a repeat of one is not.
      opId: `kept-${row.id}-${laneTip ?? 'none'}`,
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
  const recorded = await recordKeptWork(ctx, row, { checkout, keptSha, baseTip, paths });
  if (recorded === null) return { kind: 'nothing', extra: [] };
  const restored = await git.restoreFiles(
    checkout,
    paths.map((path) => ({ path, from: baseTip })),
    onDisk.map((entry) => ({ path: entry.path, blob: entry.blob })),
  );
  return { kind: 'restored', keptSha, ...recorded, left: restored.left };
}

/**
 * Records `keptSha` as the task's kept work, with the claims that own `paths` added to those already
 * recorded; kept work the new commit does not contain keeps a ref of its own. With `allowed`, the
 * record is written only while it holds for the run's row as the write reads it; null when it does not.
 */
export async function recordKeptWork(
  ctx: ParkContext,
  row: WorkstreamRow,
  input: {
    readonly checkout: string;
    readonly keptSha: string;
    readonly baseTip: string;
    readonly paths: readonly string[];
    readonly allowed?: (row: WorkstreamRow) => boolean;
  },
): Promise<{ readonly keptBaseSha: string; readonly extra: readonly string[] } | null> {
  const db = ctx.state.db;
  const { git } = ctx;
  const { checkout, keptSha, baseTip, paths } = input;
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
  const written = ctx.state.write((w) => {
    if (input.allowed !== undefined && !input.allowed(getWorkstreamRow(w.tx, row.id))) return false;
    setTaskKeptWork(w, row.taskId, { keptSha, keptBaseSha, claims: [...claims.values()] });
    return true;
  });
  if (!written) return null;
  // The record's commit is at the task's saved-work ref, as a take-out's is: a put-back narrows it there
  // and a later take-out makes its commit on it.
  await pinKeptRef(git, checkout, row.taskId, keptSha);
  return { keptBaseSha, extra };
}

/**
 * What the failed card or the task notice says of the run's work once its park ended. `onLane` is
 * whether a held run's lane branch exists.
 */
function noteFor(
  reason: ParkReason,
  lane: LaneBranch,
  outcome: ParkOutcome,
  extra: readonly string[],
  onLane: boolean,
): string {
  const waits =
    'Tasks that share its areas wait until the run is started again or its task is cancelled.';
  const more = extra.length === 0 ? '' : ` ${extra.join(' ')}`;
  const committed = onLane ? `; what it committed is on branch ${lane.lane}` : '';
  switch (outcome.kind) {
    case 'kept':
      return `Nothing of this run reached ${lane.base}. Its work is on branch ${lane.lane}, and its files in Your folder are back to ${lane.base}; its next start puts the work back.${more}`;
    case 'nothing':
      return `Nothing of this run reached ${lane.base}, and it left no work to keep.${more}`;
    case 'landed':
      return `This run’s work had already landed on ${lane.base} before it stopped: ${lane.base} holds what branch ${lane.lane} does, so nothing was taken out of Your folder.`;
    case 'held':
      return outcome.cause === 'off_base'
        ? `Your folder is on ${outcome.detail}, not ${lane.base}, so the run’s files were left where they are${committed}. ${waits}`
        : outcome.cause === 'changed'
          ? `These files changed while 10db moved them, so they are still in Your folder: ${outcome.detail}.${onLane ? ` The rest of the run’s work is on branch ${lane.lane}.` : ''} ${waits}${more}`
          : `The run’s work could not be taken out of Your folder (${outcome.detail}), so its files are still there${committed}. ${waits}`;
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
  [ParkReason.Held]: 'held run',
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

const UNOWNED_LISTED = 20;

/** Tells the builder which changed files in Your folder no task holds; 10db leaves them as they are. */
function postUnownedNotice(w: WriteContext, row: WorkstreamRow, unowned: readonly string[]): void {
  const key = `lane-park-unowned:${row.projectId}`;
  const shown = unowned.slice(0, UNOWNED_LISTED).join(', ');
  const more =
    unowned.length > UNOWNED_LISTED ? ` and ${String(unowned.length - UNOWNED_LISTED)} more` : '';
  const body = `These changed files in Your folder belong to no running task, so 10db left them as they are: ${shown}${more}.`;
  // The same files, told again by the next park, are not news.
  if (latestProjectNoticeBody(w.tx, row.projectId, key) === body) return;
  postNotice(w, {
    projectId: row.projectId,
    tier: CardTier.Notice,
    taskId: null,
    key,
    tone: 'info',
    line: 'Files in Your folder no task holds',
    body,
  });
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
  done: Parked,
  onLane: boolean,
): ParkOutcome {
  const { outcome, extra, unowned = [] } = done;
  let result = outcome;
  ctx.state.write((w) => {
    const row = getWorkstreamRow(w.tx, parked.id);
    const owes = owed(row);
    if (owes === null || row.currentSessionId !== null || row.leaseOwner !== null) {
      result = { kind: 'not_owed' };
      settleOffBaseCard(w, { projectId: row.projectId, taskId: row.taskId });
      return;
    }
    if (unowned.length > 0) postUnownedNotice(w, row, unowned);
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
    if (outcome.kind === 'held' && outcome.cause === 'off_base') {
      holdOffBaseCard(w, {
        projectId: row.projectId,
        taskId: row.taskId,
        branch: outcome.detail,
        base: lane.base,
      });
      // The project's card speaks for the wait; the failed card still says where the files are.
      if (row.state === WorkstreamState.Failed)
        noteOnFailedCard(w, row, noteFor(owes.reason, lane, outcome, extra, onLane));
      return;
    }
    settleOffBaseCard(w, { projectId: row.projectId, taskId: row.taskId });
    // A routine wait that left nothing to keep has nothing to tell.
    if (
      outcome.kind === 'nothing' &&
      owes.reason !== ParkReason.Failed &&
      owes.reason !== ParkReason.Cancelled
    )
      return;
    const note = noteFor(owes.reason, lane, outcome, extra, onLane);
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
