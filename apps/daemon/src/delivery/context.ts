import {
  FIX_ATTEMPT_LIMIT,
  type BatchId,
  type CopyId,
  type Notice,
  type ProjectId,
  withBrief,
} from '@10db/contracts';
import { clearBatchNotice, findOpenByFoldKey, setBatchNotice, type WriteContext } from '@10db/db';
import type { Clock } from '../clock';
import type { StateStore } from '../events';
import type { FolderHold } from '../folder-hold';
import type { Git, NetworkCall } from '../git';
import type { Gh, GhCall } from '../github';
import {
  flagCard,
  postNotice,
  rewordCard,
  storedBody,
  withdrawCard,
  type InboxService,
} from '../inbox';
import type { Logger } from '../log';
import type { ComposeEngine, CopyStacks, ParkEngine } from '../sandbox';
import type { Card, DeliveryNotice } from './cards';
import type { CopyTeardown } from './copy-teardown-run';
import type { DevMigrate } from './dev-migrate';
import type { DeliveryJobs } from './jobs';
import type { PutBackKeptWork } from './pass-open';
import type { WorktreeDependencies } from './worktree-dependencies';
import type { WorktreeGenerators } from './worktree-generated';

export interface DeliveryLimits {
  /** Each fetch and gh call. */
  readonly networkTimeoutMs: number;
  /**
   * The push. It runs no hook, but it uploads every commit of the batch, which on a slow link takes
   * longer than a fetch of one branch.
   */
  readonly pushTimeoutMs: number;
  /** How long the shipper waits before pushing again after GitHub's server failed the push. */
  readonly pushRetryWaitMs: number;
  /** The shipping gate; the daemon passes the runner's gate timeout. */
  readonly gateTimeoutMs: number;
  /** The most fix tasks 10db files for one batch's failing ship gate before it asks. */
  readonly maxFixAttempts: number;
}

export const DEFAULT_DELIVERY_LIMITS: DeliveryLimits = {
  networkTimeoutMs: 2 * 60_000,
  pushTimeoutMs: 30 * 60_000,
  pushRetryWaitMs: 5_000,
  gateTimeoutMs: 30 * 60_000,
  maxFixAttempts: FIX_ATTEMPT_LIMIT,
};

export interface DeliveryContext {
  readonly state: StateStore;
  /** 10db's own git work reserves Your folder here before it moves HEAD, so a chat's turn is never under it. */
  readonly folderHold: FolderHold;
  readonly git: Git;
  readonly gh: Gh;
  readonly inbox: InboxService;
  readonly jobs: DeliveryJobs;
  readonly logger: Logger;
  /** Says when a repaired install happened, for the notice that tells the builder. */
  readonly clock: Clock;
  readonly limits: DeliveryLimits;
  /** Where this daemon makes worktrees: the data dir's hashed level, made at the first worktree cut. */
  readonly worktreeRoot: string;
  /** Where a finished worktree's only-here files are saved before it is removed; `~/.10db/kept` when absent. */
  readonly keptRoot?: string | undefined;
  /**
   * How many processes have a directory as their working directory; null when that can't be read.
   * `processesIn` (from `lsof`) when absent.
   */
  readonly processesIn?: ((path: string) => Promise<number | null>) | undefined;
  /** Brings a new worktree's seeded packages in line with its lockfile. */
  readonly dependencies: WorktreeDependencies;
  /** Regenerates the generated files of a worktree after a merge with its base took the base's. */
  readonly generators: WorktreeGenerators;
  /**
   * The container engine a finished batch's compose projects are removed through; none removes
   * nothing (a daemon without Docker, and delivery tests).
   */
  readonly composeEngine?: ComposeEngine | undefined;
  /**
   * The engines a failed copy's containers are stopped and started again through; none leaves them
   * (a daemon without Docker, and most delivery tests).
   */
  readonly copyContainers?: ParkEngine | undefined;
  /** A copy's compose stack as the engine lists it; none in a daemon without Docker (and delivery tests). */
  readonly copyStacks?: CopyStacks | undefined;
  /** Runs a retiring local copy's pinned teardown command. */
  readonly copyTeardown: CopyTeardown;
  /**
   * Holds the pictures of a pull-request copy's tasks while it is torn down, after waiting for those
   * still owed; answers the release. None holds nothing (delivery tests).
   */
  readonly holdCopyCaptures?:
    | ((batchId: BatchId, signal: AbortSignal) => Promise<() => void>)
    | undefined;
  /**
   * Stops a copy's app and refuses to start it again until `resume`, so retiring the copy never removes it from
   * under a running app. None runs no app (delivery tests).
   */
  readonly copyApps?: CopyApps | undefined;
  /** Runs a project's declared migrate command on its dev database after a landing brings migrations. */
  readonly devMigrate: DevMigrate;
  /** The login environment network calls run in (environment/buildNetworkEnv). */
  networkEnv(): Readonly<Record<string, string>>;
  /**
   * Whether admission holds new work (a load, disk, drain or memory hold). While it does, no waiting
   * copy is cut; the scheduler's tick cuts it once the hold clears.
   */
  held(): boolean;
  /** Asks the scheduler to look for work: a batch opened, grew or reopened. */
  onWorkQueued(): void;
  /** Puts a taken-out task's saved Workbench work back in a checkout (the pass module's put-back). */
  readonly putBack: PutBackKeptWork;
}

/** The app runtime, as delivery reaches it: only the copy's app is stopped and held off. */
export interface CopyApps {
  quiesce(copyId: CopyId): Promise<void>;
  resume(copyId: CopyId): void;
}

/** What a network call reads of the context: the login environment and the time limits. */
type NetworkContext = Pick<DeliveryContext, 'networkEnv' | 'limits'>;

export function networkCall(ctx: NetworkContext, signal: AbortSignal): NetworkCall {
  return { env: ctx.networkEnv(), timeoutMs: ctx.limits.networkTimeoutMs, signal };
}

export function pushCall(ctx: NetworkContext, signal: AbortSignal): NetworkCall {
  return { ...networkCall(ctx, signal), timeoutMs: ctx.limits.pushTimeoutMs };
}

export function ghCall(ctx: NetworkContext, signal: AbortSignal): GhCall {
  return networkCall(ctx, signal);
}

function flagOf(projectId: ProjectId, card: Card) {
  return {
    projectId,
    workstreamId: null,
    title: card.title,
    body: card.body,
    ...(card.foldKey ? { foldKey: card.foldKey } : {}),
    ...(card.refresh ? { refresh: true } : {}),
    ...(card.sentUp ? { sentUp: card.sentUp } : {}),
    tier: card.tier,
    urgency: card.urgency,
    closesWhen: card.closesWhen,
    decision: card.decision,
    ...(card.escalation ? { escalation: card.escalation } : {}),
    ...(card.detail ? { detail: card.detail } : {}),
    ...(card.options ? { options: card.options } : {}),
    ...(card.brief ? { brief: card.brief } : {}),
    ...(card.waits ? { waits: true } : {}),
  };
}

/**
 * Shows `notice` on the batch's tasks. Finding the same cause again writes nothing and tells no one,
 * so a gate that meets a standing conflict again changes nothing.
 */
export function showNotice(state: StateStore, batchId: BatchId, notice: Notice): void {
  state.write((w) => setBatchNotice(w, batchId, notice));
}

/** Takes the notices with these keys off the batch's tasks: what they said is gone. */
export function hideNotices(state: StateStore, batchId: BatchId, keys: readonly string[]): void {
  state.write((w) => {
    for (const key of keys) clearBatchNotice(w, batchId, key);
  });
}

/** Delivery cards belong to the project, not to one workstream. */
export function raise(inbox: InboxService, projectId: ProjectId, card: Card): void {
  inbox.flag(flagOf(projectId, card));
}

/** A notice about the project's delivery: an event, never a card. */
export function post(inbox: InboxService, projectId: ProjectId, notice: DeliveryNotice): void {
  inbox.notice({ ...notice, projectId });
}

/** `post` inside the caller's write: the notice commits with the change that raised it, or neither does. */
export function postIn(write: WriteContext, projectId: ProjectId, notice: DeliveryNotice): void {
  postNotice(write, { ...notice, projectId });
}

/** `raise` inside the caller's write: the card commits with the change that raised it, or neither does. */
export function raiseIn(write: WriteContext, projectId: ProjectId, card: Card): void {
  flagCard(write, flagOf(projectId, card));
}

/**
 * Brings the project's open card with `card`'s fold key in line with `card`, inside the caller's
 * write: its title, body and brief, and the detail keys `card` has (the others stay), so it says what holds
 * now. A dismissed card stays dismissed, and a card that says this already is not written again.
 */
export function rewriteIn(write: WriteContext, projectId: ProjectId, card: Card): void {
  if (card.foldKey === undefined) return;
  const open = findOpenByFoldKey(write.tx, projectId, card.foldKey);
  if (open === undefined) return;
  const merged = card.detail ? { ...open.detail, ...card.detail } : undefined;
  // The brief is part of what the card says, and `detail` holds it, as a raise stores it.
  const detail =
    card.brief === undefined
      ? merged
      : withBrief(merged ?? open.detail ?? {}, card.brief, card.options);
  const same =
    open.title === card.title &&
    open.body === storedBody(card.body, detail ?? open.detail) &&
    (detail === undefined || JSON.stringify(open.detail) === JSON.stringify(detail));
  if (same) return;
  rewordCard(write, open.id, card.body, { title: card.title, ...(detail ? { detail } : {}) });
}

/** `withdraw` inside the caller's write. */
export function withdrawIn(
  write: WriteContext,
  projectId: ProjectId,
  foldKeys: readonly string[],
): void {
  for (const key of foldKeys) {
    const open = findOpenByFoldKey(write.tx, projectId, key);
    if (open) withdrawCard(write, open.id);
  }
}

/** Withdraws the project's open cards with these fold keys: what they asked about is gone. */
export function withdraw(
  state: StateStore,
  inbox: InboxService,
  projectId: ProjectId,
  foldKeys: readonly string[],
): void {
  for (const key of foldKeys) {
    const open = findOpenByFoldKey(state.db, projectId, key);
    if (open) inbox.withdraw(open.id);
  }
}

/** Whether the daemon stopped; a function, so a check after an await is not read as the one before. */
export const stopped = (signal: AbortSignal): boolean => signal.aborted;
