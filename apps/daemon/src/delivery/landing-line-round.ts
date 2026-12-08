import { BatchState, LandingProtection, type BatchDto, type BatchId } from '@10db/contracts';
import { clearBatchNotice, findOpenByFoldKey, getBatch, setBatchNotice } from '@10db/db';
import type { Clock } from '../clock';
import type { PullRequestStatus, RequiredChecks } from '../github';
import { PrMergeable, MergeBlocked } from '../github';
import { detailOf } from './cards';
import { ghCall, type DeliveryContext } from './context';
import { guardrailHoldCardKey } from './guardrail-hold';
import {
  chooseLandingHead,
  OUTSTANDING_RETRY_MS,
  UNKNOWN_MAX_ROUNDS,
  waitsForTurn,
  type LineCandidate,
  type LineMemory,
} from './landing-line';
import type { LandingProtections } from './landing-protection';
import { landingLineNotices, NOTICE_KEY, waitingOnBaseHead, waitingOnBaseRecord } from './notices';
import type { PullRequestLanding } from './pr-watch';
import { watchpointHoldOf } from './watchpoint-hold';

// The watch's side of the landing line: it turns each round's reads into candidates, asks the pure
// rule which to move, and makes the one update request. It keeps the line's memory in the daemon: a
// restart starts empty, and the first full round derives the rest from GitHub.

interface BaseLine {
  outstanding: { batchId: BatchId; fromHead: string; at: number; tries: number } | null;
  readonly skipped: Map<BatchId, { head: string; why: string }>;
  /** The pull requests of this base the line would move, for the board. */
  inLine: ReadonlySet<BatchId>;
}

interface RoundBase {
  readonly repo: string;
  readonly base: string;
  readonly candidates: LineCandidate[];
  /** A pull request on this base read as behind by GitHub's merge state, whatever its protection says. */
  behindSeen: boolean;
  queuedSeen: boolean;
}

const baseKey = (repo: string, base: string): string => `${repo}\n${base}`;

/** The number in a pull request's URL, or null. */
function pullNumberOf(url: string): number | null {
  const found = /\/pull\/(\d+)(?:$|[/?#])/.exec(url);
  return found?.[1] === undefined ? null : Number(found[1]);
}

/** Whether 10db lands this batch's pull request itself: a root batch set to merge by itself. */
export function landsItself(batch: BatchDto): boolean {
  return (
    batch.state === BatchState.Shipped &&
    batch.ciFixOf === null &&
    batch.autoMerge &&
    batch.prUrl !== null &&
    batch.branch !== null &&
    batch.repo !== null
  );
}

export interface LandingLineRound {
  /** Starts a round: forgets what the last one collected. */
  begin(): void;
  /** One open pull request this round read. */
  collect(input: {
    readonly root: BatchDto;
    readonly read: PullRequestStatus;
    readonly behindBy: number | null;
    readonly required: RequiredChecks | null;
    readonly queued: boolean | null;
  }): void;
  /** A pull request of a base the round could not read: the line does nothing on that base. */
  unread(root: BatchDto): void;
  /** Ends a round. `full`: every pull request was read, with no resumed or ended round. */
  finish(input: { readonly full: boolean; readonly signal: AbortSignal }): Promise<void>;
}

export function createLandingLineRound(deps: {
  readonly ctx: DeliveryContext;
  readonly clock: Clock;
  readonly landing: PullRequestLanding;
  readonly protections: Pick<LandingProtections, 'stored' | 'refresh' | 'setInLine'>;
  /** Whether a pull request of this base waits on the base's red checks. */
  readonly baseIsRed: (repo: string, base: string) => boolean;
  readonly isDown: (error: unknown) => boolean;
  /** Counts work that takes long enough for a pushed head to differ from the one read. */
  readonly onWork: () => void;
}): LandingLineRound {
  const { ctx, clock, landing, protections } = deps;
  const logger = ctx.logger.child({ module: 'landing-line' });
  const lines = new Map<string, BaseLine>();
  /** The head each pull request has been ready with its checks not failed since, and when that began. */
  const flight = new Map<BatchId, { head: string; since: number }>();
  /** How many rounds GitHub has been unable to say where each head stands. */
  const unplaced = new Map<BatchId, { head: string; rounds: number }>();
  let round = new Map<string, RoundBase>();
  const unreadBases = new Set<string>();

  const lineOf = (key: string): BaseLine => {
    const found = lines.get(key);
    if (found !== undefined) return found;
    const made: BaseLine = { outstanding: null, skipped: new Map(), inLine: new Set() };
    lines.set(key, made);
    return made;
  };

  /** Why the line must leave this pull request alone, or null. */
  function stuckReason(root: BatchDto, read: PullRequestStatus): string | null {
    if (read.isDraft) return 'a draft';
    if (read.reviewPending) return 'waiting for a review';
    const fresh = getBatch(ctx.state.db, root.id);
    if (fresh.notices.some((n) => n.key === NOTICE_KEY.requiredCheckMissing))
      return 'a required check never reported';
    if (
      findOpenByFoldKey(ctx.state.db, root.projectId, guardrailHoldCardKey(root.id)) !==
        undefined ||
      watchpointHoldOf(ctx.state.db, fresh).held
    )
      return 'held for the builder';
    return landing.lineBusyNow(root.id);
  }

  function checksOf(required: RequiredChecks): LineCandidate['checks'] {
    switch (required.state) {
      case 'passing':
      case 'none':
        return 'passed';
      case 'pending':
        return 'pending';
      case 'failing':
      case 'cancelled':
        return 'failed';
    }
  }

  return {
    begin() {
      round = new Map();
      unreadBases.clear();
    },
    unread(root) {
      if (root.repo !== null) unreadBases.add(baseKey(root.repo, root.baseBranch));
    },
    collect({ root, read, behindBy, required, queued }) {
      const { repo } = root;
      const base = read.baseRef;
      if (repo === null || base === null) return;
      const key = baseKey(repo, base);
      const entry = round.get(key) ?? {
        repo,
        base,
        candidates: [],
        behindSeen: false,
        queuedSeen: false,
      };
      round.set(key, entry);
      if (read.mergeBlocked === MergeBlocked.Behind) entry.behindSeen = true;
      if (queued === true) entry.queuedSeen = true;
      const head = read.headSha;
      const prNumber = root.prUrl === null ? null : pullNumberOf(root.prUrl);
      if (
        !landsItself(root) ||
        queued !== false ||
        head === null ||
        prNumber === null ||
        required === null ||
        behindBy === null
      )
        return;
      const now = clock.now().getTime();
      const checks = checksOf(required);
      const fresh = getBatch(ctx.state.db, root.id);
      // A refused or untaken update's notice stands until the head moves.
      const noted = fresh.notices.find((n) => n.key === NOTICE_KEY.landingLine);
      if (noted !== undefined && noted.record !== head)
        ctx.state.write((write) => {
          clearBatchNotice(write, root.id, NOTICE_KEY.landingLine);
        });
      let mergeState: LineCandidate['mergeState'];
      if (
        read.mergeBlocked === MergeBlocked.Conflicts ||
        read.mergeable === PrMergeable.Conflicting
      )
        mergeState = 'conflicts';
      else if (stuckReason(root, read) !== null) mergeState = 'stuck';
      else if (read.mergeable === PrMergeable.Unknown) {
        const seen = unplaced.get(root.id);
        const rounds = seen?.head === head ? seen.rounds + 1 : 1;
        unplaced.set(root.id, { head, rounds });
        mergeState = rounds > UNKNOWN_MAX_ROUNDS ? 'stuck' : 'unknown';
      } else mergeState = behindBy > 0 ? 'behind' : 'ready';
      if (mergeState !== 'unknown') unplaced.delete(root.id);
      if (mergeState === 'ready' && checks !== 'failed') {
        const was = flight.get(root.id);
        if (was?.head !== head) flight.set(root.id, { head, since: now });
      } else flight.delete(root.id);
      const waited = fresh.notices.find((n) => waitingOnBaseHead(n.key) === head);
      const staleFailure = waited !== undefined && waitingOnBaseRecord(waited)?.asked === true;
      entry.candidates.push({
        batchId: root.id,
        prNumber,
        headSha: head,
        mergeState,
        checks,
        staleFailure,
        inFlightSince: flight.get(root.id)?.since ?? null,
      });
    },
    async finish({ full, signal }) {
      // A function, so a check after an await is not narrowed away by the one before it.
      const stopped = (): boolean => signal.aborted;
      if (!full) return;
      const now = clock.now().getTime();
      for (const key of [...lines.keys()]) if (!round.has(key)) lines.delete(key);
      for (const [key, entry] of round) {
        if (unreadBases.has(key) || signal.aborted) continue;
        const line = lineOf(key);
        let protection = protections.stored(entry.repo, entry.base);
        try {
          protection = await protections.refresh(entry.repo, entry.base, signal);
        } catch (error) {
          if (stopped()) return;
          if (deps.isDown(error)) return;
          logger.warn(
            { repo: entry.repo, base: entry.base, err: detailOf(error) },
            'rules not read',
          );
        }
        // A base whose rules can't be read but whose pull requests read BEHIND requires up-to-date
        // branches, unless one of them waits in a merge queue.
        const effective =
          protection === LandingProtection.Unknown && entry.behindSeen && !entry.queuedSeen
            ? LandingProtection.UpToDate
            : protection;
        const heads = new Map(entry.candidates.map((c) => [c.batchId, c.headSha]));
        // What moved or left since the last round ends what the line remembered of it.
        for (const [id, skip] of line.skipped)
          if (heads.get(id) !== skip.head) line.skipped.delete(id);
        const { outstanding } = line;
        if (outstanding !== null && heads.get(outstanding.batchId) !== outstanding.fromHead)
          line.outstanding = null;
        else if (outstanding !== null && outstanding.tries >= 2) {
          const expired = now - outstanding.at >= OUTSTANDING_RETRY_MS;
          if (expired) {
            line.skipped.set(outstanding.batchId, {
              head: outstanding.fromHead,
              why: "update didn't take",
            });
            line.outstanding = null;
            ctx.state.write((write) => {
              setBatchNotice(
                write,
                outstanding.batchId,
                landingLineNotices.didNotTake(entry.base, outstanding.fromHead),
              );
            });
          }
        }
        const memory: LineMemory = { outstanding: line.outstanding, skipped: line.skipped };
        const choice = chooseLandingHead(entry.candidates, {
          protection: effective,
          fullRound: true,
          baseRed: deps.baseIsRed(entry.repo, entry.base),
          memory,
          now,
        });
        line.inLine =
          effective === LandingProtection.UpToDate
            ? new Set(entry.candidates.filter((c) => waitsForTurn(c, memory)).map((c) => c.batchId))
            : new Set();
        if (choice.kind === 'none') continue;
        const candidate = entry.candidates.find((c) => c.batchId === choice.batchId);
        if (candidate === undefined) continue;
        try {
          const busy = await landing.lineBusy(choice.batchId, choice.expectedHead, signal);
          if (busy !== null) {
            logger.info(
              { batchId: choice.batchId, busy },
              'landing line waits for a busy pull request',
            );
            continue;
          }
          const same =
            line.outstanding?.batchId === choice.batchId &&
            line.outstanding.fromHead === choice.expectedHead;
          // Set before the request: a restart or a crash then never asks twice for one head.
          line.outstanding = {
            batchId: choice.batchId,
            fromHead: choice.expectedHead,
            at: now,
            tries: same ? (line.outstanding?.tries ?? 0) + 1 : 1,
          };
          deps.onWork();
          const result = await ctx.gh.prUpdateBranch(
            {
              repo: entry.repo,
              number: candidate.prNumber,
              expectedHeadSha: choice.expectedHead,
            },
            ghCall(ctx, signal),
          );
          switch (result.kind) {
            case 'accepted':
              break;
            case 'up_to_date':
            case 'conflict':
            case 'head_moved':
              line.outstanding = null;
              break;
            case 'refused':
              line.outstanding = null;
              line.skipped.set(choice.batchId, { head: choice.expectedHead, why: result.reason });
              ctx.state.write((write) => {
                setBatchNotice(
                  write,
                  choice.batchId,
                  landingLineNotices.refused(entry.base, choice.expectedHead, result.reason),
                );
              });
              break;
          }
        } catch (error) {
          if (stopped()) return;
          // No answer: the head is asked about again, after the wait.
          logger.warn(
            { batchId: choice.batchId, err: detailOf(error) },
            'could not update a pull request',
          );
          if (deps.isDown(error)) return;
        }
      }
      protections.setInLine(new Set([...lines.values()].flatMap((line) => [...line.inLine])));
    },
  };
}
