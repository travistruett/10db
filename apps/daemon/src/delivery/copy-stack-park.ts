import { BatchState, type BatchId, type CopyId, type ProjectId } from '@10db/contracts';
import { getBatch, getProject, listWorkstreamPlaces } from '@10db/db';
import { pause } from '../clock';
import { CardTier } from '../inbox';
import {
  ContainerStart,
  copyContainers,
  keepParked,
  parkedContainers,
  realOrSelf,
  recordedStacks,
  type ParkedContainer,
  type ParkEngine,
} from '../sandbox';
import { post, type DeliveryContext } from './context';
import type { DeliveryNotice } from './cards';
import { readCopyJournal } from './copy-journal';
import { withContainerLock } from './worktree-lock';

/**
 * A copy whose landing check failed or timed out keeps its worktree for Retry, and not its app
 * running: its containers are stopped, never removed, and started again when its work goes on. Never
 * throws, and does nothing without an engine. What can't be done goes to the log and one Activity line.
 */

/** How long a started copy's health checks get to settle before its work goes on anyway. */
const HEALTH_WAIT_MS = 60_000;
const HEALTH_POLL_MS = 1_000;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Whose containers are parked: a batch's copy, or a copy the app runtime made. A standing lane copy is parked and
 * woken under its batch, so a ship's wake of the batch finds what the runtime stopped; `copy` is only for copies
 * the runtime made.
 */
export type CopyOwner =
  | { readonly kind: 'batch'; readonly batchId: BatchId }
  | { readonly kind: 'copy'; readonly copyId: CopyId };

/** The key the owner's lock and record go by; a batch's is its id, as it was before copies had owners. */
const keyOf = (owner: CopyOwner): string =>
  owner.kind === 'batch' ? owner.batchId : `copy.${owner.copyId}`;

/** What a stop or a wake names in a log line and a card. */
interface Subject {
  readonly key: string;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly batchId: BatchId | null;
}

function subjectOf(ctx: DeliveryContext, owner: CopyOwner): Subject | null {
  if (owner.kind === 'batch') {
    const batch = getBatch(ctx.state.db, owner.batchId);
    return {
      key: owner.batchId,
      projectId: batch.projectId,
      title: batch.title,
      batchId: batch.id,
    };
  }
  const journal = readCopyJournal(ctx.state.db, owner.copyId);
  return journal === null
    ? null
    : { key: keyOf(owner), projectId: journal.projectId, title: journal.copyName, batchId: null };
}

/** Stops the containers of the owner's copy at `path`, whatever state the batch is in. */
export function stopCopyStack(
  ctx: DeliveryContext,
  owner: CopyOwner,
  path: string,
  /** Looked at once the lock is held: true leaves the containers running. */
  unless: () => boolean = () => false,
): Promise<void> {
  return withContainerLock(keyOf(owner), async () => {
    if (unless()) return;
    const subject = subjectOf(ctx, owner);
    if (subject !== null) await stopIn(ctx, subject, path);
  });
}

/** Stops the containers of a FAILED batch's own copy; any other batch's are left. */
export function parkFailedCopy(ctx: DeliveryContext, batchId: BatchId): Promise<void> {
  return withContainerLock(batchId, async () => {
    const batch = getBatch(ctx.state.db, batchId);
    // A pass's copy is Your folder's work, and a batch with no copy of its own runs in Your folder.
    if (batch.state !== BatchState.Failed || batch.passId != null) return;
    if (batch.worktreePath === null) return;
    const subject = subjectOf(ctx, { kind: 'batch', batchId });
    if (subject !== null) await stopIn(ctx, subject, batch.worktreePath);
  });
}

async function stopIn(ctx: DeliveryContext, subject: Subject, path: string): Promise<void> {
  const engine = ctx.copyContainers;
  if (engine === undefined) return;
  const left: string[] = [];
  try {
    if (!getProject(ctx.state.db, subject.projectId).sandboxDocker) return;
    const stacks =
      subject.batchId === null
        ? []
        : listWorkstreamPlaces(ctx.state.db, { batchId: subject.batchId }).flatMap((run) =>
            recordedStacks(ctx.state.db, run.id),
          );
    const listing = await engine.list();
    for (const { socket, error } of listing.failed) left.push(`${socket}: ${messageOf(error)}`);
    const found = copyContainers(listing.containers, [path, realOrSelf(path)], stacks);
    if (found.length > 0) {
      // Recorded before the first stop, so what a crash part-way stopped is still started again.
      ctx.state.write((w) => {
        const known = parkedContainers(w.tx, subject.key).filter(
          (one) => !found.some((c) => c.socket === one.socket && c.id === one.id),
        );
        const added = found.map((c) => ({ socket: c.socket, id: c.id, name: c.names[0] ?? c.id }));
        keepParked(w, subject.key, [...added, ...known]);
      });
    }
    for (const container of found) {
      try {
        await engine.stop(container);
      } catch (error) {
        left.push(`${container.names[0] ?? container.id}: ${messageOf(error)}`);
      }
    }
    if (found.length > 0)
      ctx.logger.info(
        { owner: subject.key, containers: found.length },
        'stopped a copy’s containers',
      );
  } catch (error) {
    left.push(messageOf(error));
  }
  if (left.length === 0) return;
  ctx.logger.warn(
    { owner: subject.key, failures: left },
    'a copy’s containers were not all stopped',
  );
  post(ctx.inbox, subject.projectId, parkNotices.stillRunning(subject, left));
}

/** Forgets parked containers a removal took away, so a wake starts only what is left. */
export function forgetParked(
  ctx: DeliveryContext,
  owner: CopyOwner,
  removed: readonly string[],
): Promise<void> {
  const key = keyOf(owner);
  return withContainerLock(key, () => {
    const left = parkedContainers(ctx.state.db, key).filter((one) => !removed.includes(one.id));
    ctx.state.write((w) => {
      keepParked(w, key, left);
    });
    return Promise.resolve();
  });
}

/**
 * Starts what was stopped for the batch, oldest first, then waits a bounded while for health checks to
 * settle. True when anything started. A batch with nothing recorded returns at once.
 */
export function wakeCopyStack(
  ctx: DeliveryContext,
  owner: CopyOwner,
  signal: AbortSignal,
): Promise<boolean> {
  const key = keyOf(owner);
  return withContainerLock(key, async () => {
    const engine = ctx.copyContainers;
    if (engine === undefined) return false;
    const started: ParkedContainer[] = [];
    const left: string[] = [];
    try {
      const parked = parkedContainers(ctx.state.db, key);
      if (parked.length === 0) return false;
      const kept: ParkedContainer[] = [];
      for (const container of [...parked].reverse()) {
        try {
          const outcome = await engine.start(container);
          if (outcome === ContainerStart.Started) started.push(container);
        } catch (error) {
          kept.unshift(container);
          left.push(`${container.name}: ${messageOf(error)}`);
        }
      }
      ctx.state.write((w) => {
        keepParked(w, key, kept);
      });
      await healthSettled(ctx, engine, started, signal);
    } catch (error) {
      left.push(messageOf(error));
    }
    if (left.length > 0) {
      ctx.logger.warn(
        { owner: key, failures: left },
        'a copy’s containers were not all started again',
      );
      const subject = subjectOf(ctx, owner);
      if (subject !== null)
        post(ctx.inbox, subject.projectId, parkNotices.notStarted(subject, left));
    }
    return started.length > 0;
  });
}

async function healthSettled(
  ctx: DeliveryContext,
  engine: ParkEngine,
  containers: readonly ParkedContainer[],
  signal: AbortSignal,
): Promise<void> {
  const deadline = ctx.clock.now().getTime() + HEALTH_WAIT_MS;
  let waiting = containers;
  while (waiting.length > 0 && ctx.clock.now().getTime() < deadline) {
    const still: ParkedContainer[] = [];
    for (const container of waiting) {
      if (await engine.starting(container)) still.push(container);
    }
    waiting = still;
    if (waiting.length > 0 && !(await pause(ctx.clock, HEALTH_POLL_MS, signal))) return;
  }
}

const bullets = (lines: readonly string[]): string => lines.map((line) => `- ${line}`).join('\n');

const parkNotices = {
  stillRunning: (batch: Subject, left: readonly string[]): DeliveryNotice => ({
    tier: CardTier.Notice,
    taskId: null,
    key: `copy-containers-running:${batch.key}`,
    tone: 'warning',
    line: `Containers of "${batch.title}" are still running`,
    body:
      batch.batchId === null
        ? `10db could not stop everything this copy of your app runs in Docker:\n${bullets(left)}`
        : `Its check did not pass, and 10db could not stop everything its copy runs in Docker:\n${bullets(left)}`,
  }),
  notStarted: (batch: Subject, left: readonly string[]): DeliveryNotice => ({
    tier: CardTier.Notice,
    taskId: null,
    key: `copy-containers-stopped:${batch.key}`,
    tone: 'warning',
    line: `Containers of "${batch.title}" were not started again`,
    body:
      batch.batchId === null
        ? `10db stopped them when the copy's app was stopped, and could not start these:\n${bullets(left)}\n\nThey stay recorded, and 10db tries again when the app is started.`
        : `10db stopped them when its check did not pass, and could not start these:\n${bullets(left)}\n\nThey stay recorded, and 10db tries again when the task's work goes on.`,
  }),
};
