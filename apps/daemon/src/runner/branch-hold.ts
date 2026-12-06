import {
  BatchState,
  BuilderOwns,
  ConflictError,
  endedOnBranch,
  InboxState,
  Urgency,
  WorkstreamState as S,
  type InboxItemDto,
  type InboxItemId,
  type NextAction,
  type WorkstreamId,
} from '@10db/contracts';
import {
  clearLease,
  getBatch,
  getTask,
  getWorkstreamRow,
  insertSystemNotice,
  releaseClaims,
  lastListed,
  listSkipsForWorkstream,
  markListed,
  transitionWorkstream,
  type WorkstreamRow,
  type WriteContext,
} from '@10db/db';
import { approvableOf, laneBranchOf, skippedBody, type BatchStarter } from '../delivery';
import type { StateStore } from '../events';
import { BY_ANSWER, CardTier, decidedByBuilder, flagCard } from '../inbox';
import type { Logger } from '../log';
import { yieldClaimsWhileWaiting, type ClaimGit } from './claim-yield';
import type { AfterCommit } from './runner';

/** The answers of the card a held run waits on. */
export const HeldChoice = {
  RunTheseNow: 'Run These Now',
  SendBack: 'Send Back',
  Cancel: 'Cancel the Task',
} as const;
export type HeldChoice = (typeof HeldChoice)[keyof typeof HeldChoice];

/** The detail keys of a held card: the run it holds, and the skipped calls Run These Now approves. */
export const HELD_RUN_DETAIL = 'heldRun';
export const HELD_SKIPS_DETAIL = 'skipIds';

/** The card's fold key: a run has one live held card. */
const heldCardKey = (id: WorkstreamId): string => `held:${id}`;

export interface BranchHoldDeps {
  readonly state: StateStore;
  readonly git: ClaimGit;
  readonly logger: Pick<Logger, 'warn'>;
}

/** The card a branch-ending next action waits on. */
function heldCardOf(next: NextAction): InboxItemId {
  if (next.kind !== 'held' && next.kind !== 'builder_review' && next.kind !== 'plan_approval')
    throw new ConflictError(`a ${next.kind} action does not end a run on its branch`);
  return next.inboxId;
}

/**
 * Ends a run's turn holding only its branch: state HELD with `next` (a `held`, `builder_review` or
 * `plan_approval` action naming the one card that moves it), no session, no lease. Its claims are not
 * released here; after the commit, `yieldClaimsWhileWaiting` lets go of them when nothing uncommitted or
 * committed on its lane branch sits under them, so a held run never hands its files to another run.
 */
export function holdOnBranch(
  deps: BranchHoldDeps,
  ctx: WriteContext,
  id: WorkstreamId,
  fence: number | null,
  hold: { readonly next: NextAction; readonly reason: string },
): AfterCommit {
  if (!endedOnBranch({ state: S.Held, nextAction: hold.next }))
    throw new ConflictError(`a ${hold.next.kind} action does not end a run on its branch`);
  const inboxId = heldCardOf(hold.next);
  transitionWorkstream(ctx, id, {
    to: S.Held,
    fence,
    patch: { nextAction: hold.next, currentSessionId: null },
    reason: hold.reason,
  });
  clearLease(ctx, id);
  return () => {
    yieldClaimsWhileWaiting(deps, id, inboxId).catch((error: unknown) => {
      deps.logger.warn(
        { component: 'runner', workstreamId: id, err: String(error) },
        'could not let go of the claims of a held task',
      );
    });
  };
}

/**
 * The card of a run that needs the builder to go on and has no question of its own: why it stopped, and
 * the calls it skipped that its step could not do without. The skips it shows are marked listed, so the
 * run-end skipped card does not list them again. `again` raises it anew after its card was closed unanswered.
 */
export function raiseHeldCard(
  ctx: WriteContext,
  run: WorkstreamRow,
  reason: string,
  again = false,
): InboxItemDto {
  const task = getTask(ctx.tx, run.taskId);
  const last = lastListed(ctx.tx, run.id);
  // A card raised again lists the calls the closed one listed, which are marked listed already.
  const skips = listSkipsForWorkstream(ctx.tx, run.id, again ? undefined : (last ?? undefined));
  const skipIds = approvableOf(skips).map((s) => s.id);
  const shown = skippedBody(skips, []);
  const item = flagCard(ctx, {
    projectId: run.projectId,
    workstreamId: run.id,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.Guardrails),
    title: `Needs you to go on: ${task.title}`,
    body: shown === '' ? reason : `${reason}\n\n${shown}`,
    options: [
      ...(skipIds.length === 0
        ? []
        : [
            {
              label: HeldChoice.RunTheseNow,
              description: 'Run the skipped calls above, approved, and carry on',
            },
          ]),
      { label: HeldChoice.SendBack, description: 'Tell the run what to do instead, and carry on' },
      { label: HeldChoice.Cancel, description: 'Stop the task' },
    ],
    recommendation: null,
    brief: {
      happened: `${task.title} stopped and is held on its branch.`.slice(0, 200),
      yours:
        'Only you can say whether a call 10db skipped runs: 10db never guesses at a call that crosses a limit.',
      did: [
        'Kept the work on its branch and freed its lane.',
        ...(skipIds.length === 0 ? [] : ['Listed the calls it skipped.']),
      ],
      ifLeft: 'The task stays held here until you answer.',
    },
    detail: { [HELD_RUN_DETAIL]: run.id, [HELD_SKIPS_DETAIL]: skipIds },
    foldKey: heldCardKey(run.id),
  });
  markListed(ctx, run.id, skips.at(-1)?.id ?? last ?? null, item.id, null);
  return item;
}

/** Whether the held run's card was closed without an answer: dismissed, withdrawn or expired. */
export function closedUnanswered(card: Pick<InboxItemDto, 'state' | 'answer'>): boolean {
  return card.state !== InboxState.Open && card.answer === null;
}

export interface RequeueHeldDeps {
  /** What carrying a run into a new batch needs; absent only where no batch is ever cut. */
  readonly starter?: Pick<BatchStarter, 'refuseStart' | 'startTask'> | undefined;
  readonly onLaneFreed: () => void;
}

/**
 * Releases a held run: back to the queue in place while its batch is open, otherwise carried into a new
 * batch. The carry is checked first (`refuseStart`, which throws what a start would refuse), so a refusal
 * rolls the caller's write back and the run stays held on its open card. The held run is then cancelled
 * as "carried on in a new run", and after the commit the task starts in a new batch cut from the base
 * with the run's steps, step and `next`, so a plan already approved is not planned again. Every
 * release of a held run goes through here.
 */
export function requeueHeld(
  deps: RequeueHeldDeps,
  ctx: WriteContext,
  id: WorkstreamId,
  next: NextAction,
  reason: string,
): AfterCommit {
  const row = getWorkstreamRow(ctx.tx, id);
  if (!endedOnBranch(row)) throw new ConflictError(`Workstream ${id} is not held on its branch`);
  const batch = row.batchId === null ? null : getBatch(ctx.tx, row.batchId);
  if (batch === null || batch.state === BatchState.Open || batch.state === BatchState.Cutting) {
    transitionWorkstream(ctx, id, {
      to: S.Queued,
      fence: null,
      patch: { nextAction: next },
      reason,
    });
    return () => {
      deps.onLaneFreed();
    };
  }
  const starter = deps.starter;
  if (starter === undefined)
    throw new ConflictError('This run can only go on in a new batch, and none can be cut here');
  starter.refuseStart(row.taskId, batch.id);
  transitionWorkstream(ctx, id, {
    to: S.Cancelled,
    fence: null,
    patch: { currentSessionId: null },
    reason: 'carried on in a new run',
  });
  if (laneBranchOf(getWorkstreamRow(ctx.tx, id)) === null) releaseClaims(ctx, id);
  clearLease(ctx, id);
  insertSystemNotice(ctx, row.taskId, 'The held run was carried on in a new run in a new batch.');
  return () => {
    starter.startTask(row.taskId, {
      carry: {
        from: id,
        steps: row.steps,
        stepIndex: row.stepIndex,
        nextAction: next,
        revert: null,
      },
    });
    deps.onLaneFreed();
  };
}
