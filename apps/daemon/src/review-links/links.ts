import {
  ConflictError,
  DomainError,
  EventType,
  NotFoundError,
  PassState,
  ReviewGenerationState,
  ReviewLabel,
  ReviewLinkExpiry,
  ReviewLinkProgress,
  ReviewLinkState,
  reviewFragment,
  readReviewFragment,
  reviewShellOrigin,
  ShareRefusalCode,
  UpstreamError,
  extendedExpiry,
  type CreateReviewLinkAnswer,
  type CreateReviewLinkBody,
  type DaemonEvent,
  type PassId,
  type ProjectDto,
  type ProjectId,
  type PutLinkBody,
  type ReviewInstallId,
  type ReviewLinkDto,
  type ReviewLinkId,
  type ReviewLinkUrlDto,
  type ReviewNoteDto,
  type ReviewNotesSentBody,
  type RouterCheckAnswer,
  type ShareCheckDto,
  type TaskId,
  copyStartCommand,
} from '@10db/contracts';
import {
  closeReviewNotes,
  endReviewLink,
  getPerson,
  getProject,
  getReviewLink,
  getReviewLinkByLabel,
  getTask,
  insertReviewLink,
  listReviewGenerations,
  listReviewNotes,
  listReviewLinks,
  listUnendedReviewLinks,
  markReviewLinkRouterTold,
  passHoldingTask,
  setReviewGeneration,
  setReviewLinkBytesRun,
  setReviewLinkEpoch,
  setReviewLinkExpiry,
  setReviewLinkSecret,
  setReviewLinkState,
  reviewLinkMoved,
  toReviewLinkDto,
  type ReviewGenerationRow,
  type ReviewLinkRow,
  type WriteContext,
} from '@10db/db';
import { timerAt, type Clock, type Timer } from '../clock';
import type { EventBus, StateStore } from '../events';
import type { Logger } from '../log';
import type { PassWorkDeps } from '../pass';
import type { DoorHost } from '../review-door';
import { makeReviewCommit, SHARE_DISK_FLOOR_BYTES, type SharedApps } from '../review-preview';
import type { Tunnel } from '../review-tunnel';
import { postBrokenNotice } from './broken-notice';
import {
  RouterLinkGoneError,
  RouterRefusedError,
  RouterUnreachableError,
  type ControlClient,
} from './control-client';
import type { ReviewCrops } from './crops';
import { dayStart, doorLinks, linkServes } from './door-links';
import { settleFeedbackCard } from './feedback-card';
import { toReviewNoteDto } from './note-dto';
import { hashLinkPassword, newLinkSecret } from './link-secret';
import { createRoadWatch, RoadWait } from './road-wait';
import { createRouterSettings, type RouterSettingsValue } from './router-settings';

// A review link's life on the Mac (spec "3.1 Share", "3.6 Link states", "5. Revoke, retention and
// operations"): Create, the job that brings its app up and checks it, Start Over, Revoke and expiry, the restart, and
// Disconnect's end of every link. The Mac believes its own rows: nothing about a link's state, limits
// or expiry is read from the router. The secret and the password live only in Create's request.

export interface ReviewLinks {
  /** Refusals are 409 and say which; a router that can't take it is 502 and leaves no row. */
  create(body: CreateReviewLinkBody): Promise<CreateReviewLinkAnswer>;
  list(projectId: ProjectId | null): ReviewLinkDto[];
  get(id: ReviewLinkId): ReviewLinkDto;
  /** Answers once the door reports a table without the link. */
  revoke(id: ReviewLinkId): Promise<ReviewLinkDto>;
  /** What Create would refuse now for this page, and its link that is still building. Sends nothing. */
  shareCheck(taskId: TaskId): ShareCheckDto;
  /** The link's address; 409 once it has ended. */
  url(id: ReviewLinkId): ReviewLinkUrlDto;
  /** A new secret, address and epoch: the old address and every session get nothing from this Mac at once. */
  newLink(id: ReviewLinkId): Promise<ReviewLinkDto>;
  /** The epoch goes up: every session ends, the address stays. */
  endSessions(id: ReviewLinkId): Promise<ReviewLinkDto>;
  /**
   * Fresh data for the reviewer, and the way back for a Broken link: its app's copy is removed and made again at
   * the same commit, at the same address. A link already starting over is answered as it is.
   */
  startOver(id: ReviewLinkId): Promise<ReviewLinkDto>;
  /** To `extendedExpiry`; a link it would not move is answered as it is. */
  extend(id: ReviewLinkId): Promise<ReviewLinkDto>;
  /** Revokes every link that hasn't ended; answers once the door serves a table without them. */
  revokeAll(): Promise<ReviewLinkDto[]>;
  /** Every note of the link, open first, oldest first. */
  notes(id: ReviewLinkId): ReviewNoteDto[];
  /** Closes the named notes that are the link's and open, passes over the rest, and settles its Feedback card. */
  notesSent(id: ReviewLinkId, body: ReviewNotesSentBody): ReviewLinkDto;
  /** Disconnect's: every link that hasn't ended, ended on the Mac. */
  endAll(): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export interface ReviewLinksDeps {
  readonly state: StateStore;
  /** Where a pass's turn ends are heard, so a review commit that waits on one is tried again. */
  readonly bus: EventBus;
  /** A review commit's work in the pass, as a sign-off's. */
  readonly work: PassWorkDeps;
  readonly apps: SharedApps;
  /** A link's crop load is cancelled before its app ends, so none meets a port another process took. */
  readonly crops: Pick<ReviewCrops, 'cancel' | 'wake'>;
  readonly tunnel: Pick<Tunnel, 'hold' | 'serve' | 'refresh' | 'status' | 'onRunning'>;
  readonly door: Pick<DoorHost, 'onUsed'>;
  readonly client: ControlClient;
  /** The router connection's: true while Disconnect runs. */
  readonly disconnecting: () => boolean;
  readonly clock: Clock;
  readonly logger: Logger;
  /** Free bytes where the copies go; null when unread, which refuses nothing. */
  readonly freeBytes: () => number | null;
  /** Why the project's app can't run under the gate's sandbox; null when it can. */
  readonly sandboxRefusal: () => string | null;
}

/** The links on the Mac that count: Creating, Ready or Broken. */
const LINK_CAP = 3;
/** How often the tick ends expired links, folds a new day's quota and retries what the router is owed. */
const TICK_MS = 60_000;
const PROBE_GAP_MS = 1_000;
const DAY_MS = 86_400_000;
const EXPIRY_MS: Record<ReviewLinkExpiry, number> = {
  [ReviewLinkExpiry.Hour]: 3_600_000,
  [ReviewLinkExpiry.Day]: DAY_MS,
  [ReviewLinkExpiry.Week]: 7 * DAY_MS,
  [ReviewLinkExpiry.Month]: 30 * DAY_MS,
};
/** A pass's events that may end a page's wait on another page's turn, besides a change of its state. */
const PASS_MOVES: ReadonlySet<string> = new Set([
  EventType.PassTurnEnded,
  EventType.PassClosed,
  EventType.PassSettled,
]);
/** The longest wait between tries at telling the router a link ended; each failed try doubles it. */
const TELL_BACKOFF_MAX_MS = 3_600_000;
/** The output kept in a failure's words. */
const FAILURE_TAIL_CHARS = 2_000;
/** The only generation a link has until a link can follow its page's later work. */
const FIRST = 1;

/**
 * The router doesn't hold the link (404), or its install is gone (401): nothing is left to tell. A 401 ends
 * the link on purpose: a changed control token goes through Disconnect and Connect, which end every link
 * anyway.
 */
const routerForgot = (error: unknown): boolean =>
  error instanceof RouterLinkGoneError ||
  (error instanceof RouterRefusedError && error.status === 401);

const OWED_WORDS = 'This Mac has made the change; the router will be told when it is next reached.';

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const counts = (link: ReviewLinkRow): boolean =>
  link.state === ReviewLinkState.Creating ||
  link.state === ReviewLinkState.Ready ||
  link.state === ReviewLinkState.Broken;

const settled = (link: ReviewLinkRow): boolean =>
  link.state === ReviewLinkState.Ended || link.state === ReviewLinkState.Failed;

function busy(): ConflictError {
  return new ConflictError('Busy: this Mac is disconnecting from its router. Share again after.');
}

function ended(): ConflictError {
  return new ConflictError('This link has ended.');
}

function capReached(): ConflictError {
  return new ConflictError(
    `${String(LINK_CAP)} review links are live on this Mac already. Revoke one, then share again.`,
  );
}

export function createReviewLinks(deps: ReviewLinksDeps): ReviewLinks {
  const { state, tunnel, apps, client, clock } = deps;
  const log = deps.logger;
  const settings = createRouterSettings(state);
  /** Each link's hold on the road while it has a generation to serve. */
  const holds = new Map<ReviewLinkId, () => void>();
  /** Each link's running job: one at a time. */
  const jobs = new Map<ReviewLinkId, Promise<void>>();
  /** Aborts a job's waits when its link ends. */
  const aborts = new Map<ReviewLinkId, AbortController>();
  /** Each link's ending and clean-up steps, one at a time in arrival order. */
  const chains = new Map<ReviewLinkId, Promise<void>>();
  /** `stopped` between `stop()` and `start()`; `over` once `stop()` ran, after which nothing starts. */
  const life = { stopped: true, over: false };
  /** Each link the router could not be told of: its failed tries and the earliest next one. */
  const owed = new Map<ReviewLinkId, { tries: number; next: number }>();
  /** Each link the router was not told a change of (a new secret, epoch or expiry): sent again each minute. */
  const pushOwed = new Set<ReviewLinkId>();
  /** How many End Alls have begun: a Create that sees it move while it waits stores its row Ended. */
  let revokeAlls = 0;
  let stopRunning: (() => void) | null = null;
  let tickTimer: Timer | null = null;
  let expiryTimer: Timer | null = null;
  let quotaRefresh: Promise<void> | null = null;

  /** A link as the builder sees it: one that is Ready while its app is not up says it is starting. */
  const dto = (link: ReviewLinkRow): ReviewLinkDto => {
    const said = toReviewLinkDto(state.db, link);
    return link.state === ReviewLinkState.Ready &&
      said.progress === null &&
      apps.serving(link.id, FIRST) === null
      ? { ...said, progress: ReviewLinkProgress.Starting }
      : said;
  };
  const row = (id: ReviewLinkId): ReviewLinkRow | null => getReviewLink(state.db, id);
  const first = (id: ReviewLinkId): ReviewGenerationRow | undefined =>
    listReviewGenerations(state.db, id).find((generation) => generation.number === FIRST);
  const isLive = (id: ReviewLinkId): boolean => first(id)?.state === ReviewGenerationState.Live;
  const halted = (): boolean => life.stopped;

  function serial<T>(id: ReviewLinkId, run: () => Promise<T>): Promise<T> {
    const before = chains.get(id) ?? Promise.resolve();
    const result = before.then(run);
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    chains.set(id, tail);
    void tail.then(() => {
      if (chains.get(id) === tail) chains.delete(id);
    });
    return result;
  }

  function hold(id: ReviewLinkId): void {
    if (!holds.has(id)) holds.set(id, tunnel.hold());
  }

  function letGo(id: ReviewLinkId): void {
    holds.get(id)?.();
    holds.delete(id);
  }

  /** `ms` on the clock, or less when `signal` aborts. */
  function pause(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (signal.aborted) {
        resolve();
        return;
      }
      const timer = clock.setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = (): void => {
        timer.cancel();
        resolve();
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** Ends each generation whose app has not been ended yet; safe to repeat. */
  async function endGenerations(id: ReviewLinkId): Promise<void> {
    await deps.crops.cancel(id);
    for (const generation of listReviewGenerations(state.db, id))
      if (generation.state !== ReviewGenerationState.Ended) await apps.end(id, generation.number);
  }

  const cleanedUp = (id: ReviewLinkId): boolean =>
    listReviewGenerations(state.db, id).every((g) => g.state === ReviewGenerationState.Ended);

  /**
   * `PUT /links/<label>` with `ended`, once the clean-up has run. A 404 (no such link) or 401 (its install
   * is gone) counts as told, as does no router: there is nothing left to tell. Other failures are tried
   * again, each wait twice the last.
   */
  async function tellEnded(id: ReviewLinkId): Promise<void> {
    const link = row(id);
    if (link?.routerToldAt !== null || !settled(link) || !cleanedUp(id)) return;
    const now = clock.now().getTime();
    const before = owed.get(id);
    if (before !== undefined && before.next > now) return;
    const current = settings.read();
    if (current !== null) {
      try {
        await client.putLink(current.address, current.install, link.label, { ended: true });
      } catch (error) {
        if (!routerForgot(error)) {
          const tries = (before?.tries ?? 0) + 1;
          const wait = Math.min(TICK_MS * 2 ** (tries - 1), TELL_BACKOFF_MAX_MS);
          owed.set(id, { tries, next: now + wait });
          log.warn(
            { linkId: id, err: error, tries },
            'the router was not told a review link ended; telling it later',
          );
          return;
        }
      }
    }
    owed.delete(id);
    state.write((ctx) => markReviewLinkRouterTold(ctx, id));
  }

  /** After the link left the table: its hold, its generations, then the router. */
  async function cleanUp(id: ReviewLinkId): Promise<void> {
    letGo(id);
    try {
      await endGenerations(id);
    } catch (error) {
      log.warn(
        { linkId: id, err: error },
        'a review link was not cleaned up; the tick tries again',
      );
      return;
    }
    await tellEnded(id);
  }

  /** Failed, and cleaned up at once: out of the table, the hold, the app, the router told. */
  function fail(id: ReviewLinkId, failure: string): Promise<void> {
    return serial(id, async () => {
      const wrote = state.write((ctx) => {
        if (!setReviewLinkState(ctx, id, { state: ReviewLinkState.Failed, failure })) return false;
        for (const generation of listReviewGenerations(ctx.tx, id))
          if (generation.state !== ReviewGenerationState.Ended)
            setReviewGeneration(ctx, id, generation.number, {
              state: ReviewGenerationState.Failed,
            });
        return true;
      });
      if (!wrote) return;
      log.info({ linkId: id }, 'a review link failed');
      await deps.crops.cancel(id);
      await tunnel.refresh();
      await cleanUp(id);
    });
  }

  /** Work nothing waits for: what it throws is logged, since an unhandled rejection ends the daemon. */
  function unwatched(id: ReviewLinkId, work: Promise<unknown>): void {
    work.catch((error: unknown) => {
      log.warn({ linkId: id, err: error }, 'a review link was not taken down');
    });
  }

  /**
   * After a link turned Broken and left the table: its hold goes, and its copy, which nothing runs again. The review
   * commit stays, for Start Over.
   */
  async function afterBreak(id: ReviewLinkId): Promise<void> {
    letGo(id);
    if (first(id)?.state === ReviewGenerationState.Ended) return;
    state.write((ctx) =>
      setReviewGeneration(ctx, id, FIRST, { state: ReviewGenerationState.Failed }),
    );
    await apps.clear(id, FIRST);
  }

  /**
   * Broken, for an app that was lost while it served (`live`) or that did not come up when started over. A loss that
   * is heard only after Start Over began is of the app that went, not the one being made.
   */
  function breakLink(id: ReviewLinkId, why: string, live: boolean): Promise<void> {
    return serial(id, async () => {
      if (row(id)?.state !== ReviewLinkState.Ready || isLive(id) !== live) return;
      state.write((ctx) => {
        if (setReviewLinkState(ctx, id, { state: ReviewLinkState.Broken, failure: why }))
          postBrokenNotice(ctx, id, why);
      });
      log.info({ linkId: id }, 'a review link broke');
      await deps.crops.cancel(id);
      await tunnel.refresh();
      await afterBreak(id);
    });
  }

  /** Revoke's and expiry's steps, inside the link's queue: Ended in one write, then out of the table. */
  async function endNow(id: ReviewLinkId): Promise<ReviewLinkRow> {
    const link = row(id);
    if (link === null) throw new NotFoundError('review link', id);
    if (link.state === ReviewLinkState.Ended) return link;
    const wasFailed = link.state === ReviewLinkState.Failed;
    const ended = state.write((ctx) => endReviewLink(ctx, id));
    aborts.get(id)?.abort();
    pushOwed.delete(id);
    if (wasFailed) return ended;
    await tunnel.refresh();
    void serial(id, () => cleanUp(id));
    return ended;
  }

  /** Revoke's and expiry's: the clean-up follows the answer. */
  function endOne(id: ReviewLinkId): Promise<ReviewLinkRow> {
    return serial(id, () => endNow(id));
  }

  /**
   * Whether `event` may let a page waiting on another page's turn go on: a turn ended, the pass moved on,
   * or the page left it.
   */
  function movesWait(event: DaemonEvent, passId: PassId, taskId: TaskId): boolean {
    if (event.type === EventType.TaskChanged)
      return event.entityId === taskId && event.data['leftPassId'] === passId;
    if (event.entityId !== passId) return false;
    if (event.type === EventType.PassChanged) return 'state' in event.data;
    return PASS_MOVES.has(event.type);
  }

  /** Resolves at the next event that may end the wait (`movesWait`), or when `signal` aborts. */
  function waitEnds(
    passId: PassId,
    taskId: TaskId,
  ): { next(signal: AbortSignal): Promise<void>; stop(): void } {
    let ended = false;
    let wake: (() => void) | null = null;
    const unsubscribe = deps.bus.subscribe((event) => {
      if (!movesWait(event, passId, taskId)) return;
      ended = true;
      wake?.();
    });
    return {
      next: (signal) =>
        new Promise<void>((resolve) => {
          if (ended || signal.aborted) {
            ended = false;
            resolve();
            return;
          }
          const done = (): void => {
            ended = false;
            wake = null;
            signal.removeEventListener('abort', done);
            resolve();
          };
          wake = done;
          signal.addEventListener('abort', done, { once: true });
        }),
      stop: unsubscribe,
    };
  }

  function failureOf(reason: string, tail: string): string {
    const kept = tail.trim().slice(-FAILURE_TAIL_CHARS);
    return kept === '' ? reason : `${reason}\n${kept}`;
  }

  /** A job's failure: a link never opened is Failed; one that was keeps its address, Broken, and can start over. */
  function giveUp(link: ReviewLinkRow, why: string): Promise<void> {
    return link.state === ReviewLinkState.Creating
      ? fail(link.id, why)
      : breakLink(link.id, why, false);
  }

  /**
   * The link's snapshot: the review commit its generation names, made once. Start Over uses the same one, since the
   * page may have left its pass, or the pass closed, by then. False when the link's job was over meanwhile.
   */
  async function snapshot(
    id: ReviewLinkId,
    working: () => ReviewLinkRow | null,
    signal: AbortSignal,
  ): Promise<boolean> {
    for (;;) {
      const link = working();
      if (link === null) return false;
      if ((first(id)?.reviewSha ?? null) !== null) return true;
      // Subscribed before the commit is made, so a turn that ends while it is made is not missed.
      const turns = waitEnds(link.passId, link.taskId);
      try {
        const made = await makeReviewCommit(deps.work, {
          linkId: id,
          generation: FIRST,
          taskId: link.taskId,
        });
        if (working() === null) return false;
        if (made.kind === 'none') {
          await giveUp(link, `Not shared: ${made.reason}.`);
          return false;
        }
        if (made.kind === 'waits') {
          await turns.next(signal);
          continue;
        }
        state.write((ctx) =>
          setReviewGeneration(ctx, id, FIRST, {
            reviewSha: made.sha,
            keptSha: made.keptSha,
            throughTurn: made.throughTurn,
          }),
        );
        return true;
      } finally {
        turns.stop();
      }
    }
  }

  /** Steps until the generation is Live and its app serves; false when the link's job was over meanwhile. */
  async function bringUp(
    id: ReviewLinkId,
    working: () => ReviewLinkRow | null,
    signal: AbortSignal,
  ): Promise<boolean> {
    // A daemon that stopped during the road check: the app is run again in the copy it had.
    const again = isLive(id);
    if (!again) {
      // What an earlier try left goes first, so the app starts in a copy of its own.
      await apps.clear(id, FIRST);
      if (!(await snapshot(id, working, signal))) return false;
      state.write((ctx) =>
        setReviewGeneration(ctx, id, FIRST, { state: ReviewGenerationState.Building }),
      );
    }
    const outcome = await apps.start(id, FIRST, again);
    const link = working();
    if (link === null) return false;
    if (!outcome.ok) {
      await giveUp(link, failureOf(outcome.reason, outcome.tail));
      return false;
    }
    if (again) return true;
    return state.write(
      (ctx) =>
        setReviewGeneration(ctx, id, FIRST, {
          state: ReviewGenerationState.Live,
          liveAt: ctx.now,
        }) &&
        setReviewLinkState(ctx, id, {
          state: link.state,
          failure: null,
          liveGeneration: FIRST,
        }),
    );
  }

  /** The road check: `POST /links/<label>/check` a second apart; null once it answers, else why not. */
  async function roadCheck(
    link: ReviewLinkRow,
    current: RouterSettingsValue,
    signal: AbortSignal,
  ): Promise<string | null> {
    const started = clock.now().getTime();
    const watch = createRoadWatch(started);
    let first = true;
    let last: RouterCheckAnswer | null = null;
    let lastError: string | null;
    for (;;) {
      let status: number | null = null;
      try {
        last = await client.checkLink(
          current.address,
          current.install,
          link.label,
          first && link.passwordSet,
        );
        // An answered call leaves no earlier call's error to report.
        lastError = null;
        if (last.ok) return null;
        status = last.status ?? null;
      } catch (error) {
        if (error instanceof RouterLinkGoneError) return 'The router no longer holds the link.';
        lastError = words(error);
      }
      first = false;
      const now = clock.now().getTime();
      if (watch.after(status, now) !== RoadWait.GoOn) {
        const waited = now - started;
        const road = tunnel.status();
        const got =
          lastError ?? (last?.status == null ? 'no answer' : `HTTP ${String(last.status)}`);
        return `The road check failed for ${String(Math.round(waited / 1000))} s (${got}); the tunnel is ${road.state}${road.refusal === null ? '' : `: ${road.refusal}`}.`;
      }
      await pause(PROBE_GAP_MS, signal);
      if (signal.aborted || life.stopped) return null;
    }
  }

  /**
   * The job: the review commit, the app, Live, the hold, the router told, the road check, Ready. A link starting over
   * is Ready throughout, and is done once its app serves: its road was checked when it was made.
   */
  async function job(id: ReviewLinkId, signal: AbortSignal): Promise<void> {
    const working = (): ReviewLinkRow | null => {
      if (life.stopped || signal.aborted) return null;
      const link = row(id);
      return link?.state === ReviewLinkState.Creating || link?.state === ReviewLinkState.Ready
        ? link
        : null;
    };
    if (!(await bringUp(id, working, signal))) return;
    hold(id);
    await tunnel.refresh();
    let link = working();
    if (link?.state !== ReviewLinkState.Creating) {
      deps.crops.wake();
      return;
    }
    const current = settings.read();
    if (current === null) {
      await fail(id, 'This Mac is no longer connected to a review router.');
      return;
    }
    try {
      await client.putLink(current.address, current.install, link.label, { generation: FIRST });
    } catch (error) {
      if (working() !== null) await fail(id, `The router didn't take the link: ${words(error)}`);
      return;
    }
    link = working();
    if (link === null) return;
    const failure = await roadCheck(link, current, signal);
    if (working() === null) return;
    if (failure !== null) {
      await fail(id, failure);
      return;
    }
    state.write((ctx) =>
      setReviewLinkState(ctx, id, { state: ReviewLinkState.Ready, failure: null }),
    );
    log.info({ linkId: id }, 'a review link is ready');
    // Notes sent while it was Checking wait Pending until it serves.
    deps.crops.wake();
  }

  function startJob(id: ReviewLinkId): void {
    if (jobs.has(id) || life.stopped) return;
    const abort = new AbortController();
    aborts.set(id, abort);
    const run = job(id, abort.signal)
      .catch(async (error: unknown) => {
        log.warn({ linkId: id, err: error }, 'a review link could not be brought up');
        const link = row(id);
        if (!life.stopped && !abort.signal.aborted && link !== null)
          await giveUp(link, `Not shared: ${words(error)}`);
      })
      .catch((error: unknown) => {
        log.warn({ linkId: id, err: error }, 'a review link was not taken down');
      })
      .finally(() => {
        jobs.delete(id);
        if (aborts.get(id) === abort) aborts.delete(id);
      });
    jobs.set(id, run);
  }

  /**
   * After the daemon's start: a Ready link's app is run again in its copy, with what its reviewers did. The link is
   * out of the table until then, and waits as long as memory makes it.
   */
  async function wakeApp(id: ReviewLinkId): Promise<void> {
    const back = await apps.start(id, FIRST, true);
    if (life.stopped || (!back.ok && back.stopped === true)) return;
    if (!back.ok) {
      await breakLink(id, failureOf(back.reason, back.tail), true);
      return;
    }
    state.write((ctx) => {
      reviewLinkMoved(ctx, id);
    });
    await tunnel.refresh();
    deps.crops.wake();
  }

  function armExpiry(): void {
    expiryTimer?.cancel();
    expiryTimer = null;
    if (life.stopped) return;
    // A link already past its expiry is being ended by the tick that saw it; only later ones are waited for.
    const now = clock.now().getTime();
    const next = Math.min(
      ...listUnendedReviewLinks(state.db)
        .map((l) => Date.parse(l.expiresAt))
        .filter((at) => at > now),
    );
    if (!Number.isFinite(next)) return;
    // A link lasts up to 30 days, past the longest delay a timer takes.
    expiryTimer = timerAt(clock, new Date(next), () => {
      expiryTimer = null;
      tick();
    });
  }

  function tick(): void {
    if (life.stopped) return;
    const now = clock.now();
    const unended = listUnendedReviewLinks(state.db);
    for (const link of unended)
      if (Date.parse(link.expiresAt) <= now.getTime())
        void endOne(link.id).catch((error: unknown) => {
          log.warn({ linkId: link.id, err: error }, 'an expired review link was not ended');
        });
    // One refresh at a time: its source begins the new day's count, so another meanwhile would add nothing.
    if (
      quotaRefresh === null &&
      unended.some((l) => linkServes(l) && Date.parse(l.quotaFrom) < dayStart(now))
    )
      quotaRefresh = tunnel.refresh().finally(() => {
        quotaRefresh = null;
      });
    for (const link of listReviewLinks(state.db, null)) {
      if (!settled(link) || chains.has(link.id)) continue;
      if (cleanedUp(link.id) && link.routerToldAt !== null) continue;
      void serial(link.id, async () => {
        const again = row(link.id);
        if (again === null || !settled(again)) return;
        letGo(link.id);
        await endGenerations(link.id);
        await tellEnded(link.id);
      }).catch((error: unknown) => {
        log.warn({ linkId: link.id, err: error }, 'an ended review link was not cleaned up');
      });
    }
    if (pushOwed.size > 0) void resend([...pushOwed]);
    armExpiry();
  }

  function scheduleTick(): void {
    tickTimer = clock.setTimeout(() => {
      tickTimer = null;
      tick();
      if (!life.stopped) scheduleTick();
    }, TICK_MS);
  }

  apps.onLost((linkId, generation, why) => {
    const link = row(linkId);
    if (link?.liveGeneration !== generation) return;
    if (link.state === ReviewLinkState.Ready) unwatched(linkId, breakLink(linkId, why, true));
    else if (link.state === ReviewLinkState.Creating) unwatched(linkId, fail(linkId, why));
  });

  deps.door.onUsed((used) => {
    const link = getReviewLinkByLabel(state.db, used.label);
    // The door may write the time as it first saw it: the same instant in other words.
    if (link === null || Date.parse(used.quotaFrom) !== Date.parse(link.quotaFrom)) return;
    state.write((ctx) => setReviewLinkBytesRun(ctx, link.id, link.quotaFrom, used.bytes));
  });

  /** The labels of the table the door was last given: it counts one that leaves and comes back from zero. */
  let inTable: ReadonlySet<ReviewLabel> = new Set();
  tunnel.serve((doorStarted) => {
    const broken: ReviewLinkId[] = [];
    const entries = doorLinks(state, apps.serving, clock.now(), doorStarted, inTable, (id) =>
      broken.push(id),
    );
    inTable = new Set(entries.map(({ label }) => label));
    // A link the source just made Broken lets go of the road and its app, outside the tunnel's own step.
    queueMicrotask(() => {
      for (const id of broken) {
        unwatched(
          id,
          serial(id, () => afterBreak(id)),
        );
      }
    });
    return entries;
  });

  /**
   * Create's refusals, in their order, for the dialog and Create both: the first one that holds, else the
   * connection, project and pass a link may be made with.
   */
  function judge(
    taskId: TaskId,
  ):
    | { refusal: { code: ShareRefusalCode; words: string } }
    | { current: RouterSettingsValue; project: ProjectDto; passId: PassId } {
    const refuse = (code: ShareRefusalCode, words: string) => ({ refusal: { code, words } });
    if (deps.disconnecting()) return refuse(ShareRefusalCode.Busy, busy().message);
    const current = settings.read();
    if (current === null)
      return refuse(
        ShareRefusalCode.NoRouter,
        'Connect this Mac to a review router first, in Settings › Remote Access.',
      );
    const unsandboxed = deps.sandboxRefusal();
    if (unsandboxed !== null) return refuse(ShareRefusalCode.NoSandbox, unsandboxed);
    const task = getTask(state.db, taskId);
    const pass = passHoldingTask(state.db, task);
    if (pass?.state !== PassState.Open || task.workstreamId === null)
      return refuse(
        ShareRefusalCode.NotInPass,
        `${task.title} isn't a page of an open pass. Start a pass with it to share it.`,
      );
    const project = getProject(state.db, task.projectId);
    if (copyStartCommand(project) === null)
      return refuse(
        ShareRefusalCode.NoApp,
        `10db doesn't know how to start ${project.name} in a copy yet. Set it up in the UI Workbench, then share again.`,
      );
    if (!project.sandboxLoopback)
      return refuse(
        ShareRefusalCode.NoLoopback,
        `${project.name} doesn't allow loopback, which its app needs to run in a copy. Turn on Allow loopback in its settings.`,
      );
    const free = deps.freeBytes();
    if (free !== null && free < SHARE_DISK_FLOOR_BYTES)
      return refuse(
        ShareRefusalCode.Disk,
        `This Mac has ${(free / 1e9).toFixed(1)} GB free, under the ${(SHARE_DISK_FLOOR_BYTES / 1e9).toFixed(1)} GB a shared copy needs. Free some space, then share again.`,
      );
    if (listUnendedReviewLinks(state.db).filter(counts).length >= LINK_CAP)
      return refuse(ShareRefusalCode.ThreeLinks, capReached().message);
    return { current, project, passId: pass.id };
  }

  function refusals(body: CreateReviewLinkBody): {
    current: RouterSettingsValue;
    project: ProjectDto;
    passId: PassId;
  } {
    const judged = judge(body.taskId);
    if ('refusal' in judged) throw new ConflictError(judged.refusal.words);
    if (body.stakeholderId !== null) {
      try {
        getPerson(state.db, body.stakeholderId);
      } catch (error) {
        if (!(error instanceof NotFoundError)) throw error;
        throw new DomainError(
          'not_found',
          "That stakeholder isn't on your team any more. Pick another, or share without one.",
        );
      }
    }
    return judged;
  }

  /** The link a change may be made to, inside its queue: it exists, has not ended, and no Disconnect runs. */
  function changeable(id: ReviewLinkId): ReviewLinkRow {
    if (deps.disconnecting()) throw busy();
    const link = row(id);
    if (link === null) throw new NotFoundError('review link', id);
    if (settled(link)) throw ended();
    return link;
  }

  /**
   * `PUT /links/<label>` with `body`, inside the link's queue. A router that can't be reached leaves the link
   * owed and throws; one that has forgotten the link ends it on the Mac.
   */
  async function push(id: ReviewLinkId, body: Omit<PutLinkBody, 'v'>): Promise<void> {
    const current = settings.read();
    const link = row(id);
    if (current === null || link === null) {
      pushOwed.add(id);
      throw new RouterUnreachableError(OWED_WORDS);
    }
    try {
      await client.putLink(current.address, current.install, link.label, body);
      pushOwed.delete(id);
    } catch (error) {
      if (routerForgot(error)) {
        await endNow(id);
        throw new ConflictError('The router no longer holds this link, so it has ended.');
      }
      pushOwed.add(id);
      if (error instanceof RouterRefusedError) throw error;
      throw new RouterUnreachableError(OWED_WORDS);
    }
  }

  /**
   * One change to a link, one at a time in its queue: the write (null changes nothing and calls nothing),
   * the door's table, then the router.
   */
  function change(
    id: ReviewLinkId,
    write: (ctx: WriteContext, link: ReviewLinkRow) => ReviewLinkRow | null,
    tell: (link: ReviewLinkRow) => Omit<PutLinkBody, 'v'>,
  ): Promise<ReviewLinkDto> {
    return serial(id, async () => {
      const before = changeable(id);
      const changed = state.write((ctx) => {
        const fresh = getReviewLink(ctx.tx, id);
        // A link past its expiry is the tick's to end: a change in the gap must not bring it back.
        if (
          fresh === null ||
          settled(fresh) ||
          Date.parse(fresh.expiresAt) <= clock.now().getTime()
        )
          throw ended();
        return write(ctx, fresh);
      });
      if (changed === null) return dto(before);
      armExpiry();
      await tunnel.refresh();
      await push(id, tell(changed));
      return dto(changed);
    });
  }

  /** Tells the router each link's secret, epoch and expiry; the ones it can't be told stay owed. */
  async function resend(ids: readonly ReviewLinkId[]): Promise<void> {
    await Promise.all(
      ids.map((id) =>
        serial(id, async () => {
          const link = row(id);
          if (link === null || !counts(link)) {
            pushOwed.delete(id);
            return;
          }
          await push(id, {
            epoch: link.epoch,
            secretHash: link.secretHash,
            expiresAt: link.expiresAt,
          });
        }).catch((error: unknown) => {
          log.warn({ linkId: id, err: error }, 'a review link was not sent to the router again');
        }),
      ),
    );
  }

  function resendAll(): Promise<void> {
    if (settings.read() === null) return Promise.resolve();
    return resend(
      listUnendedReviewLinks(state.db)
        .filter(counts)
        .map((l) => l.id),
    );
  }

  /** A link the router made that the Mac won't keep: the router is told it ended, if it can be. */
  async function abandon(current: RouterSettingsValue, label: ReviewLabel): Promise<void> {
    await client
      .putLink(current.address, current.install, label, { ended: true })
      .catch((error: unknown) => {
        log.warn({ err: error }, 'the router was not told of a review link the Mac refused');
      });
  }

  function sameInstall(install: ReviewInstallId, current: RouterSettingsValue | null): boolean {
    return current !== null && current.install === install;
  }

  return {
    async create(body) {
      const { current, project, passId } = refusals(body);
      const began = revokeAlls;
      const secret = newLinkSecret();
      const password = body.password === null ? null : await hashLinkPassword(body.password);
      const expiresAt = new Date(clock.now().getTime() + EXPIRY_MS[body.expiresIn]).toISOString();
      const made = await client.createLink(current.address, current.install, {
        secretHash: secret.hash,
        password,
        expiresAt,
        names: { builder: 'The builder', reviewer: body.name },
      });
      // The router's answer is used only once it is this install's, under this install's domain.
      const label = ReviewLabel.safeParse(made.label);
      if (
        !label.success ||
        !label.data.startsWith(current.install) ||
        made.hostname !== `${label.data}.${current.domain}`
      ) {
        if (label.success) await abandon(current, label.data);
        throw new UpstreamError("The router answered with a link that isn't this Mac's.");
      }
      const url = `${reviewShellOrigin(current.address, made.hostname)}/${reviewFragment(secret.secret)}`;
      let stored: ReviewLinkRow;
      try {
        stored = state.write((ctx) => {
          if (deps.disconnecting()) throw busy();
          if (!sameInstall(current.install, settings.read()))
            throw new ConflictError(
              'This Mac left its review router meanwhile. Connect, then share again.',
            );
          if (listUnendedReviewLinks(ctx.tx).filter(counts).length >= LINK_CAP) throw capReached();
          const inserted = insertReviewLink(ctx, {
            projectId: project.id,
            passId,
            taskId: body.taskId,
            route: body.route,
            name: body.name,
            stakeholderId: body.stakeholderId,
            label: label.data,
            hostname: made.hostname,
            secretHash: secret.hash,
            passwordSet: password !== null,
            commands: { browserHosts: [...project.guestBrowserHosts] },
            adapter: project.guestAdapter,
            expiresAt,
            url,
          });
          // An End All that began while the router was answering could not see this row: it ends here.
          return revokeAlls === began ? inserted.link : endReviewLink(ctx, inserted.link.id);
        });
      } catch (error) {
        await abandon(current, label.data);
        throw error;
      }
      if (stored.state === ReviewLinkState.Ended) {
        log.info({ linkId: stored.id }, 'a review link was ended as it was made');
        await abandon(current, label.data);
        return { link: dto(stored), url };
      }
      log.info({ linkId: stored.id, projectId: project.id }, 'a review link was made');
      startJob(stored.id);
      armExpiry();
      return {
        link: dto(stored),
        url,
      };
    },
    list(projectId) {
      return listReviewLinks(state.db, projectId).map((link) => dto(link));
    },
    get(id) {
      const link = row(id);
      if (link === null) throw new NotFoundError('review link', id);
      return dto(link);
    },
    notes(id) {
      const link = row(id);
      if (link === null) throw new NotFoundError('review link', id);
      return listReviewNotes(state.db, id)
        .map((note) => toReviewNoteDto(note, link.route))
        .sort((a, b) => Number(a.closed) - Number(b.closed));
    },
    notesSent(id, body) {
      return state.write((ctx) => {
        const link = getReviewLink(ctx.tx, id);
        if (link === null) throw new NotFoundError('review link', id);
        closeReviewNotes(ctx, id, body.noteIds);
        settleFeedbackCard(ctx, link, "Sent to the page's agent");
        return dto(link);
      });
    },
    async revoke(id) {
      return dto(await endOne(id));
    },
    shareCheck(taskId) {
      const judged = judge(taskId);
      // The last available slot may itself be building. The cap only refuses a new share.
      const task = getTask(state.db, taskId);
      const passId = passHoldingTask(state.db, task)?.id;
      const building = listReviewLinks(state.db, task.projectId)
        .filter(
          (link) =>
            link.taskId === taskId &&
            link.passId === passId &&
            link.state === ReviewLinkState.Creating,
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      return {
        refusal: 'refusal' in judged ? judged.refusal : null,
        building: building?.id ?? null,
      };
    },
    url(id) {
      const link = row(id);
      if (link === null) throw new NotFoundError('review link', id);
      if (settled(link) || link.url === null) throw ended();
      // Normalize a stored pre-upgrade address on copy. This neither replaces it nor rotates sessions.
      const url = new URL(link.url);
      url.hash = reviewFragment(readReviewFragment(url.hash));
      return { url: url.href };
    },
    newLink(id) {
      return change(
        id,
        (ctx, link) => {
          const current = settings.read();
          if (current === null)
            throw new ConflictError('This Mac is not connected to a review router.');
          const secret = newLinkSecret();
          return setReviewLinkSecret(ctx, id, {
            secretHash: secret.hash,
            epoch: link.epoch + 1,
            url: `${reviewShellOrigin(current.address, link.hostname)}/${reviewFragment(secret.secret)}`,
          });
        },
        (link) => ({ epoch: link.epoch, secretHash: link.secretHash }),
      );
    },
    endSessions(id) {
      return change(
        id,
        (ctx, link) => setReviewLinkEpoch(ctx, id, link.epoch + 1),
        (link) => ({ epoch: link.epoch }),
      );
    },
    startOver(id) {
      return serial(id, async () => {
        const link = changeable(id);
        if (Date.parse(link.expiresAt) <= clock.now().getTime()) throw ended();
        if (link.state === ReviewLinkState.Creating)
          throw new ConflictError('This link is still being made.');
        if (link.state === ReviewLinkState.Ready && !isLive(id)) return dto(link);
        // Not Live from here: the copy is never taken back, whatever stops this part way.
        state.write((ctx) => {
          setReviewLinkState(ctx, id, { state: ReviewLinkState.Ready, failure: null });
          setReviewGeneration(ctx, id, FIRST, {
            state: ReviewGenerationState.Queued,
            builtAt: null,
            liveAt: null,
          });
        });
        await deps.crops.cancel(id);
        await tunnel.refresh();
        // The job that broke the link may be a step from its end, and a link runs one at a time. What a job does after
        // that, or after its Live write, takes no turn in this queue, or this would wait for itself.
        await jobs.get(id);
        startJob(id);
        return dto(row(id) ?? link);
      });
    },
    extend(id) {
      return change(
        id,
        (ctx, link) => {
          const expiresAt = extendedExpiry(link, clock.now());
          return Date.parse(expiresAt) === Date.parse(link.expiresAt)
            ? null
            : setReviewLinkExpiry(ctx, id, expiresAt);
        },
        (link) => ({ expiresAt: link.expiresAt }),
      );
    },
    async revokeAll() {
      if (deps.disconnecting()) throw busy();
      revokeAlls += 1;
      const rows: ReviewLinkRow[] = [];
      const errors: unknown[] = [];
      for (const link of listUnendedReviewLinks(state.db)) {
        try {
          rows.push(await endOne(link.id));
        } catch (error) {
          errors.push(error);
          log.warn({ linkId: link.id, err: error }, 'a review link was not ended by End All');
        }
      }
      if (errors.length > 0) throw errors[0];
      return rows.map((link) => dto(link));
    },
    async endAll() {
      const ended = state.write((ctx) =>
        listUnendedReviewLinks(ctx.tx).map((link) => endReviewLink(ctx, link.id).id),
      );
      for (const id of ended) aborts.get(id)?.abort();
      await tunnel.refresh();
      for (const id of ended) letGo(id);
      await Promise.all(
        ended.map((id) =>
          serial(id, () => endGenerations(id)).catch((error: unknown) => {
            log.warn({ linkId: id, err: error }, 'a review link was not cleaned up at disconnect');
          }),
        ),
      );
      // The router is going: nothing is owed to it. A row whose clean-up failed stays untold, so the tick
      // cleans it up again before retention may delete it.
      state.write((ctx) => {
        for (const link of listReviewLinks(ctx.tx, null))
          if (link.routerToldAt === null && settled(link) && cleanedUp(link.id)) {
            owed.delete(link.id);
            markReviewLinkRouterTold(ctx, link.id);
          }
      });
    },
    async start() {
      if (life.over) return;
      life.stopped = false;
      stopRunning = tunnel.onRunning(() => {
        if (!life.stopped) void resendAll();
      });
      for (const link of listUnendedReviewLinks(state.db)) if (linkServes(link)) hold(link.id);
      await tunnel.refresh();
      // `stop()` may have run during the refresh.
      if (halted()) return;
      for (const link of listUnendedReviewLinks(state.db))
        if (link.state === ReviewLinkState.Creating) startJob(link.id);
        else if (link.state === ReviewLinkState.Ready) {
          if (!isLive(link.id)) startJob(link.id);
          else
            void wakeApp(link.id).catch((error: unknown) => {
              log.warn({ linkId: link.id, err: error }, 'a review link’s app was not woken');
            });
        }
      tick();
      scheduleTick();
      void resendAll();
    },
    stop() {
      life.stopped = true;
      life.over = true;
      stopRunning?.();
      stopRunning = null;
      tickTimer?.cancel();
      tickTimer = null;
      expiryTimer?.cancel();
      expiryTimer = null;
      for (const abort of aborts.values()) abort.abort();
      return Promise.resolve();
    },
  };
}
