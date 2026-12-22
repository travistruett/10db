// Jobs GitHub would not start over billing. Such a job is one that waits: the pull request watch
// reads it as pending, 10db runs it again every half hour, and one card per GitHub owner says why.

import { PullRequestChecks, type BatchDto, type BatchId, type ProjectId } from '@10db/contracts';
import { getAppSetting, listOpenByFoldKeyPrefix, setAppSetting } from '@10db/db';
import { z } from 'zod';
import type { Clock } from '../clock';
import {
  BaseCheckState,
  jobIdsOfLink,
  PrState,
  type BaseStatus,
  type PullRequestStatus,
  type RequiredChecks,
  type WatchedPullRequest,
} from '../github';
import { detailOf, prCardKey, prCards } from './cards';
import { ghCall, raiseIn, rewriteIn, withdrawIn, type DeliveryContext } from './context';
import { watchedAsPass } from './pass-watch';

/** How often a refused run is asked to run again. */
const RETRY_MS = 30 * 60_000;

/** The full rounds after a start in which a pull request that can't be read keeps its owner's card open. */
const PATIENT_ROUNDS = 3;

/**
 * The owners whose card was raised since their jobs were last all running: a card the builder
 * dismissed stays away, through a restart too.
 */
const RAISED_KEY = 'refused-jobs-raised';
const Raised = z.array(z.string());

/** GitHub's refusals of a rerun that asking again later can clear. */
const ASK_LATER = /spending limit|account payments|rate limit/i;

type Found = Extract<WatchedPullRequest, { readonly status: unknown }>;

interface Waiting {
  readonly owner: string;
  readonly repo: string;
  readonly prUrl: string;
  readonly projectId: ProjectId;
  /** The refused jobs of each run, by run id, as one text. */
  readonly runs: ReadonlyMap<string, string>;
}

interface Run {
  readonly owner: string;
  /** When 10db last asked for a rerun; null when it has not yet. */
  askedAt: number | null;
  /** The refused jobs (`Waiting.runs`) GitHub would not rerun: it is not asked again while they are the same ones. */
  stuckOn: string | null;
}

export interface RefusedJobs {
  /**
   * What the round goes on with for an open pull request: its refused jobs read as pending, and each
   * of their runs is asked to run again when due. Throws only when gh is down or the watch stops.
   */
  read(root: BatchDto, found: Found, signal: AbortSignal): Promise<Found>;
  /**
   * A base's checks without the refused ones: nothing is known of them there, so no base is red for one and no pull
   * request's own failure waits on one. 10db reruns nothing on a base.
   */
  base(repo: string, status: BaseStatus, signal: AbortSignal): Promise<BaseStatus>;
  /** Whether the pull request had a refused job at its last read. */
  holds(rootId: BatchId): boolean;
  /**
   * Brings the cards in line with what the round read. `complete`: gh answered to the end, so an
   * owner whose every watched pull request was read and has none refused loses its card.
   */
  endRound(
    groups: readonly { readonly rootId: BatchId; readonly repo: string | null }[],
    complete: boolean,
  ): void;
  /** The card's Try Now: every refused run of the owner is asked for at the next read. */
  tryNow(owner: string): void;
}

const ownerOf = (repo: string): string => repo.split('/')[0] ?? repo;

export function createRefusedJobs(input: {
  readonly ctx: DeliveryContext;
  readonly clock: Clock;
  readonly rerun: (repo: string, runId: string, signal: AbortSignal) => Promise<void>;
  readonly isDown: (error: unknown) => boolean;
  readonly stillRunning: (error: unknown) => boolean;
}): RefusedJobs {
  const { ctx, clock, rerun, isDown, stillRunning } = input;
  const logger = ctx.logger.child({ module: 'refused-jobs' });
  /**
   * Whether GitHub refused each job (by job id). A refusal holds for good; "not refused" only once it was read twice,
   * since the annotation that says so can come after the job's end.
   */
  const jobs = new Map<string, boolean>();
  const readOnce = new Set<string>();
  const runs = new Map<string, Run>();
  const waiting = new Map<BatchId, Waiting>();
  /** The pull requests read since the last round ended. */
  const seen = new Set<BatchId>();
  /** The owners `tryNow` named this round: whether their reruns are refused too shows at the next one. */
  const trying = new Set<string>();
  /** Full rounds so far. A pull request none of the first few could read keeps no card open. */
  let fullRounds = 0;

  async function isRefused(repo: string, jobId: string, signal: AbortSignal): Promise<boolean> {
    const known = jobs.get(jobId);
    if (known !== undefined) return known;
    try {
      const answer = await ctx.gh.jobRefusedForBilling({ repo, jobId }, ghCall(ctx, signal));
      if (answer || readOnce.has(jobId)) jobs.set(jobId, answer);
      else readOnce.add(jobId);
      return answer;
    } catch (error) {
      if (signal.aborted || isDown(error)) throw error;
      // Not read, so it is an ordinary failure this round and is looked at again next round.
      logger.warn({ repo, jobId, err: detailOf(error) }, 'could not read a failed job');
      return false;
    }
  }

  async function ask(
    repo: string,
    runId: string,
    refused: string,
    signal: AbortSignal,
  ): Promise<void> {
    const key = `${repo}/${runId}`;
    const run = runs.get(key) ?? { owner: ownerOf(repo), askedAt: null, stuckOn: null };
    runs.set(key, run);
    const now = clock.now().getTime();
    if (run.stuckOn === refused || (run.askedAt !== null && now - run.askedAt < RETRY_MS)) return;
    try {
      await rerun(repo, runId, signal);
    } catch (error) {
      if (signal.aborted || isDown(error)) throw error;
      // Another job of the run is still going: ask again next round.
      if (stillRunning(error)) return;
      logger.warn({ repo, runId, err: detailOf(error) }, 'could not rerun a refused job');
      run.stuckOn = ASK_LATER.test(detailOf(error)) ? null : refused;
    }
    run.askedAt = now;
  }

  /** The status without the failing checks whose links are in `links`. */
  function without(status: PullRequestStatus, links: ReadonlySet<string>): PullRequestStatus {
    const strip = <T extends Pick<PullRequestStatus, 'checks' | 'failingChecks'>>(of: T): T => {
      const failingChecks = of.failingChecks.filter((c) => c.url === null || !links.has(c.url));
      if (failingChecks.length === of.failingChecks.length) return of;
      const checks = failingChecks.length > 0 ? of.checks : PullRequestChecks.Pending;
      return { ...of, checks, failingChecks };
    };
    const next = strip(status);
    const failing =
      status.counts.failing - (status.failingChecks.length - next.failingChecks.length);
    return {
      ...next,
      counts: { ...status.counts, failing },
      ...(status.report === undefined ? {} : { report: strip(status.report) }),
      ...(status.midRun === undefined
        ? {}
        : { midRun: status.midRun.filter((c) => c.url === null || !links.has(c.url)) }),
    };
  }

  function requiredWithout(required: RequiredChecks, links: ReadonlySet<string>): RequiredChecks {
    const held = required.failing.filter((job) => job.link !== null && links.has(job.link));
    if (held.length === 0) return required;
    const failing = required.failing.filter((job) => !held.includes(job));
    const state =
      failing.length > 0 ? 'failing' : required.cancelled.length > 0 ? 'cancelled' : 'pending';
    return { ...required, state, failing, pending: [...required.pending, ...held] };
  }

  return {
    async read(root, found, signal) {
      seen.add(root.id);
      const { status, required, queued } = found;
      const { repo, prUrl } = root;
      // A pass's pull request is only recorded: 10db reruns nothing on it.
      if (
        repo === null ||
        prUrl === null ||
        status?.state !== PrState.Open ||
        watchedAsPass(ctx.state.db, root) !== null
      ) {
        waiting.delete(root.id);
        return found;
      }
      // Every failed Actions job of the head, required or not.
      const failed = new Map<string, { jobId: string; runId: string }>();
      for (const link of [
        ...(required?.failing.map((job) => job.link) ?? []),
        ...status.failingChecks.map((check) => check.url),
      ]) {
        const { jobId, runId } = jobIdsOfLink(link);
        if (link !== null && jobId !== null && runId !== null) failed.set(link, { jobId, runId });
      }
      const links = new Set<string>();
      const refusedRuns = new Map<string, string>();
      for (const [link, { jobId, runId }] of failed) {
        if (!(await isRefused(repo, jobId, signal))) continue;
        links.add(link);
        refusedRuns.set(runId, [refusedRuns.get(runId), jobId].join(' ').trim());
      }
      if (links.size === 0) {
        waiting.delete(root.id);
        return found;
      }
      waiting.set(root.id, {
        owner: ownerOf(repo),
        repo,
        prUrl,
        projectId: root.projectId,
        runs: refusedRuns,
      });
      // Not while the pull request is in the merge queue, or that read gave no answer.
      if (queued === false)
        for (const [runId, refused] of refusedRuns) await ask(repo, runId, refused, signal);
      return {
        ...found,
        status: without(status, links),
        required: required === null ? null : requiredWithout(required, links),
      };
    },

    async base(repo, status, signal) {
      const checks = new Map(status.checks);
      const failedJobs = new Map(status.failedJobs);
      for (const [name, job] of status.failedJobs) {
        if (checks.get(name) !== BaseCheckState.Failing) continue;
        if (!(await isRefused(repo, job.jobId, signal))) continue;
        checks.delete(name);
        failedJobs.delete(name);
      }
      return { checks, failedJobs };
    },

    holds: (rootId) => waiting.has(rootId),

    endRound(groups, complete) {
      const watched = new Set(groups.map((group) => group.rootId));
      for (const id of waiting.keys()) if (!watched.has(id)) waiting.delete(id);
      const unread = new Set(
        groups.flatMap(({ rootId, repo }) =>
          repo === null || seen.has(rootId) || fullRounds >= PATIENT_ROUNDS ? [] : [ownerOf(repo)],
        ),
      );
      if (complete) fullRounds += 1;
      seen.clear();
      const tried = new Set(trying);
      trying.clear();
      const stored = Raised.safeParse(getAppSetting(ctx.state.db, RAISED_KEY));
      const raised = new Set(stored.success ? stored.data : []);
      const open = listOpenByFoldKeyPrefix(ctx.state.db, prCardKey.refusedJobs(''));
      const owners = new Set([
        ...[...waiting.values()].map((entry) => entry.owner),
        ...open.map((card) => card.foldKey.slice(prCardKey.refusedJobs('').length)),
        ...raised,
      ]);
      if (owners.size === 0) return;
      ctx.state.write((write) => {
        const before = [...raised].join();
        for (const owner of owners) {
          const card = open.find((c) => c.foldKey === prCardKey.refusedJobs(owner));
          const entries = [...waiting.values()].filter((entry) => entry.owner === owner);
          const [first] = entries;
          if (first === undefined) {
            if (!complete || unread.has(owner)) continue;
            if (card !== undefined)
              withdrawIn(write, card.projectId, [prCardKey.refusedJobs(owner)]);
            raised.delete(owner);
            continue;
          }
          const stuck = entries.filter((entry) =>
            [...entry.runs].some(
              ([runId, refused]) => runs.get(`${entry.repo}/${runId}`)?.stuckOn === refused,
            ),
          );
          const text = prCards.refusedJobs(
            owner,
            entries.map((entry) => entry.prUrl).toSorted(),
            stuck.map((entry) => entry.prUrl).toSorted(),
          );
          if (card !== undefined) {
            // A round that ended early leaves an open card as it is.
            if (complete) rewriteIn(write, card.projectId, text);
          } else if (!raised.has(owner) && !tried.has(owner)) {
            raiseIn(write, first.projectId, text);
            raised.add(owner);
          }
        }
        if ([...raised].join() !== before) setAppSetting(write, RAISED_KEY, [...raised]);
      });
    },

    tryNow(owner) {
      trying.add(owner);
      for (const [key, run] of runs) if (run.owner === owner) runs.delete(key);
      ctx.state.write((write) => {
        const stored = Raised.safeParse(getAppSetting(write.tx, RAISED_KEY));
        if (stored.success)
          setAppSetting(
            write,
            RAISED_KEY,
            stored.data.filter((one) => one !== owner),
          );
      });
    },
  };
}
