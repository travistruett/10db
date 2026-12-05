import type { BatchDto, BatchId } from '@10db/contracts';
import { getBatch, setBatchNotice } from '@10db/db';
import type { Clock } from '../clock';
import {
  PrMergeable,
  PrState,
  refusedForMovedHead,
  type PullRequestStatus,
  type RequiredChecks,
} from '../github';
import { detailOf } from './cards';
import { ghCall, type DeliveryContext } from './context';
import { NOTICE_KEY, stalledAutoMergeNotices } from './notices';

/**
 * How long a pull request that GitHub's auto-merge should have merged is given after its last check
 * finished, before 10db merges it itself. GitHub has been seen to leave such a pull request open for
 * longer than the checks took.
 */
export const STALLED_AUTO_MERGE_MS = 10 * 60_000;

/** What the rule reads of one open pull request in one round. */
export interface StalledAutoMergeRead {
  readonly batch: Pick<BatchDto, 'autoMerge' | 'ciFixOf'>;
  readonly read: PullRequestStatus;
  readonly required: RequiredChecks | null;
  /** Whether the pull request waits in the merge queue; null when that read gave no answer. */
  readonly queue: boolean | null;
}

/**
 * Whether the pull request is in the state GitHub merges by itself: open, not a draft, out of the
 * merge queue, auto-merge on (a person who turned it off wants no merge), GitHub's merge state CLEAN
 * with nothing conflicting, and every required check passed. Anything unread or unknown is no.
 */
export function readyForAutoMerge(input: StalledAutoMergeRead): boolean {
  const { batch, read, required, queue } = input;
  return (
    batch.autoMerge &&
    batch.ciFixOf === null &&
    read.state === PrState.Open &&
    read.isDraft !== true &&
    queue === false &&
    read.autoMergeOn === true &&
    read.mergeClean &&
    read.mergeable === PrMergeable.Mergeable &&
    read.checks === 'passing' &&
    required?.state === 'passing'
  );
}

/** What the rule stored of one pull request's failed attempt: the head GitHub refused to merge. */
function refusedHead(batch: BatchDto): string | null {
  const notice = batch.notices.find((n) => n.key === NOTICE_KEY.autoMergeStalled);
  return notice?.record ?? null;
}

export interface StalledAutoMerge {
  /**
   * Merges the pull request, with squash, when it is ready for auto-merge and still open `afterMs` after
   * its last check finished, and says so in a notice on the batch. Does nothing otherwise. A refusal
   * from GitHub is a notice and is not asked again for the same head. Throws gh's failure only
   * when gh itself is down (`isDown`) or the call was aborted, so the next round asks again.
   */
  follow(
    root: BatchDto,
    input: Omit<StalledAutoMergeRead, 'batch'>,
    signal: AbortSignal,
  ): Promise<void>;
}

/**
 * Merges the pull requests GitHub's auto-merge left open though nothing stood in their way. The wait
 * counts from the last check's finish time, or, for a pull request whose checks give none, from when
 * this daemon first saw it ready (in memory: a restart counts again).
 */
export function createStalledAutoMerge(input: {
  readonly ctx: DeliveryContext;
  readonly clock: Clock;
  readonly afterMs?: number;
  readonly isDown: (error: unknown) => boolean;
  /** Called as a merge is asked of GitHub: what was read before it is then old. */
  readonly onWork: () => void;
}): StalledAutoMerge {
  const { ctx, clock, isDown, onWork } = input;
  const afterMs = input.afterMs ?? STALLED_AUTO_MERGE_MS;
  const logger = ctx.logger.child({ module: 'stalled-auto-merge' });
  const readySince = new Map<BatchId, { readonly head: string | null; readonly at: number }>();

  return {
    async follow(root, { read, required, queue }, signal) {
      if (!readyForAutoMerge({ batch: root, read, required, queue })) {
        readySince.delete(root.id);
        return;
      }
      const repo = root.repo;
      if (repo === null || root.prUrl === null) return;
      const nowMs = clock.now().getTime();
      const seen = readySince.get(root.id);
      const first = seen?.head === read.headSha ? seen.at : nowMs;
      readySince.set(root.id, { head: read.headSha, at: first });
      const since = read.checksFinishedAt ?? first;
      if (nowMs - since < afterMs) return;
      // The merge is pinned to the head whose checks were read; with none named there is nothing to pin.
      const headSha = read.headSha;
      if (headSha === null) return;
      const now = getBatch(ctx.state.db, root.id);
      if (refusedHead(now) === headSha) return;
      const prUrl = root.prUrl;
      onWork();
      try {
        await ctx.gh.prMerge({ repo, url: prUrl, headSha }, ghCall(ctx, signal));
      } catch (error) {
        if (signal.aborted || isDown(error)) throw error;
        if (refusedForMovedHead(error)) {
          logger.info(
            { batchId: root.id, prUrl },
            'pull request moved before it merged; the next round reads its new head',
          );
          return;
        }
        logger.warn(
          { batchId: root.id, prUrl, err: detailOf(error) },
          'stalled pull request not merged',
        );
        const notice = stalledAutoMergeNotices.refused(prUrl, headSha, error);
        ctx.state.write((write) => {
          setBatchNotice(write, root.id, notice);
        });
        return;
      }
      logger.info(
        { batchId: root.id, repo, prUrl },
        'auto-merge had not merged a clean pull request; merged',
      );
      readySince.delete(root.id);
      const waited = Math.max(1, Math.round((nowMs - since) / 60_000));
      ctx.state.write((write) => {
        setBatchNotice(write, root.id, stalledAutoMergeNotices.merged(prUrl, waited));
      });
    },
  };
}
