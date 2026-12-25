import {
  ConversationItemAuthor,
  ConversationItemKind,
  ConversationOwnerKind,
  ConversationProfile,
  ConversationState,
  InvalidError,
  ShapeReviewer,
  type ConversationId,
  type ProjectId,
  type SessionId,
  type ShapeId,
} from '@10db/contracts';
import {
  conversationOf,
  insertConversation,
  insertItem,
  listRehearsals,
  type ConversationRow,
} from '@10db/db';
import type { Clock, Timer } from '../clock';
import { BUSY, type ExploreEngine, type TurnEnd } from '../conversation';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import { reportFinding, type ReportFindingInput, type ReportOutcome } from './review';
import { reviewerOwnerId } from './reviewer-slot';

// A Plan's reviewers where the account's sessions run no subagents: 10db starts each as a session of its own,
// one conversation per plan and lens, so a reviewer is never the session that wrote the plan. A run's session
// reports through `report`, which stamps each finding with the run's lens and holds it to the run's efforts.
// Scope, engineering and design each run as one session; a rehearsal runs one fresh session per task, in turn.

/** How long one reviewer session may run before 10db stops it. */
const RUN_DEADLINE_MS = 15 * 60_000;

/** One reviewer session's work: its lens, its first message, and the efforts and tasks it may report on. */
export interface ReviewerJob {
  readonly slot: ShapeReviewer;
  readonly brief: string;
  readonly effortKeys: readonly string[];
  /** The tasks it reads: exactly one for a rehearsal, with the hash it is read at; any for a design review. */
  readonly tasks: readonly {
    readonly effortKey: string;
    readonly taskKey: string;
    readonly hash: string | null;
  }[];
}

/** A reviewer run as its session's start sees it. */
export interface ReviewerRun {
  readonly shapeId: ShapeId;
  readonly projectId: ProjectId;
  readonly job: ReviewerJob;
}

export interface ReviewerRuns {
  /** Queues the jobs: each lens runs one session at a time, and the lenses run beside each other. */
  start(shapeId: ShapeId, projectId: ProjectId, jobs: readonly ReviewerJob[]): void;
  /** Whether any reviewer of the plan runs or waits. */
  busy(shapeId: ShapeId): boolean;
  /** Whether the plan's reviewer of one lens runs or waits. */
  running(shapeId: ShapeId, slot: ShapeReviewer): boolean;
  /** The run a reviewer conversation's session starts for; InvalidError when none holds it (a restart). */
  begin(conversationId: ConversationId, sessionId: SessionId): ReviewerRun;
  /** A finding from a reviewer session, stamped with its run's lens; InvalidError outside its run. */
  report(sessionId: SessionId, input: ReportFindingInput): ReportOutcome;
  startFailed(conversationId: ConversationId, message: string): void;
  turnEnded(conv: ConversationRow, end: TurnEnd): void;
  stateChanged(conv: ConversationRow, to: ConversationState): void;
  /** Ends every run without touching its rows; nothing starts after. */
  stop(): void;
}

export interface ReviewerRunsDeps {
  readonly state: StateStore;
  readonly log: Logger;
  readonly clock: Clock;
  readonly engine: Pick<ExploreEngine, 'queued' | 'unretire' | 'retire' | 'stop'>;
  /** Tells the plan's screen its rows changed. */
  announce(shapeId: ShapeId): void;
  /** A notice line in the plan's transcript. */
  notice(shapeId: ShapeId, text: string): void;
}

interface Run extends ReviewerRun {
  readonly conversationId: ConversationId;
  sessionId: SessionId | null;
  deadline: Timer | null;
  busySeen: boolean;
  settled: boolean;
  error: string | null;
}

/** One plan's lens: the run it has now, and the jobs that wait for it. */
interface Lane {
  readonly shapeId: ShapeId;
  readonly projectId: ProjectId;
  readonly slot: ShapeReviewer;
  run: Run | null;
  readonly waiting: ReviewerJob[];
  /** A rehearsal's tasks this batch, and those it read no closing report for. */
  read: number;
  skipped: number;
}

export function createReviewerRuns(deps: ReviewerRunsDeps): ReviewerRuns {
  const { state, clock, engine, log } = deps;
  const lanes = new Map<string, Lane>();
  const byConversation = new Map<ConversationId, Run>();
  const bySession = new Map<SessionId, Run>();
  let stopped = false;

  const conversationFor = (shapeId: ShapeId, projectId: ProjectId, slot: ShapeReviewer) => {
    const owner = { kind: ConversationOwnerKind.Reviewer, id: reviewerOwnerId(shapeId, slot) };
    const existing = conversationOf(state.db, owner);
    if (existing !== null) return existing.id;
    return state.write(
      (ctx) =>
        insertConversation(ctx, {
          projectId,
          owner,
          profile: ConversationProfile.Explore,
          state: ConversationState.IdleCold,
        }).id,
    );
  };

  const next = (lane: Lane): void => {
    if (stopped || lane.run !== null) return;
    const job = lane.waiting.shift();
    if (job === undefined) {
      lanes.delete(reviewerOwnerId(lane.shapeId, lane.slot));
      if (lane.skipped > 0)
        deps.notice(
          lane.shapeId,
          `The rehearsal didn't read ${String(lane.skipped)} of ${String(lane.read)} ${lane.read === 1 ? 'task' : 'tasks'}; ${lane.skipped === 1 ? 'it shows' : 'they show'} as Not rehearsed.`,
        );
      deps.announce(lane.shapeId);
      return;
    }
    let conversationId: ConversationId;
    try {
      conversationId = conversationFor(lane.shapeId, lane.projectId, lane.slot);
    } catch (error) {
      log.warn({ err: error, shapeId: lane.shapeId }, 'a reviewer conversation could not be made');
      lane.waiting.length = 0;
      deps.notice(lane.shapeId, `The ${lane.slot} reviewer could not start.`);
      lanes.delete(reviewerOwnerId(lane.shapeId, lane.slot));
      return;
    }
    const run: Run = {
      shapeId: lane.shapeId,
      projectId: lane.projectId,
      job,
      conversationId,
      sessionId: null,
      deadline: null,
      busySeen: false,
      settled: false,
      error: null,
    };
    lane.run = run;
    byConversation.set(conversationId, run);
    run.deadline = clock.setTimeout(() => {
      timeOut(run);
    }, RUN_DEADLINE_MS);
    try {
      engine.unretire(conversationId);
      state.write((ctx) => {
        insertItem(ctx, conversationId, {
          author: ConversationItemAuthor.Builder,
          kind: ConversationItemKind.Message,
          body: { text: job.brief },
        });
      });
      engine.queued(conversationId);
    } catch (error) {
      settle(run, error instanceof Error ? error.message : String(error));
    }
  };

  const laneOf = (run: Run): Lane | undefined =>
    lanes.get(reviewerOwnerId(run.shapeId, run.job.slot));

  const timeOut = (run: Run): void => {
    const reason = 'it did not finish within 15 minutes';
    const done = (): void => {
      settle(run, reason);
    };
    // Set before the stop, which can settle the run from its state change first.
    run.error ??= reason;
    // The conversation is stopped first, so what it still sends reaches a run that is over.
    engine.stop(run.conversationId).then(done, (error: unknown) => {
      log.warn({ err: error, shapeId: run.shapeId }, 'a timed-out reviewer did not stop');
      done();
    });
  };

  /** Ends the run once: a failure says so on the plan, and the next job starts once its conversation is retired. */
  const settle = (run: Run, failure: string | null): void => {
    if (run.settled || stopped) return;
    run.settled = true;
    run.deadline?.cancel();
    if (run.sessionId !== null) bySession.delete(run.sessionId);
    const lane = laneOf(run);
    if (run.job.slot === ShapeReviewer.Rehearsal && lane !== undefined) {
      // A task the run got no closing report for at the hash it read stays "Not rehearsed".
      const marked = new Set(
        listRehearsals(state.db, run.shapeId).map((m) => `${m.taskKey}\0${m.hash}`),
      );
      for (const t of run.job.tasks) {
        lane.read += 1;
        if (!marked.has(`${t.taskKey}\0${t.hash ?? ''}`)) lane.skipped += 1;
      }
    } else if (failure !== null) {
      deps.notice(run.shapeId, `The ${run.job.slot} reviewer stopped: ${run.error ?? failure}.`);
    }
    deps.announce(run.shapeId);
    clock.setTimeout(() => {
      engine
        .retire(run.conversationId)
        .catch((error: unknown) => {
          log.warn({ err: error, shapeId: run.shapeId }, 'a reviewer conversation did not retire');
        })
        .finally(() => {
          byConversation.delete(run.conversationId);
          if (lane === undefined) return;
          lane.run = null;
          next(lane);
        });
    }, 0);
  };

  const runOf = (sessionId: SessionId): Run => {
    const run = bySession.get(sessionId);
    if (run === undefined || run.settled)
      throw new InvalidError('This session has no Plan review running, so it reports nothing.');
    return run;
  };

  /** The input as the run may report it: its own lens, and only its efforts and tasks. */
  const stamp = (run: Run, input: ReportFindingInput): ReportFindingInput => {
    const { job } = run;
    if (job.slot === ShapeReviewer.Rehearsal) {
      const task = job.tasks[0];
      if (task === undefined) throw new InvalidError('This rehearsal has no task to report on.');
      return {
        ...input,
        reviewer: job.slot,
        effortKey: task.effortKey,
        taskKey: task.taskKey,
        ...(task.hash === null ? {} : { taskHash: task.hash }),
      };
    }
    if (!job.effortKeys.includes(input.effortKey))
      throw new InvalidError(
        `${input.effortKey} is not under review here; report on ${job.effortKeys.join(', ')}.`,
      );
    if (
      job.slot === ShapeReviewer.Design &&
      input.taskKey !== undefined &&
      !job.tasks.some((t) => t.taskKey === input.taskKey)
    )
      throw new InvalidError(`${input.taskKey} is not under design review here.`);
    return { ...input, reviewer: job.slot };
  };

  return {
    start(shapeId, projectId, jobs) {
      if (stopped) return;
      for (const job of jobs) {
        const key = reviewerOwnerId(shapeId, job.slot);
        let lane = lanes.get(key);
        if (lane === undefined) {
          lane = {
            shapeId,
            projectId,
            slot: job.slot,
            run: null,
            waiting: [],
            read: 0,
            skipped: 0,
          };
          lanes.set(key, lane);
        }
        lane.waiting.push(job);
      }
      for (const lane of [...lanes.values()]) if (lane.shapeId === shapeId) next(lane);
    },

    busy: (shapeId) => [...lanes.values()].some((l) => l.shapeId === shapeId),

    running: (shapeId, slot) => lanes.has(reviewerOwnerId(shapeId, slot)),

    begin(conversationId, sessionId) {
      const run = byConversation.get(conversationId);
      if (run === undefined || run.settled)
        throw new InvalidError('No Plan review is running for this reviewer.');
      if (run.sessionId !== null) bySession.delete(run.sessionId);
      run.sessionId = sessionId;
      bySession.set(sessionId, run);
      return { shapeId: run.shapeId, projectId: run.projectId, job: run.job };
    },

    report(sessionId, input) {
      const run = runOf(sessionId);
      const outcome = state.write((ctx) => reportFinding(ctx, run.shapeId, stamp(run, input)));
      deps.announce(run.shapeId);
      return outcome;
    },

    startFailed(conversationId, message) {
      const run = byConversation.get(conversationId);
      if (run !== undefined) run.error = message;
    },

    turnEnded(conv, end) {
      const run = byConversation.get(conv.id);
      if (run === undefined) return;
      settle(
        run,
        end.how === 'complete'
          ? null
          : end.how === 'failed'
            ? 'the session ended in error'
            : 'the session was stopped',
      );
    },

    stateChanged(conv, to) {
      const run = byConversation.get(conv.id);
      if (run === undefined) return;
      if (BUSY.has(to)) {
        run.busySeen = true;
        return;
      }
      // A turn's end is its own hook; a conversation that left a turn any other way is the run's end.
      if (!run.busySeen || to === ConversationState.IdleWarm) return;
      settle(
        run,
        to === ConversationState.PausedAccount
          ? 'the account is paused for its usage limit'
          : 'the session ended before it finished',
      );
    },

    stop() {
      stopped = true;
      for (const run of byConversation.values()) run.deadline?.cancel();
      lanes.clear();
      byConversation.clear();
      bySession.clear();
    },
  };
}
