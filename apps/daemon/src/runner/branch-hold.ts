import {
  BatchState,
  BuilderOwns,
  ConflictError,
  endedOnBranch,
  EventType,
  Urgency,
  WorkstreamState as S,
  type InboxItemDto,
  type InboxItemId,
  type NextAction,
  type WorkstreamId,
  type WorkstreamStep,
} from '@10db/contracts';
import {
  clearLease,
  getBatch,
  getWorkstream,
  getWorkstreamRow,
  lastListed,
  latestHandoffForStep,
  listSkipsForWorkstream,
  markListed,
  transitionWorkstream,
  type DbReader,
  type WorkstreamRow,
  type WriteContext,
} from '@10db/db';
import {
  approvableOf,
  keptRevertOf,
  leftOut,
  skippedBody,
  skippedParts,
  type BatchStarter,
} from '../delivery';
import type { StateStore } from '../events';
import {
  BY_ANSWER,
  CardTier,
  clipAtWord,
  decidedByBuilder,
  firstSentence,
  fitSentence,
  flagCard,
  heldCardKey,
  WHOLE_BODY,
  blockDetail,
} from '../inbox';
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
  const last = lastListed(ctx.tx, run.id);
  // A card raised again lists the calls the closed one listed, which are marked listed already.
  const skips = listSkipsForWorkstream(ctx.tx, run.id, again ? undefined : (last ?? undefined));
  const skipIds = approvableOf(skips).map((s) => s.id);
  const shown = skippedBody(skips, []);
  const parts = skippedParts(skips, []);
  const item = flagCard(ctx, {
    projectId: run.projectId,
    workstreamId: run.id,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.Guardrails),
    title:
      skipIds.length === 0
        ? 'A task stopped and is waiting on you. What should it do?'
        : 'A task stopped and is waiting on you. Go on?',
    body: shown === '' ? reason : `${reason}\n\n${shown}`,
    options: [
      ...(skipIds.length === 0
        ? []
        : [
            {
              label: HeldChoice.RunTheseNow,
              description: `Runs the ${skipIds.length === 1 ? 'call' : `${String(skipIds.length)} calls`} with your approval and the task carries on.`,
            },
          ]),
      {
        label: HeldChoice.SendBack,
        description: 'Your note goes to the task and it carries on.',
      },
      { label: HeldChoice.Cancel, description: 'Stops it. Its work so far is kept.' },
    ],
    recommendation: null,
    brief: {
      happened: fitSentence(
        // The reason is whole in the body; with skips the sentence says what they were and is never cut mid-clause.
        skips.length === 0
          ? clipAtWord(firstSentence(reason), 90)
          : `It stopped because ${String(skips.length)} ${skips.length === 1 ? 'call it needed was' : 'calls it needed were'} skipped.`,
      ),
      yours:
        'Only you can allow a call that crosses one of your limits, so the task waits for you.',
      did: [
        "Kept the task's work and stopped its session.",
        ...(skips.length === 0 ? [] : ['Listed the calls it skipped.']),
      ],
      ifLeft: 'The task waits here until you answer.',
    },
    // The calls it lists are what Run Them Now approves, so the body is never cut.
    detail: {
      [HELD_RUN_DETAIL]: run.id,
      [HELD_SKIPS_DETAIL]: skipIds,
      [WHOLE_BODY]: true,
      ...(parts.rows.length === 0 ? {} : blockDetail(parts.rows, null, reason)),
    },
    foldKey: heldCardKey(run.id),
  });
  markListed(ctx, run.id, skips.at(-1)?.id ?? last ?? null, item.id, null);
  return item;
}

/** Where a release moves the run's steps: applied only when the run moves, never to the held row. */
export interface HeldStepMove {
  readonly steps: WorkstreamStep[];
  readonly stepIndex: number;
  /** Who sent the work back, named on the step change; absent when the answer is not a send back. */
  readonly sentBackBy?: 'builder';
}

export interface RequeueHeldDeps {
  /** What carrying a run into a new batch needs; absent only where no batch is ever cut. */
  readonly starter?: Pick<BatchStarter, 'refuseStart' | 'startTask'> | undefined;
  readonly onLaneFreed: () => void;
  /** A carry that did not start leaves the run held: raises its card anew, saying why. */
  readonly onCarryFailed: (id: WorkstreamId, error: unknown) => void;
}

/** A next action that starts a session in a new worktree: it never resumes the held run's provider session. */
function withoutSession(db: DbReader, row: WorkstreamRow, next: NextAction): NextAction {
  if (next.kind === 'resume') {
    const latest = latestHandoffForStep(db, row);
    return latest ? { kind: 'continue_from_handoff', handoffId: latest.id } : { kind: 'start' };
  }
  if (next.kind === 'answer' || next.kind === 'fix' || next.kind === 'feedback')
    return { ...next, providerSessionId: null };
  return next;
}

/**
 * Releases a held run: back to the queue in place while its batch is open or failed and has not left the run out,
 * otherwise carried into a new batch. The carry is checked first (`refuseStart`, which throws what a
 * start would refuse), so a refusal rolls the caller's write back and the run stays held on its card.
 * The run stays held through the answer's write: after the commit the task starts in a new batch cut
 * from the base with the run's steps, step and `next` (from its handoff, never its provider session),
 * and the held run ends as "carried on in a new run" in the write that inserts the new one. A start
 * that refuses or throws before that write leaves it held, and a card says why; one refused after it
 * (a cut that fails) has lost the run's place, which that card says. Every release of a held run goes through
 * here. `attempt` is the run's count after a send back, kept on either path. `moved` is the step move of a
 * plan answer: it reaches the run only when it moves (the in-place transition, or the carried run's insert),
 * so a carry that fails leaves the held row as it was.
 */
export function requeueHeld(
  deps: RequeueHeldDeps,
  ctx: WriteContext,
  id: WorkstreamId,
  next: NextAction,
  reason: string,
  attempt?: number,
  moved?: HeldStepMove,
): AfterCommit {
  const row = getWorkstreamRow(ctx.tx, id);
  const movedStep = moved?.steps[moved.stepIndex];
  if (!endedOnBranch(row)) throw new ConflictError(`Workstream ${id} is not held on its branch`);
  const batch = row.batchId === null ? null : getBatch(ctx.tx, row.batchId);
  // A ship that left the run out has moved the batch on and put the notice on the run. A failed batch
  // keeps the run in place, with its commits on the branch: the builder's Retry on the batch's own card
  // reopens it, and carrying the run out would leave those commits for that Retry to ship.
  const open =
    batch === null ||
    ((batch.state === BatchState.Open ||
      batch.state === BatchState.Cutting ||
      batch.state === BatchState.Failed) &&
      !leftOut(getWorkstream(ctx.tx, id)));
  if (open) {
    transitionWorkstream(ctx, id, {
      to: S.Queued,
      fence: null,
      patch: {
        nextAction: next,
        ...(attempt === undefined ? {} : { attempt }),
        ...(moved === undefined
          ? {}
          : {
              steps: moved.steps,
              stepIndex: moved.stepIndex,
              ...(movedStep === undefined
                ? {}
                : { model: movedStep.model, effort: movedStep.effort }),
            }),
      },
      reason,
    });
    if (moved !== undefined)
      ctx.emit({
        type: EventType.StepChanged,
        entityType: 'workstream',
        entityId: id,
        data: {
          stepIndex: moved.stepIndex,
          role: movedStep?.role ?? null,
          ...(moved.sentBackBy === undefined ? {} : { sentBackBy: moved.sentBackBy }),
        },
      });
    return () => {
      deps.onLaneFreed();
    };
  }
  const starter = deps.starter;
  if (starter === undefined)
    throw new ConflictError('This run can only go on in a new batch, and none can be cut here');
  starter.refuseStart(row.taskId, undefined, id);
  const kept = keptRevertOf(ctx.tx, batch);
  const carry = {
    from: id,
    steps: moved?.steps ?? row.steps,
    stepIndex: moved?.stepIndex ?? row.stepIndex,
    nextAction: withoutSession(ctx.tx, row, next),
    attempt: attempt ?? row.attempt,
    revert: kept?.covers.includes(id) ? kept.revert : null,
    onDropped: () => {
      failed(new Error('The new batch did not take the task'));
    },
  };
  // A start that fails reports once, whether it throws or is dropped later.
  let reported = false;
  const failed = (error: unknown): void => {
    if (reported) return;
    reported = true;
    deps.onCarryFailed(id, error);
  };
  return () => {
    try {
      starter.startTask(row.taskId, { carry });
    } catch (error) {
      failed(error);
      return;
    }
    deps.onLaneFreed();
  };
}
