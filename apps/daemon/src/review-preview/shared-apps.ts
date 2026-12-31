import { realpath } from 'node:fs/promises';
import {
  AppPhase,
  AppTargetKind,
  HoldFor,
  ReviewGenerationState,
  reviewShellOrigin,
  verdictSentence,
  VerifyThrough,
  type AppTarget,
  type AppUrl,
  type ReviewLinkId,
  errorText,
} from '@10db/contracts';
import {
  getProject,
  getReviewLink,
  listReviewGenerations,
  reviewLinkMoved,
  setReviewGeneration,
  type ReviewGenerationPatch,
  type ReviewGenerationRow,
  type ReviewLinkRow,
} from '@10db/db';
import {
  holdsPort,
  NOT_STARTED,
  type AppLease,
  type AppRuntime,
  type PortHeldReaders,
} from '../app-runtime';
import { pause, type Clock, type Timer } from '../clock';
import type { StateStore } from '../events';
import type { Git } from '../git';
import type { Logger } from '../log';
import type { GuestPageCheck } from '../pictures';
import { restartsLeft } from '../preview';
import { reviewRef } from './review-commit';
import {
  cookieOf,
  loopbackAt,
  selectedRouteHealth,
  sessionCookies,
  type AppAt,
} from './route-check';

// The app behind each review link: the project's own app, run by the app runtime in a copy at the link's review
// commit. This module holds it, proves that what listens on its port is that app, watches it, and starts it again
// when it stops. The door and the note pictures ask `serving` where it is, so an app that is not held and proved
// now has no address at all: nothing that was true of an earlier run, or an earlier daemon, is ever forwarded to.

/** Where a shared app answers now, and what signs a reviewer in to it. */
export interface ServedApp extends AppAt {
  readonly appUrl: AppUrl;
  readonly cookies: readonly string[];
  /** The real path of the copy it runs in. */
  readonly folder: string;
}

export type SharedOutcome =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly tail: string;
      /** Set when `clear`, `end` or `stop` cut it short, which is no failure of the app. */
      readonly stopped?: true;
    };

export interface SharedApps {
  /**
   * Brings the generation's app up, waiting for memory when there is no room. A first start also loads the link's
   * page as the reviewer will, and fails at the first thing wrong. With `again`, a copy that has served before is
   * run where it is, and a failed try is tried again within the restart budget. A start under way is joined.
   */
  start(linkId: ReviewLinkId, generation: number, again: boolean): Promise<SharedOutcome>;
  /** Where the app answers, while it is held and its port is proved to be its own. */
  readonly serving: (linkId: ReviewLinkId, generation: number) => ServedApp | null;
  /** Why the app has not started yet, while it waits for memory; null otherwise. */
  readonly waiting: (linkId: ReviewLinkId, generation: number) => string | null;
  /**
   * Stops the app and removes its copy with everything done in it; the review commit stays. A copy that can't be
   * removed is logged and left to the daemon's next start: it is never run again, and holds nothing up.
   */
  clear(linkId: ReviewLinkId, generation: number): Promise<void>;
  /** As `clear`, and the review commit goes and the generation is Ended. Throws for a copy that stays. Safe to repeat. */
  end(linkId: ReviewLinkId, generation: number): Promise<void>;
  /** An app that had served is gone past its restart budget. */
  onLost(listener: (linkId: ReviewLinkId, generation: number, why: string) => void): () => void;
  /** Aborts every start and watch. The apps are the runtime's to stop, once the door has closed. */
  stop(): Promise<void>;
}

/**
 * Create's disk floor: twice one copy with its install, which measured about 1.5 GB by `du` on 10db's own UI (an
 * upper bound: APFS clones `node_modules` from pnpm's store), rounded up.
 * @public
 */
export const SHARE_DISK_FLOOR_BYTES = 3 * 1024 ** 3;

/** How often a serving app's port is looked at. */
const WATCH_EVERY_MS = 10_000;
/** The pause before each try to start an app again: the last leaves Docker time to come up after a login. */
const AGAIN_AFTER_MS = [2_000, 30_000, 120_000] as const;

const NOT_ITS_OWN =
  "What answers at the app's address could not be proved to be the app this link started.";

export interface SharedAppsDeps {
  readonly state: StateStore;
  readonly runtime: Pick<AppRuntime, 'hold' | 'untilRoom' | 'stop' | 'retire'>;
  readonly git: Pick<Git, 'deleteKeptRef'>;
  readonly checkPage: GuestPageCheck;
  readonly ports: PortHeldReaders;
  /** Resolves once the door has a table made after the change: an app that left it is out of reach. */
  readonly doorFollows: () => Promise<void>;
  /** The connected router's address, which gives the review page's origin; null when unconnected. */
  readonly routerAddress: () => string | null;
  readonly clock: Clock;
  readonly logger: Logger;
}

type ShareTarget = Extract<AppTarget, { kind: 'share' }>;
type Failure = Extract<SharedOutcome, { ok: false }>;
type Step<T> = { readonly ok: true; readonly value: T } | Failure;

interface Share {
  readonly linkId: ReviewLinkId;
  readonly number: number;
  /** Aborted by `clear`, `end` and `stop`. */
  abort: AbortController;
  /** The start or restart under way: one at a time. */
  run: Promise<SharedOutcome> | null;
  lease: AppLease | null;
  served: ServedApp | null;
  watch: Timer | null;
  /** Why it waits for memory; null while it does not. */
  waits: string | null;
  /** When its app stopped or failed to start, epoch ms. */
  exits: number[];
  clearing: Promise<void> | null;
  ending: Promise<void> | null;
}

const failed = (reason: string, tail = ''): Failure => ({ ok: false, reason, tail });
const STOPPED: Failure = {
  ok: false,
  reason: 'The shared app was stopped.',
  tail: '',
  stopped: true,
};

const keyOf = (linkId: ReviewLinkId, number: number): string => `${linkId}/${String(number)}`;

export function createSharedApps(deps: SharedAppsDeps): SharedApps {
  const { runtime, clock } = deps;
  const log = deps.logger;
  const shares = new Map<string, Share>();
  const listeners = new Set<(linkId: ReviewLinkId, generation: number, why: string) => void>();
  const life = { stopping: false };
  const over = (signal: AbortSignal): boolean => life.stopping || signal.aborted;

  function shareOf(linkId: ReviewLinkId, number: number): Share {
    const key = keyOf(linkId, number);
    const known = shares.get(key);
    if (known !== undefined) return known;
    const made: Share = {
      linkId,
      number,
      abort: new AbortController(),
      run: null,
      lease: null,
      served: null,
      watch: null,
      waits: null,
      exits: [],
      clearing: null,
      ending: null,
    };
    shares.set(key, made);
    return made;
  }

  const rowOf = (share: Share): ReviewGenerationRow | undefined =>
    listReviewGenerations(deps.state.db, share.linkId).find((row) => row.number === share.number);

  /** The share's link, and what the runtime knows its app by; null before its review commit is made. */
  function placeOf(share: Share): { link: ReviewLinkRow; target: ShareTarget } | null {
    const link = getReviewLink(deps.state.db, share.linkId);
    const sha = rowOf(share)?.reviewSha ?? null;
    if (link === null || sha === null) return null;
    return {
      link,
      target: {
        kind: AppTargetKind.Share,
        projectId: link.projectId,
        linkId: link.id,
        generation: share.number,
        sha,
      },
    };
  }

  function write(share: Share, patch: ReviewGenerationPatch): void {
    deps.state.write((ctx) => setReviewGeneration(ctx, share.linkId, share.number, patch));
  }

  /** The app left its address or has one again: the door follows, and the builder's window shows it. */
  async function moved(share: Share): Promise<void> {
    deps.state.write((ctx) => {
      reviewLinkMoved(ctx, share.linkId);
    });
    await deps.doorFollows();
  }

  /** Whether the app has its port. One that can't be read counts against the app, so a no is asked once more. */
  const hasPort = async (lease: AppLease): Promise<boolean> =>
    (await holdsPort(lease, deps.ports)) || (await holdsPort(lease, deps.ports));

  /** What the door may be told of a held app: its port proved, its address found, its sign-in carried over. */
  async function served(lease: AppLease): Promise<Step<ServedApp>> {
    if (lease.verdict.failed !== null)
      return failed(verdictSentence(lease.verdict), lease.verdict.tail);
    if (!(await hasPort(lease))) return failed(NOT_ITS_OWN);
    const url = new URL(lease.appUrl);
    const port = Number(url.port);
    const address = await loopbackAt(port);
    if (address === null) return failed(`Nothing answered on this Mac at ${lease.appUrl}.`);
    const cookies = sessionCookies(lease.session, lease.appUrl);
    if (!cookies.ok) return failed(cookies.why);
    return {
      ok: true,
      value: {
        appUrl: lease.appUrl,
        address,
        port,
        host: url.host,
        cookies: cookies.cookies,
        folder: await realpath(lease.copy.folder),
      },
    };
  }

  /** Why the link's page can't be shown to a reviewer; null when it can. */
  async function pageProblem(
    link: ReviewLinkRow,
    app: ServedApp,
    signal: AbortSignal,
  ): Promise<string | null> {
    const router = deps.routerAddress();
    const page = await selectedRouteHealth({
      at: app,
      route: link.route,
      cookies: app.cookies,
      framingApp: link.adapter.framing === 'app',
      shellOrigin:
        router === null ? `https://${link.hostname}` : reviewShellOrigin(router, link.hostname),
      signal,
    });
    if (!page.ok) return page.why;
    const problem = await deps.checkPage({
      appUrl: app.appUrl,
      route: link.route,
      readySelector: getProject(deps.state.db, link.projectId).readySelector,
      cookies: app.cookies.flatMap((value) => cookieOf(value) ?? []),
      signal,
    });
    return problem === null ? null : `The page ${link.route} ${problem}.`;
  }

  /** One try: the app held, proved, and on a first start its page loaded. A failed one leaves nothing running. */
  async function tryOnce(
    share: Share,
    signal: AbortSignal,
    again: boolean,
  ): Promise<SharedOutcome> {
    const place = placeOf(share);
    if (place === null) return failed('The link is gone.');
    const { link, target } = place;
    const hold = () =>
      runtime.hold(
        target,
        {
          through: VerifyThrough.App,
          holdFor: HoldFor.Work,
          forRun: null,
          onPhase: (phase) => {
            // From here the copy is made, and what is left is the app coming up.
            if (phase === AppPhase.Start && !again) write(share, { builtAt: deps.state.now() });
          },
        },
        signal,
      );
    const waits = (why: string | null): void => {
      if (share.waits === why) return;
      share.waits = why;
      deps.state.write((ctx) => {
        reviewLinkMoved(ctx, share.linkId);
      });
    };
    let held = await hold();
    try {
      while (!held.ok && held.noRoom === true && !over(signal)) {
        waits(held.problem.replace(NOT_STARTED, ''));
        // What its last run left up is stopped too: a share that waits for memory holds none.
        await runtime.stop(target);
        if (!(await runtime.untilRoom(target, null, signal))) return STOPPED;
        held = await hold();
      }
    } finally {
      waits(null);
    }
    if (!held.ok) return over(signal) ? STOPPED : failed(held.problem, held.output);
    const { lease } = held;
    const giveUp = async (failure: Failure): Promise<Failure> => {
      lease.release();
      if (over(signal)) return STOPPED;
      await runtime.stop(target);
      return failure;
    };
    try {
      const found = await served(lease);
      if (!found.ok || over(signal)) return await giveUp(found.ok ? STOPPED : found);
      const problem = again ? null : await pageProblem(link, found.value, signal);
      if (problem !== null || over(signal))
        return await giveUp(problem === null ? STOPPED : failed(problem));
      share.lease = lease;
      share.served = found.value;
    } catch (error) {
      return await giveUp(failed(errorText(error)));
    }
    watch(share, lease);
    return { ok: true };
  }

  /** Tries until the app serves, or, once the budget is spent, answers with the last try's failure. */
  async function tries(share: Share, signal: AbortSignal, again: boolean): Promise<SharedOutcome> {
    for (let tried = 0; ; tried += 1) {
      const outcome = await tryOnce(share, signal, again).catch((error: unknown): SharedOutcome =>
        over(signal) ? STOPPED : failed(errorText(error)),
      );
      if (outcome.ok || outcome.stopped === true || !again) return outcome;
      log.warn(
        { linkId: share.linkId, generation: share.number, why: outcome.reason },
        'a shared app did not start again',
      );
      if (!mayTryAgain(share)) return outcome;
      await pause(clock, AGAIN_AFTER_MS[Math.min(tried, AGAIN_AFTER_MS.length - 1)] ?? 0, signal);
      if (over(signal)) return STOPPED;
    }
  }

  /** Counts one stop or failed start; whether the budget lets the app be started again. */
  function mayTryAgain(share: Share): boolean {
    const now = clock.now().getTime();
    share.exits = [...share.exits, now].slice(-10);
    return restartsLeft(share.exits, now);
  }

  function endWatch(share: Share): void {
    share.watch?.cancel();
    share.watch = null;
  }

  function watch(share: Share, lease: AppLease): void {
    endWatch(share);
    share.watch = clock.setTimeout(() => {
      share.watch = null;
      void look(share, lease).catch((error: unknown) => {
        log.error(
          { linkId: share.linkId, err: errorText(error) },
          'a shared app was not looked at',
        );
      });
    }, WATCH_EVERY_MS);
  }

  async function look(share: Share, lease: AppLease): Promise<void> {
    const { signal } = share.abort;
    const own = await hasPort(lease);
    if (over(signal) || share.lease !== lease) return;
    if (own) {
      watch(share, lease);
      return;
    }
    log.warn({ linkId: share.linkId, generation: share.number }, 'a shared app lost its port');
    share.served = null;
    share.lease = null;
    const run = (async (): Promise<SharedOutcome> => {
      try {
        // Out of the door before anything else may take the port.
        await moved(share);
      } finally {
        lease.release();
      }
      if (!mayTryAgain(share)) return failed('The app stopped 4 times in 10 minutes.');
      const outcome = await tries(share, signal, true);
      if (outcome.ok) await moved(share);
      return outcome;
    })();
    const outcome = await track(share, run).catch((error: unknown) => failed(errorText(error)));
    if (!outcome.ok && outcome.stopped !== true) lost(share, outcome.reason);
  }

  function track(share: Share, run: Promise<SharedOutcome>): Promise<SharedOutcome> {
    const tracked = run.finally(() => {
      if (share.run === tracked) share.run = null;
    });
    share.run = tracked;
    return tracked;
  }

  function lost(share: Share, why: string): void {
    for (const listener of listeners) {
      try {
        listener(share.linkId, share.number, why);
      } catch (error) {
        log.error({ linkId: share.linkId, err: errorText(error) }, 'a lost-app listener failed');
      }
    }
  }

  /** Lets go of the app: no start, watch or lease of it is left, and `serving` answers null from the first line. */
  async function letGo(share: Share): Promise<void> {
    share.abort.abort();
    endWatch(share);
    share.served = null;
    await share.run?.catch(() => undefined);
    share.served = null;
    endWatch(share);
    // The runtime waits out every lease before it removes a copy.
    share.lease?.release();
    share.lease = null;
  }

  function clear(share: Share): Promise<void> {
    share.clearing ??= (async () => {
      await letGo(share);
      const place = placeOf(share);
      if (place !== null) await runtime.retire(place.target);
      share.exits = [];
    })().finally(() => {
      share.abort = new AbortController();
      share.clearing = null;
    });
    return share.clearing;
  }

  async function endSteps(share: Share): Promise<void> {
    await clear(share);
    const link = getReviewLink(deps.state.db, share.linkId);
    if (link !== null) {
      const { repoPath } = getProject(deps.state.db, link.projectId);
      await deps.git.deleteKeptRef(repoPath, reviewRef(share.linkId, share.number));
      write(share, { state: ReviewGenerationState.Ended });
    }
    shares.delete(keyOf(share.linkId, share.number));
  }

  return {
    async start(linkId, number, again) {
      const share = shareOf(linkId, number);
      await share.clearing?.catch(() => undefined);
      if (life.stopping || share.ending !== null) return STOPPED;
      if (share.run !== null) return share.run;
      if (share.served !== null) return { ok: true };
      return track(share, tries(share, share.abort.signal, again));
    },
    serving: (linkId, number) => shares.get(keyOf(linkId, number))?.served ?? null,
    waiting: (linkId, number) => shares.get(keyOf(linkId, number))?.waits ?? null,
    clear: (linkId, number) =>
      clear(shareOf(linkId, number)).catch((error: unknown) => {
        log.warn({ linkId, err: errorText(error) }, 'a shared app’s copy was not removed');
      }),
    end(linkId, number) {
      const share = shareOf(linkId, number);
      share.ending ??= endSteps(share).catch((error: unknown) => {
        // Not ended: the next end, the link's tick, tries every step again.
        share.ending = null;
        throw error;
      });
      return share.ending;
    },
    onLost(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async stop() {
      life.stopping = true;
      const all = [...shares.values()];
      for (const share of all) {
        share.abort.abort();
        endWatch(share);
      }
      await Promise.allSettled(all.flatMap(({ run }) => (run === null ? [] : [run])));
    },
  };
}
