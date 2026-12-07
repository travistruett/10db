import { BatchState, type BatchDto, type BatchId } from '@10db/contracts';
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

/** Stops the containers of the batch's copy at `path`, whatever state the batch is in. */
export function stopCopyStack(ctx: DeliveryContext, batchId: BatchId, path: string): Promise<void> {
  return withContainerLock(batchId, () => stopIn(ctx, getBatch(ctx.state.db, batchId), path));
}

/** Stops the containers of a FAILED batch's own copy; any other batch's are left. */
export function parkFailedCopy(ctx: DeliveryContext, batchId: BatchId): Promise<void> {
  return withContainerLock(batchId, async () => {
    const batch = getBatch(ctx.state.db, batchId);
    // A pass's copy is Your folder's work, and a batch with no copy of its own runs in Your folder.
    if (batch.state !== BatchState.Failed || batch.passId != null) return;
    if (batch.worktreePath === null) return;
    await stopIn(ctx, batch, batch.worktreePath);
  });
}

async function stopIn(ctx: DeliveryContext, batch: BatchDto, path: string): Promise<void> {
  const engine = ctx.copyContainers;
  if (engine === undefined) return;
  const left: string[] = [];
  try {
    if (!getProject(ctx.state.db, batch.projectId).sandboxDocker) return;
    const stacks = listWorkstreamPlaces(ctx.state.db, { batchId: batch.id }).flatMap((run) =>
      recordedStacks(ctx.state.db, run.id),
    );
    const listing = await engine.list();
    for (const { socket, error } of listing.failed) left.push(`${socket}: ${messageOf(error)}`);
    const found = copyContainers(listing.containers, [path, realOrSelf(path)], stacks);
    if (found.length > 0) {
      // Recorded before the first stop, so what a crash part-way stopped is still started again.
      ctx.state.write((w) => {
        const known = parkedContainers(w.tx, batch.id).filter(
          (one) => !found.some((c) => c.socket === one.socket && c.id === one.id),
        );
        const added = found.map((c) => ({ socket: c.socket, id: c.id, name: c.names[0] ?? c.id }));
        keepParked(w, batch.id, [...added, ...known]);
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
        { batchId: batch.id, containers: found.length },
        'stopped a copy’s containers',
      );
  } catch (error) {
    left.push(messageOf(error));
  }
  if (left.length === 0) return;
  ctx.logger.warn(
    { batchId: batch.id, failures: left },
    'a copy’s containers were not all stopped',
  );
  post(ctx.inbox, batch.projectId, parkNotices.stillRunning(batch, left));
}

/**
 * Starts what was stopped for the batch, oldest first, then waits a bounded while for health checks to
 * settle. True when anything started. A batch with nothing recorded returns at once.
 */
export function wakeCopyStack(
  ctx: DeliveryContext,
  batchId: BatchId,
  signal: AbortSignal,
): Promise<boolean> {
  return withContainerLock(batchId, async () => {
    const engine = ctx.copyContainers;
    if (engine === undefined) return false;
    const started: ParkedContainer[] = [];
    const left: string[] = [];
    try {
      const parked = parkedContainers(ctx.state.db, batchId);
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
        keepParked(w, batchId, kept);
      });
      await healthSettled(ctx, engine, started, signal);
    } catch (error) {
      left.push(messageOf(error));
    }
    if (left.length > 0) {
      ctx.logger.warn(
        { batchId, failures: left },
        'a copy’s containers were not all started again',
      );
      const batch = getBatch(ctx.state.db, batchId);
      post(ctx.inbox, batch.projectId, parkNotices.notStarted(batch, left));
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
  stillRunning: (batch: BatchDto, left: readonly string[]): DeliveryNotice => ({
    tier: CardTier.Notice,
    taskId: null,
    key: `copy-containers-running:${batch.id}`,
    tone: 'warning',
    line: `Containers of "${batch.title}" are still running`,
    body: `Its check did not pass, and 10db could not stop everything its copy runs in Docker:\n${bullets(left)}`,
  }),
  notStarted: (batch: BatchDto, left: readonly string[]): DeliveryNotice => ({
    tier: CardTier.Notice,
    taskId: null,
    key: `copy-containers-stopped:${batch.id}`,
    tone: 'warning',
    line: `Containers of "${batch.title}" were not started again`,
    body: `10db stopped them when its check did not pass, and could not start these:\n${bullets(left)}\n\nThey stay recorded, and 10db tries again when the task's work goes on.`,
  }),
};
