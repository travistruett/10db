import {
  ScreenKind,
  type BrowserState,
  type PassId,
  type PassTurnId,
  type ProjectId,
  type TaskId,
  type TaskPageReportId,
  type WorkstreamId,
} from '@10db/contracts';

// Workbench spec ~/Agents/notes/10db/specs/2026-11-09-10db-workbench-design.md §10, §12: the daemon's one
// capture queue, as a pure step. One capture loads at a time; what waits is replaced, dropped or held
// back as turns, sign-off, take-out, a close, an Abandon, the app address and the browser's download
// race it. Whether a before is still right is the before rule's (`before-rule.ts`), decided at the shot.

/** The two runs of a page's story: a rehearsal on the task's live page, a replay on the finished one. */
export const StoryRun = { Rehearsal: 'rehearsal', Replay: 'replay' } as const;
export type StoryRun = (typeof StoryRun)[keyof typeof StoryRun];
export type CaptureKind = ScreenKind | StoryRun;

/** A picture to take of a task's pages (every route it names, in every viewport and theme), or a story to run. */
export interface CaptureRequest {
  readonly kind: CaptureKind;
  readonly projectId: ProjectId;
  /** The pass the task was in when it was asked; null for a task in Your folder outside a pass. */
  readonly passId: PassId | null;
  readonly taskId: TaskId;
  /** The turn a turn picture follows; null for a before or an after. */
  readonly turnId: PassTurnId | null;
  /** A rehearsal's story row; a newer story of the same row replaces a waiting one. */
  readonly reportId?: TaskPageReportId;
  /** A local after belongs to the run that asked for it, even when a later run uses the same copy. */
  readonly afterRun?: WorkstreamId | null;
  /** A delayed retry may replace this unsettled after only. */
  readonly retryAfterId?: string;
}

export interface CaptureQueue {
  readonly waiting: readonly CaptureRequest[];
  readonly loading: CaptureRequest | null;
  /** The load in flight was aborted and is ending: it is no request any more. */
  readonly loadingAborted: boolean;
  /** Afters asked while their pass is abandoned, queued once it no longer is. */
  readonly deferred: readonly CaptureRequest[];
  /** Passes ABANDONING. */
  readonly holding: readonly PassId[];
  readonly browser: BrowserState;
  /** The daemon is shutting down: nothing is asked or started again. */
  readonly closed: boolean;
}

export const CAPTURE_IDLE: CaptureQueue = {
  waiting: [],
  loading: null,
  loadingAborted: false,
  deferred: [],
  holding: [],
  browser: 'off',
  closed: false,
};

export type CaptureEvent =
  | { readonly kind: 'ask'; readonly request: CaptureRequest }
  /** The task's lane went idle: a rehearsal of its story would run against a page nobody is working on. */
  | { readonly kind: 'lane_idle'; readonly taskId: TaskId }
  /** The task's next turn started, or its turn was stopped: a turn picture now may show half a turn. */
  | { readonly kind: 'turn_started'; readonly taskId: TaskId }
  | { readonly kind: 'signing_off'; readonly taskId: TaskId }
  | { readonly kind: 'taken_out'; readonly taskId: TaskId }
  /** A stop ended the task's first launch, which waited for its before: the before is not wanted. */
  | { readonly kind: 'before_stopped'; readonly taskId: TaskId }
  /** The task's pull-request copy is being torn down: nothing of it waits or loads any more. */
  | { readonly kind: 'copy_dropped'; readonly taskId: TaskId }
  /** The pass entered ABANDONING. */
  | { readonly kind: 'pass_holding'; readonly passId: PassId }
  /** The pass's copy is being taken away: nothing of it waits or loads any more. */
  | { readonly kind: 'pass_dropped'; readonly passId: PassId }
  /** The pass left ABANDONING. */
  | { readonly kind: 'pass_released'; readonly passId: PassId }
  /** The project's app address was cleared or changed. */
  | { readonly kind: 'app_changed'; readonly projectId: ProjectId }
  | { readonly kind: 'browser'; readonly state: BrowserState }
  | { readonly kind: 'shutdown' }
  /** The driver is idle: take the next request, if one may run. */
  | { readonly kind: 'start' }
  /** The load ended, kept, dropped or aborted. */
  | { readonly kind: 'done' };

export interface CaptureStep {
  readonly queue: CaptureQueue;
  /** Abort the request that is loading: nothing of it may be written. */
  readonly abort: boolean;
  /** The request that began loading. */
  readonly started: CaptureRequest | null;
  /** Story requests declined, replaced, removed or aborted for good: their waiters are told. */
  readonly dropped: readonly CaptureRequest[];
}

const isTurn = (r: CaptureRequest): boolean => r.kind === ScreenKind.Turn;
const isAfter = (r: CaptureRequest): boolean => r.kind === ScreenKind.After;
const isBefore = (r: CaptureRequest): boolean => r.kind === ScreenKind.Before;
const isRehearsal = (r: CaptureRequest): boolean => r.kind === StoryRun.Rehearsal;
const isStory = (r: CaptureRequest): boolean =>
  r.kind === StoryRun.Rehearsal || r.kind === StoryRun.Replay;
const ofPass = (passId: PassId) => (r: CaptureRequest) => r.passId === passId;

function step(
  queue: CaptureQueue,
  abort = false,
  started: CaptureRequest | null = null,
  dropped: readonly CaptureRequest[] = [],
): CaptureStep {
  return { queue: abort ? { ...queue, loadingAborted: true } : queue, abort, started, dropped };
}

/**
 * Removes the waiting requests `gone` names and aborts the load when `goneLoading` names it; the story
 * requests among them, and a loading story not already ended, are dropped.
 */
function removing(
  queue: CaptureQueue,
  gone: (r: CaptureRequest) => boolean,
  goneLoading: (r: CaptureRequest) => boolean = gone,
  patch: Partial<CaptureQueue> = {},
): CaptureStep {
  const loading = queue.loading;
  const abort = loading !== null && goneLoading(loading);
  const dropped = queue.waiting.filter((r) => gone(r) && isStory(r));
  if (abort && isStory(loading) && !queue.loadingAborted) dropped.push(loading);
  return step(
    { ...queue, ...patch, waiting: queue.waiting.filter((r) => !gone(r)) },
    abort,
    null,
    dropped,
  );
}

function ask(queue: CaptureQueue, request: CaptureRequest): CaptureStep {
  const declined = isStory(request) ? [request] : [];
  if (queue.closed || queue.browser === 'refused') return step(queue, false, null, declined);
  // A fetch in progress holds befores (they must be before the first edit) and afters (what the task
  // ended as stays true; start-up asks its missed ones while the fetch checks the build) back; a turn
  // picture would show a turn long past, so it is not asked. A story waits as a before does.
  if (queue.browser === 'fetching' && isTurn(request)) return step(queue);
  if (request.passId !== null && queue.holding.includes(request.passId))
    return isAfter(request) && !queue.deferred.some((r) => sameAsk(r, request))
      ? step({ ...queue, deferred: [...queue.deferred, request] })
      : step(queue, false, null, declined);
  if (isTurn(request))
    return step({
      ...queue,
      waiting: [
        ...queue.waiting.filter((r) => !(isTurn(r) && r.taskId === request.taskId)),
        request,
      ],
    });
  const loading = queue.loading !== null && !queue.loadingAborted ? queue.loading : null;
  if (isStory(request)) {
    // A story is never a duplicate: the newer one carries the newer steps, so it replaces the waiting
    // one. A replay also ends a loading one (the newest after and its stories win); a loading
    // rehearsal finishes and is discarded when it is kept.
    const replaced = queue.waiting.filter((r) => sameAsk(r, request));
    const replaysLoading =
      request.kind === StoryRun.Replay && loading !== null && sameAsk(loading, request);
    return step(
      {
        ...queue,
        waiting: [...queue.waiting.filter((r) => !replaced.includes(r)), request],
      },
      replaysLoading,
      null,
      loading !== null && replaysLoading ? [...replaced, loading] : replaced,
    );
  }
  if (
    queue.waiting.some((r) => sameAsk(r, request)) ||
    (loading !== null && sameAsk(loading, request))
  )
    return step(queue);
  // A before has a deadline: a story that loads gives way, and runs again right after it, unless a
  // newer one of its kind waits already: that one is the one to run.
  if (isBefore(request) && loading !== null && isStory(loading)) {
    const replaced = queue.waiting.some((r) => sameAsk(r, loading));
    return step(
      {
        ...queue,
        waiting: [...(replaced ? [] : [loading]), ...queue.waiting, request],
      },
      true,
      null,
      replaced ? [loading] : [],
    );
  }
  return step({ ...queue, waiting: [...queue.waiting, request] });
}

const sameAsk = (x: CaptureRequest, y: CaptureRequest): boolean =>
  x.kind === y.kind &&
  x.afterRun === y.afterRun &&
  (x.kind === StoryRun.Rehearsal ? x.reportId === y.reportId : x.taskId === y.taskId);

/** One event's effect on the queue: what it holds after, and whether the load in flight must stop. */
export function captureStep(queue: CaptureQueue, event: CaptureEvent): CaptureStep {
  const loading = queue.loading;
  switch (event.kind) {
    case 'ask':
      return ask(queue, event.request);
    case 'turn_started':
      return removing(queue, (r) => (isTurn(r) || isRehearsal(r)) && r.taskId === event.taskId);
    case 'lane_idle':
      return removing(queue, (r) => isRehearsal(r) && r.taskId === event.taskId);
    case 'signing_off':
      return removing(
        queue,
        (r) => (isTurn(r) || isRehearsal(r)) && r.taskId === event.taskId,
        (r) => isRehearsal(r) && r.taskId === event.taskId,
      );
    case 'before_stopped':
      return removing(queue, (r) => isBefore(r) && r.taskId === event.taskId);
    case 'taken_out':
    case 'copy_dropped':
      return removing(queue, (r) => r.taskId === event.taskId, undefined, {
        deferred: queue.deferred.filter((r) => r.taskId !== event.taskId),
      });
    case 'pass_holding': {
      const mine = ofPass(event.passId);
      return removing(queue, mine, (r) => mine(r) && !isAfter(r), {
        holding: queue.holding.includes(event.passId)
          ? queue.holding
          : [...queue.holding, event.passId],
        deferred: [...queue.deferred, ...queue.waiting.filter((r) => mine(r) && isAfter(r))],
      });
    }
    case 'pass_dropped': {
      const mine = ofPass(event.passId);
      return removing(queue, mine, mine, { deferred: queue.deferred.filter((r) => !mine(r)) });
    }
    case 'pass_released': {
      const mine = ofPass(event.passId);
      const released = queue.deferred.filter(mine);
      return step({
        ...queue,
        holding: queue.holding.filter((p) => p !== event.passId),
        deferred: queue.deferred.filter((r) => !mine(r)),
        waiting: queue.closed ? queue.waiting : [...queue.waiting, ...released],
      });
    }
    case 'app_changed':
      return removing(queue, (r) => r.projectId === event.projectId, undefined, {
        deferred: queue.deferred.filter((r) => r.projectId !== event.projectId),
      });
    case 'browser': {
      const refused = event.state === 'refused';
      return removing(
        queue,
        refused ? () => true : event.state === 'fetching' ? isTurn : () => false,
        () => false,
        { browser: event.state, deferred: refused ? [] : queue.deferred },
      );
    }
    case 'shutdown':
      return removing(
        queue,
        () => true,
        () => loading !== null,
        { closed: true, deferred: [] },
      );
    case 'start': {
      // A before has a deadline (its task's launch waits for it only so long), so it goes first; a
      // rehearsal goes next, since its lane waits on it.
      const next =
        queue.waiting.find(isBefore) ?? queue.waiting.find(isRehearsal) ?? queue.waiting[0];
      if (
        queue.closed ||
        loading !== null ||
        next === undefined ||
        queue.browser === 'fetching' ||
        queue.browser === 'refused'
      )
        return step(queue);
      return step(
        {
          ...queue,
          loading: next,
          loadingAborted: false,
          waiting: queue.waiting.filter((r) => r !== next),
        },
        false,
        next,
      );
    }
    case 'done':
      return step({ ...queue, loading: null, loadingAborted: false });
  }
}
