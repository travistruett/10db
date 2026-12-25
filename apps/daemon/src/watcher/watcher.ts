import { existsSync, lstatSync, realpathSync, watch as fsWatch } from 'node:fs';
import { join, sep } from 'node:path';
import {
  ACTIVE_STATES,
  cardType,
  CardType,
  ClaimKind,
  isCardType,
  EventType,
  InboxKind,
  InboxState,
  type InboxItemId,
  isTerminal,
  LANE_STATES,
  WorkstreamId,
  WorkstreamState,
  TaskStatus,
  BatchId,
  BuilderOwns,
  CardDecider,
  DecisionRule,
  type InboxItemDto,
  type PassDto,
  type ProjectDto,
  ProjectId,
  Urgency,
} from '@10db/contracts';
import {
  activeClaims,
  copyHazardNames,
  listSessions,
  findOpenPass,
  passAreasOf,
  getAppSetting,
  getBatch,
  getInboxItem,
  getProject,
  activeClaimsOf,
  findOpenByFoldKey,
  getWorkstream,
  getWorkstreamRow,
  isRuleAsking,
  listInbox,
  listOpenFlagRows,
  latestPassTurn,
  listSharedChanges,
  listPassTasks,
  listLanePermissionRules,
  listActiveProjects,
  listWorkstreamCommitShas,
  latestHandoff,
  listSkipsForWorkstream,
  listRetryableFailedRuns,
  listWorkstreamPlaces,
  type WorkstreamPlace,
  setAppSetting,
} from '@10db/db';
import type { Clock, Timer } from '../clock';
import { checkoutOf, pathsLanesCommitted } from '../delivery';
import type { EventBus, StateStore } from '../events';
import {
  bookkeepingAt,
  existsAsEntry,
  GitTrustError,
  gitHousekeepingAt,
  ignoredBookkeepingWrite,
  isInsideClaudeCodeBookkeeping,
  isPlainHousekeepingFile,
  nestedGitHousekeepingAt,
  type Git,
} from '../git';
import type { FlagInput, InboxService } from '../inbox';
import {
  isSensitiveStray,
  isTrusted,
  readSmallFile,
  sensitiveDetail,
  shaOf,
  shortSha,
  stampDetail,
  stampFile,
  stampOf,
  storedBody,
  trustedWrites,
  TrustChoice,
  trustOptions,
} from '../inbox';
import type { Logger } from '../log';
import {
  ANSWERED_CARDS_READ,
  ANSWERED_STATES,
  cardAllowances,
  cardUseKeys,
  isDeletionStamp,
  relativeIn,
  ruleAllowances,
  stampMatchesExpected,
  stampOrReason,
  writeStamp,
} from './allowed-writes';
import { filesUnderBounded as filesUnder } from './dir-files';
import { clearEventStallCard, raiseEventStallCard } from './event-stall-card';
import { createFileEventProbe } from './file-event-probe';
import { LEFT_BY_MAX_PATHS, leftBy, stringLeaves, type EndedRun } from './left-by';
import { accountedAt, passWrites, type PassLane } from './pass-writes';
import {
  bulkFoldKey,
  changedConfigKeys,
  findForeignClaimWrites,
  findStrays,
  findWrittenDuring,
  foreignBulkFoldKey,
  foreignNoticeBulkKey,
  foreignNoticeKey,
  isAlwaysIgnored,
  isConfigFile,
  isGuardrailPath as isGuardrailText,
  isLefthookChecksum,
  isSensitivePath as isSensitiveText,
  type ClaimHolder,
  STRAY_BULK_THRESHOLD,
  strayFoldKey,
} from './strays';
import { describeStray, strayExplanation } from './stray-describe';
import {
  BY_ANSWER,
  blockDetail,
  CardTier,
  decidedByBuilder,
  DISMISS_OPTION,
  FOREIGN_CLAIM_TITLE,
  foreignBrief,
  foreignBulkBrief,
  foreignBulkTitle,
  GUARDRAIL_DIFF_DETAIL,
  guardrailDiffOf,
  guardrailStrayBrief,
  guardrailStrayOptions,
  GuardrailStrayChoice,
  guardrailStrayTitle,
  isGuardrailStrayCard,
  STRAY_TITLE,
  strayBrief,
  strayBulkBrief,
  strayBulkTitle,
  type GuardrailDiff,
} from '../inbox';
import { guardrailOf } from '../guardrails';

const WATCH_BATCH_MS = 500;
/**
 * How long a write outside every claim to a path that can't change what runs waits before it is carded:
 * most such writes are committed, claimed or left by a run that ends within it, and so settle by themselves.
 */
const STRAY_WAIT_MS = 3 * 60_000;
/**
 * How long past a pass turn's end, beyond the batch window, a write outside every claim may still be
 * that turn's: erring toward naming the lane, since its shell's writes are not seen by the hook.
 */
const TURN_END_SLACK_MS = 5_000;
const BULK_LISTED = 20;
/** A write this long before the last event heard before a stall may still have been one the stall hid. */
const STALL_CATCH_UP_SLACK_MS = 5_000;
/** A stamped card's last line names the version it shows; what the card says about the write is above it. */
/** A stray card's body without the block that explains the file, which follows the card's own lines. */
const beforeExplanation = (body: string): string => body.split('\n\nWhat it is: ')[0] ?? body;
const withoutVersion = (body: string): string => body.replace(/\nVersion [0-9a-f]{12}$/, '');
/** A card's own lines without the one naming the pass's lanes that were working, which says nothing of the path. */
const withoutDuring = (body: string): string =>
  body.replace(/\nWritten while [^\n]* (?:was|were) working$/, '');
const GIT_CONFIG_PATH = '.git/config';
/** A path seen with this many different versions within the window is rewritten too often to trust one. */
const CHURN_STAMPS = 3;
const CHURN_WINDOW_MS = 10 * 60_000;
/** The most a checksum or config file read for these rules may hold; a bigger file is never read. */
const MAX_BOOKKEEPING_READ = 4 * 1024 * 1024;
/** The checksum is a hash and a timestamp, so anything bigger is not one. */
const MAX_CHECKSUM_BYTES = 256;

/** The text of a regular file in a checkout, or null when it is missing, a link or behind one, a FIFO, a directory or bigger than `maxBytes`. */
function readSmallText(root: string, rel: string, maxBytes: number): string | null {
  const read = readSmallFile(root, rel, maxBytes);
  return read.kind === 'file' ? read.bytes.toString('utf8') : null;
}

/** The app setting that holds the writes a permission card excused, so a restart keeps them. */
const EXCUSED_WRITES_SETTING = 'watcher.excusedWrites';
/** A write a lane's permission card allowed, as it looked when excused. */
interface ExcusedWrite {
  /** The write's modification time, size and content hash, or a deletion's stamp (`writeStamp`). */
  readonly stamp: string;
  /** The only lane it excuses. */
  readonly workstreamId: WorkstreamId;
  /** The card use that excused it. */
  readonly useKey: string;
}
/** The most excused writes kept; the oldest go first. */
const MAX_EXCUSED_WRITES = 500;
/** The most of 10db's own writes kept; the oldest go first. */
const MAX_DAEMON_WRITES = 500;
const WATCHED_STATES = [...LANE_STATES, WorkstreamState.WaitingHuman, WorkstreamState.Held];
/**
 * Whose claims excuse a write at a step's end: every unfinished workstream. A lane
 * that edited inside its own claim and then stopped to wait made that write itself; a write into an idle
 * lane's claim by someone else is the real-time batch's to report, as a foreign write.
 */
const STEP_END_CLAIM_STATES = ACTIVE_STATES;

/**
 * Whether a claim is exclusive per copy of the repository (every area, and a per-copy hazard), so it
 * excuses or blocks writes only in its holder's checkout, rather than in every checkout of the project.
 */
function perCopyClaims(
  project: Pick<ProjectDto, 'hazards'>,
): (claim: { readonly kind: ClaimKind; readonly name: string }) => boolean {
  const copyHazards = copyHazardNames(project);
  return (claim) =>
    claim.kind === ClaimKind.Area ||
    (claim.kind === ClaimKind.Hazard && copyHazards.has(claim.name));
}

export type WatchFn = (
  root: string,
  onChange: (rel: string) => void,
  onError: (error: Error) => void,
) => { close(): void };

/** Recursive fs.watch: FSEvents on macOS, inotify on Linux. Paths come back repo-relative with `/`. */
export const systemWatch: WatchFn = (root, onChange, onError) => {
  const watcher = fsWatch(root, { recursive: true }, (_event, filename) => {
    if (filename) onChange(filename.split(sep).join('/'));
  });
  watcher.on('error', onError);
  return {
    close: () => {
      watcher.close();
    },
  };
};

export interface Watcher {
  /** Watches every checkout (a project's, or a batch's worktree) with active work and stops watching the rest. */
  sync(): void;
  /** Diffs git status against the claims after a session; returns the strays it flagged. */
  stepEnd(workstreamId: WorkstreamId): Promise<string[]>;
  /** Processes pending changes now instead of at the next batch. */
  flush(): Promise<void>;
  /**
   * Closes the open "Write outside every claim" cards with nothing left to do: their paths are committed
   * and clean, or no unfinished workstream could own them. Resolves with how many it closed.
   */
  resolveSettledStrays(): Promise<number>;
  /**
   * Notes the files 10db itself just wrote in the checkout `root` (a take-out putting a page back), as
   * they are now: a batch or a step end that finds one unchanged since raises no card for it.
   */
  daemonWrote(root: string, paths: readonly string[]): Promise<void>;
  /**
   * For 10db's own removal of the checkout `root`: judges what was written there so far, then stops
   * watching it, so nothing the removal deletes is read as a write. Resolves with the function to call
   * once the removal ends, which watches the checkout again if it is still there and still wanted.
   */
  removing(root: string): Promise<() => void>;
  stop(): void;
}

/** Whether a card is a stray-write card: single or bulk, plain or a guardrail's (its marker, else its earlier title). */
const isStrayCard = (card: Parameters<typeof isCardType>[0]): boolean =>
  isCardType(card, CardType.StrayWrite) || isGuardrailStrayCard(card);
/** A stray-write card for one path, which names it in its detail; a bulk card lists paths and counts them. */
const isSingleStrayCard = (card: InboxItemDto): boolean =>
  isStrayCard(card) && typeof card.detail?.['path'] === 'string';

function isRealDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

export function createWatcher(deps: {
  readonly state: StateStore;
  /** When given, a claim granted mid-run resolves the stray cards it now covers (`resolveCovered`). */
  readonly bus?: EventBus;
  readonly inbox: InboxService;
  readonly git: Git;
  readonly logger: Logger;
  readonly clock: Clock;
  readonly watch?: WatchFn;
  readonly batchMs?: number;
  /** How long an ordinary write outside every claim waits before it is carded; `STRAY_WAIT_MS` unless given. */
  readonly strayWaitMs?: number;
  /**
   * A folder of the daemon's own where a probe file is written and watched while any checkout is, to notice
   * the system no longer delivering file events (`createFileEventProbe`). Without it nothing is probed.
   */
  readonly probeDir?: string;
}): Watcher {
  const db = deps.state.db;
  const watch = deps.watch ?? systemWatch;
  const batchMs = deps.batchMs ?? WATCH_BATCH_MS;
  const strayWaitMs = deps.strayWaitMs ?? STRAY_WAIT_MS;
  // Keyed by the checkout's path. `batchId` is set for a batch's worktree, null for a project's own checkout.
  const watched = new Map<
    string,
    {
      readonly projectId: ProjectId;
      readonly batchId: BatchId | null;
      readonly root: string;
      readonly handle: { close(): void };
    }
  >();
  const pending = new Map<string, Set<string>>();
  // The lanes running in a checkout when each pending path was written, by checkout and path: a lane that
  // stops running before its batch is read still wrote what it wrote. Taken with `pending` when a batch starts.
  const writers = new Map<string, Map<string, readonly WorkstreamId[]>>();
  // The lanes running in each checkout, read once and read again after the next lane change (`sync`), so an
  // fs event costs no query.
  let runningByRoot: Map<string, readonly WorkstreamId[]> | null = null;
  const NO_LANES: readonly WorkstreamId[] = [];
  function runningIn(root: string): readonly WorkstreamId[] {
    if (runningByRoot === null) {
      const read = new Map<string, WorkstreamId[]>();
      for (const ws of listWorkstreamPlaces(db, { states: LANE_STATES })) {
        const at = placeRootOf(ws);
        read.set(at, [...(read.get(at) ?? []), ws.id]);
      }
      runningByRoot = read;
    }
    return runningByRoot.get(root) ?? NO_LANES;
  }
  // Ordinary writes outside every claim not carded yet, by checkout and path: when each was first seen
  // and the lanes the card would name. Each is looked at again once it has waited `strayWaitMs`.
  interface HeldStray {
    readonly seenAt: number;
    readonly candidates: readonly WorkstreamId[];
  }
  const heldStrays = new Map<string, Map<string, HeldStray>>();
  // Each checkout's one timer that reads its held strays again when the first of them is due.
  const strayTimers = new Map<string, Timer>();
  // Each checkout's config files (`.git/config`, a worktree's `config.worktree`): the text as the builder
  // last decided it (`baseline`), and the text its open card showed (`carded`), so a change is told from
  // what git itself writes and a repeat write to a carded config still names the keys of the first.
  interface SeenConfig {
    baseline: string;
    carded: string | null;
    /** The open card that showed `carded`, once the batch has raised it. */
    cardId: InboxItemId | null;
  }
  const seenConfigs = new Map<string, Map<string, SeenConfig>>();
  let timer: Timer | null = null;
  // Work queued per checkout (`onRoot`), keyed by the checkout's path; a checkout with nothing queued has none.
  const queues = new Map<string, Promise<void>>();
  // Checkouts with a batch run queued that has not started yet; it takes the checkout's `pending` when it does.
  const waiting = new Set<string>();
  let stopped = false;
  // A function, so a check after an await is not narrowed to the value `stopped` had before it.
  const isStopped = (): boolean => stopped;
  // The checkouts 10db is removing now (`removing`), by real path, each with how many removals of it are
  // in progress.
  const removals = new Map<string, number>();
  // A path that is gone has no real path to read and is taken as written; nothing there is watched anyway.
  function realRootOf(root: string): string {
    try {
      return realpathSync(root);
    } catch {
      return root;
    }
  }
  const isBeingRemoved = (root: string): boolean =>
    removals.size > 0 && removals.has(realRootOf(root));

  /** The batch a workstream works in when that batch has its own worktree. */
  function worktreeBatchOf(ws: { readonly batchId: BatchId | null }): BatchId | null {
    if (ws.batchId === null) return null;
    return getBatch(db, ws.batchId).worktreePath === null ? null : ws.batchId;
  }

  /** `worktreeBatchOf` for a run read with its place, which already holds its batch's worktree. */
  function placeBatchOf(ws: WorkstreamPlace): BatchId | null {
    return ws.batchId !== null && ws.worktreePath !== null ? ws.batchId : null;
  }

  /** The checkout a run works in, as `checkoutOf` finds it, from its place. */
  function placeRootOf(ws: WorkstreamPlace): string {
    return ws.batchId !== null && ws.worktreePath !== null ? ws.worktreePath : ws.repoPath;
  }

  function activeIds(): Set<WorkstreamId> {
    return new Set(listWorkstreamPlaces(db, { states: ACTIVE_STATES }).map((ws) => ws.id));
  }

  function unwatch(root: string): void {
    watched.get(root)?.handle.close();
    watched.delete(root);
    pending.delete(root);
    writers.delete(root);
    // A batch still queued or running in this checkout keeps its verdicts until it has settled.
    void (queues.get(root) ?? Promise.resolve()).then(() => {
      if (!watched.has(root)) notHousekeeping.delete(root);
    });
    heldStrays.delete(root);
    strayTimers.get(root)?.cancel();
    strayTimers.delete(root);
    seenConfigs.delete(root);
    noticedStrays.delete(root);
  }

  /**
   * What a config file's write changed, for its card: the keys that differ from the config as it stood at the
   * last decision, leaving out what git writes for worktrees, upstreams and branches; the sha256 of the exact
   * text that was diffed, which the card's Trust answer checks; null when nothing needs a card. A baseline
   * advances only while no card for the path is open, so a second write to a carded config still names the
   * first one's keys. A config with no baseline (it appeared later, or could not be read when the checkout was
   * first watched) is compared with an empty one, so every key in it is named. A config that can't be read as
   * a small regular file is carded as unreadable, with no sha and so no Trust choice.
   */
  async function configChanges(
    project: ProjectDto,
    site: Site,
    rel: string,
  ): Promise<{ note: string; sha: string | null } | null> {
    const read = readSmallFile(site.root, rel, MAX_BOOKKEEPING_READ);
    if (read.kind === 'missing') return null;
    if (read.kind === 'unreadable')
      return { note: 'Could not be read: not a small regular file', sha: null };
    const text = read.bytes.toString('utf8');
    const sha = shaOf(read.bytes);
    const seen = seenConfigs.get(site.root) ?? new Map<string, SeenConfig>();
    seenConfigs.set(site.root, seen);
    // A worktree's own config file starts empty, and so does one first seen after the checkout was watched.
    const entry = seen.get(rel) ?? { baseline: '', carded: null, cardId: null };
    seen.set(rel, entry);
    if (isTrusted(trustedWrites(db, project.id), rel, sha)) {
      entry.baseline = text;
      entry.carded = null;
      entry.cardId = null;
      logTrusted(project.id, site.root, rel);
      return null;
    }
    const open = findOpenByFoldKey(db, project.id, strayFoldKey(site.scope, rel));
    if (open) entry.cardId = open.id;
    else if (entry.carded !== null) {
      // The card is gone. Answered by the builder, its version is decided; withdrawn or cancelled, it is
      // not, so the next write is judged against the old baseline and cards again.
      const card = entry.cardId === null ? null : getInboxItem(db, entry.cardId);
      if (card !== null && card.answer !== null && card.state !== InboxState.Cancelled)
        entry.baseline = entry.carded;
      entry.carded = null;
      entry.cardId = null;
    }
    let keys: string[];
    try {
      const [before, after] = await Promise.all([
        deps.git.configText(entry.baseline),
        deps.git.configText(text),
      ]);
      keys = changedConfigKeys(before, after);
    } catch {
      keys = ['(the config could not be read)'];
    }
    if (keys.length === 0) {
      if (!open) entry.baseline = text;
      return null;
    }
    entry.carded = text;
    return { note: `Changed: ${keys.join(', ')}`, sha };
  }

  function logTrusted(projectId: ProjectId, root: string, rel: string): void {
    deps.logger.debug(
      { projectId, root, path: rel },
      'a trusted version of a sensitive path raised no card',
    );
  }

  // Housekeeping paths found to be something else (a link, a directory, a second name for another file): judged
  // as sensitive. A checkout's verdict stays until the batch that took the path in that checkout has run, whatever
  // the path looks like by then, so replacing the link with a plain file cannot hide the write, and one checkout's
  // batch never clears another's. A path judged in any checkout is read as sensitive by the checks that have no
  // checkout at hand, which can only add a card.
  const notHousekeeping = new Map<string, Set<string>>();
  const judgedNotHousekeeping = (rel: string): boolean =>
    [...notHousekeeping.values()].some((rels) => rels.has(rel));
  const isSensitivePath = (rel: string): boolean =>
    isSensitiveText(rel) || judgedNotHousekeeping(rel);
  const isGuardrailPath = (rel: string): boolean =>
    isGuardrailText(rel) || judgedNotHousekeeping(rel);
  /** Splits items so sensitive paths can get their own cards and never fold into a bulk card. */
  const splitSensitive = <T>(
    items: readonly T[],
    pathOf: (item: T) => string,
  ): { sensitive: T[]; ordinary: T[] } => {
    const sensitive: T[] = [];
    const ordinary: T[] = [];
    for (const item of items) (isSensitivePath(pathOf(item)) ? sensitive : ordinary).push(item);
    return { sensitive, ordinary };
  };

  /**
   * Whether a write to `rel` in `root` is git's own upkeep and is dropped: logged with the behaviour that writes
   * it. A single file entry must be a regular file with no other name (or gone); anything else at its path is
   * not what git writes and stays sensitive.
   */
  function noteHousekeeping(root: string, rel: string): boolean {
    const entry = gitHousekeepingAt(rel) ?? nestedGitHousekeepingAt(rel);
    if (entry === null) return true;
    if (notHousekeeping.get(root)?.has(rel) === true) return false;
    // Only the file entries inside an `info` directory (`info/refs`, and in a nested git directory
    // `objects/info/packs` and `objects/info/commit-graph` too) are carved out of a sensitive part. The others
    // (objects/pack, logs, index and the rest) are not sensitive at the top level, so a directory entry needs no
    // link check.
    if (entry.kind === 'file' && !isPlainHousekeepingFile(join(root, rel))) {
      notHousekeeping.set(root, (notHousekeeping.get(root) ?? new Set<string>()).add(rel));
      return false;
    }
    deps.logger.debug({ root, path: rel, writtenBy: entry.writtenBy }, 'ignored git housekeeping');
    return true;
  }

  function enqueue(root: string, rel: string): void {
    if (stopped || rel === '') return;
    if (isAlwaysIgnored(rel) && noteHousekeeping(root, rel)) return;
    const set = pending.get(root) ?? new Set<string>();
    set.add(rel);
    pending.set(root, set);
    const running = runningIn(root);
    const byPath = writers.get(root) ?? new Map<string, readonly WorkstreamId[]>();
    writers.set(root, byPath);
    const seen = byPath.get(rel);
    byPath.set(
      rel,
      seen === undefined || seen === running ? running : [...new Set([...seen, ...running])],
    );
    timer ??= deps.clock.setTimeout(() => {
      timer = null;
      void flush();
    }, batchMs);
  }

  /** Where a write happened: fold keys scope to the batch in a worktree, and its cards name the path. */
  interface Site {
    readonly scope: string;
    readonly batchId: BatchId | null;
    readonly worktree: string | null;
    /** The checkout the write is in. */
    readonly root: string;
  }

  const siteOf = (project: ProjectDto, batchId: BatchId | null, root: string): Site =>
    batchId === null
      ? { scope: project.id, batchId, worktree: null, root }
      : { scope: batchId, batchId, worktree: root, root };

  /**
   * The paths among `rels` that are not a write the builder trusted: one holding exactly a trusted content.
   * `stamps` holds the content already read for a path, so the file is not read a second time.
   */
  function withoutTrusted(
    project: ProjectDto,
    site: Site,
    rels: readonly string[],
    stamps: ReadonlyMap<string, string | null> = new Map(),
  ): string[] {
    const trusted = trustedWrites(db, project.id);
    if (trusted.length === 0) return [...rels];
    const names = new Set(trusted.map((t) => t.path));
    return rels.filter((rel) => {
      if (!names.has(rel)) return true;
      const sha = stamps.has(rel) ? (stamps.get(rel) ?? null) : stampFile(site.root, rel);
      if (sha === null || !isTrusted(trusted, rel, sha)) return true;
      if (isSensitivePath(rel)) logTrusted(project.id, site.root, rel);
      return false;
    });
  }

  /**
   * Raises a card for one file with its sha256 in the detail and Trust This Version (or Keep It) beside
   * Dismiss. `known` is the sha already read for the file (null: unreadable); without it the file is read
   * here. A card already open for the path with the same stamp stays as it is. One with another stamp is
   * withdrawn and a new card raised, so an answer to the old card can never trust the new bytes. A file
   * that can't be stamped (gone, a link, a directory, too big) gets the card with no trust choice, and a
   * card that had a stamp is replaced by it.
   */
  function flagStamped(
    site: Site,
    rel: string,
    card: FlagInput & { readonly foldKey: string },
    trust: typeof TrustChoice.Trust | typeof TrustChoice.Keep,
    known?: string | null,
  ): void {
    const sha = known === undefined ? stampFile(site.root, rel) : known;
    const open = findOpenByFoldKey(db, card.projectId, card.foldKey);
    if (sha === null) {
      if (open && stampOf(open.detail) !== null) {
        deps.inbox.withdraw(open.id);
        deps.inbox.flag(card);
      } else {
        const changed = open && open.body !== storedBody(card.body, card.detail);
        deps.inbox.flag(changed ? { ...card, refresh: true } : card);
      }
      return;
    }
    if (open && stampOf(open.detail) === sha) return;
    if (open) deps.inbox.withdraw(open.id);
    deps.inbox.flag({
      ...card,
      body: `${card.body}\nVersion ${shortSha(sha)}`,
      detail: { ...card.detail, ...stampDetail(site.root, sha, card.foldKey) },
      options: card.options ?? trustOptions(trust),
    });
  }

  /**
   * The paths among `rels` that are on the guardrail list and hold a file that can be stamped, with the list's
   * label, the stamp and the file's diff: what their card shows. A path the list lacks (agent instructions, `.env`,
   * git's own files), one with no stamp, and any path past the bulk threshold keep the card they always had.
   * `since` names the commit to diff a path from when a task committed its change.
   */
  async function guardrailDiffs(
    site: Site,
    rels: readonly string[],
    stamps: ReadonlyMap<string, string | null>,
    since: ReadonlyMap<string, string>,
  ): Promise<Map<string, { label: string; sha: string; diff: GuardrailDiff }>> {
    const found = new Map<string, { label: string; sha: string; diff: GuardrailDiff }>();
    const candidates = rels
      .filter((rel) => guardrailOf(rel) !== null)
      .slice(0, STRAY_BULK_THRESHOLD);
    await Promise.all(
      candidates.map(async (rel) => {
        const guard = guardrailOf(rel);
        const sha = stamps.has(rel) ? (stamps.get(rel) ?? null) : stampFile(site.root, rel);
        if (guard === null || sha === null) return;
        found.set(rel, {
          label: guard.label,
          sha,
          diff: await guardrailDiffOf(deps.git, site.root, rel, since.get(rel)),
        });
      }),
    );
    return found;
  }

  // The paths a notice has already said were written outside every claim, per checkout: a path is
  // told once, however many batches report it while it stays uncommitted.
  const noticedStrays = new Map<string, Set<string>>();

  /**
   * Posts the Activity notice for writes outside every claim to paths that are no guardrail: one notice
   * for a path, one for several, and none for a path already told. Nothing is asked of the builder.
   */
  function noteQuietStrays(
    project: ProjectDto,
    site: Site,
    paths: readonly string[],
    left: ReadonlyMap<string, readonly EndedRun[]>,
    during: string,
  ): void {
    const told = noticedStrays.get(site.root) ?? new Set<string>();
    noticedStrays.set(site.root, told);
    const fresh = paths.filter((rel) => !told.has(rel));
    if (fresh.length === 0) return;
    for (const rel of fresh) told.add(rel);
    const listed = fresh.slice(0, BULK_LISTED);
    const single = fresh.length === 1 ? fresh[0] : undefined;
    const line = (rel: string): string => {
      const leavers = left.get(rel) ?? [];
      return `${labelled(site, rel)}${leavers.length === 0 ? '' : leftNote(leavers)}`;
    };
    deps.inbox.notice({
      projectId: project.id,
      taskId: null,
      key: single === undefined ? bulkFoldKey(site.scope) : strayFoldKey(site.scope, single),
      tone: 'info',
      line:
        single === undefined
          ? `${String(fresh.length)} writes outside every claim`
          : `A write outside every claim: ${single}`,
      body: `${listed.map(line).join('\n')}${fresh.length > listed.length ? `\n…and ${String(fresh.length - listed.length)} more` : ''}${during}\nNothing is asked of you: commit the work, or a claim over it settles it.`,
      decision: {
        by: CardDecider.Rule,
        rule: DecisionRule.StrayWrite,
        confidence: null,
        undo: { state: 'final', reason: 'Nothing was changed: 10db left the files as they are' },
      },
    });
  }

  // The paths a notice has already said were written inside another task's claim, per checkout.
  const noticedForeign = new Map<string, Set<string>>();

  /**
   * Posts the Activity notice for writes inside another task's claim to paths that are neither sensitive nor
   * a guardrail: one notice for a path, one for several, and none for a path already told. Nothing is asked.
   */
  function noteQuietForeign(
    project: ProjectDto,
    site: Site,
    foreign: readonly { readonly path: string; readonly holders: readonly WorkstreamId[] }[],
    writersOf: (path: string) => readonly WorkstreamId[],
  ): void {
    const told = noticedForeign.get(site.root) ?? new Set<string>();
    noticedForeign.set(site.root, told);
    const fresh = foreign.filter((f) => !told.has(f.path));
    if (fresh.length === 0) return;
    for (const f of fresh) told.add(f.path);
    const titleOf = (id: WorkstreamId): string => `"${getWorkstream(db, id).taskTitle}"`;
    const names = (ids: readonly WorkstreamId[]): string => ids.map(titleOf).join(' and ');
    const listed = fresh.slice(0, BULK_LISTED);
    const single = fresh.length === 1 ? fresh[0] : undefined;
    const line = (f: (typeof fresh)[number]): string => {
      const writers = writersOf(f.path);
      return `${labelled(site, f.path)}: written while ${writers.length === 0 ? 'no task was working' : names(writers)} worked, inside the claim of ${names(f.holders)}`;
    };
    deps.inbox.notice({
      projectId: project.id,
      taskId: null,
      key:
        single === undefined
          ? foreignNoticeBulkKey(site.scope)
          : foreignNoticeKey(site.scope, single.path),
      tone: 'info',
      line:
        single === undefined
          ? `${String(fresh.length)} writes inside another task's claim`
          : `A write inside another task's claim: ${single.path}`,
      body: `${listed.map(line).join('\n')}${fresh.length > listed.length ? `\n…and ${String(fresh.length - listed.length)} more` : ''}\nNothing is asked of you: the holder's gate or merge shows it if the two edits clash.`,
      decision: {
        by: CardDecider.Rule,
        rule: DecisionRule.StrayWrite,
        confidence: null,
        undo: { state: 'final', reason: 'Nothing was changed: 10db left the files as they are' },
      },
    });
  }

  const leftNote = (runs: readonly EndedRun[]): string =>
    `\nLeft by the failed ${runs.length === 1 ? 'run' : 'runs'} of ${runs.map((run) => `"${run.title}"`).join(' and ')}, which named it`;

  /** When the file was last written, for the card's body; null when it can't be read. */
  function writtenAt(site: Site, rel: string): Date | null {
    try {
      return new Date(lstatSync(join(site.root, rel)).mtimeMs);
    } catch {
      return null;
    }
  }

  // Each path's recent distinct stamps per checkout, so a file rewritten again and again is not offered Trust.
  const stampHistory = new Map<string, { sha: string; at: number }[]>();
  /** Records the stamp of a path being carded and says whether `CHURN_STAMPS` different versions of it were seen within `CHURN_WINDOW_MS`. */
  function keepsChanging(site: Site, rel: string, sha: string | null): boolean {
    if (sha === null) return false;
    const key = `${site.root}\0${rel}`;
    const now = deps.clock.now().getTime();
    for (const [other, list] of stampHistory)
      if (now - (list.at(-1)?.at ?? 0) >= CHURN_WINDOW_MS) stampHistory.delete(other);
    const recent = (stampHistory.get(key) ?? []).filter((e) => now - e.at < CHURN_WINDOW_MS);
    if (recent.at(-1)?.sha !== sha) recent.push({ sha, at: now });
    stampHistory.set(key, recent);
    return recent.length >= CHURN_STAMPS;
  }

  const labelled = (site: Site, rel: string): string =>
    site.worktree === null ? rel : `${site.worktree}: ${rel}`;

  async function raise(
    project: ProjectDto,
    site: Site,
    strays: readonly string[],
    candidates: readonly WorkstreamId[],
    owner: WorkstreamId | null,
    /** The pass's lanes that were working when the write was seen, which the card names. */
    working: readonly PassLane[] = [],
    /** What changed in a path, such as the config keys, shown under its name. */
    notes: ReadonlyMap<string, string> = new Map(),
    /** The sha256 already read for a path (null: unreadable), so its card stamps the text that was judged. */
    stamps: ReadonlyMap<string, string | null> = new Map(),
    /** For a path whose change a task committed, the commit that task started from. */
    since: ReadonlyMap<string, string> = new Map(),
  ): Promise<string[]> {
    const raised = withoutTrusted(project, site, strays, stamps);
    if (raised.length === 0) return raised;
    const guarded = await guardrailDiffs(site, raised, stamps, since);
    const runs =
      raised.length > LEFT_BY_MAX_PATHS ? [] : retryableFailedRuns(project, site.batchId);
    const left = leftBy(raised, site.root, runs, (rel) => {
      try {
        return lstatSync(join(site.root, rel)).mtimeMs;
      } catch {
        return null;
      }
    });
    const workstreamId = owner ?? (candidates.length === 1 ? (candidates[0] ?? null) : null);
    const titles = working.map((lane) => lane.title);
    const during =
      titles.length === 0
        ? ''
        : `\nWritten while ${titles.join(' and ')} ${titles.length === 1 ? 'was' : 'were'} working`;
    // A write that can change what runs gets its own card, so a bulk card never buries it.
    const { sensitive, ordinary: unguarded } = splitSensitive(raised, (rel) => rel);
    // Any other path is the lane's own work or the builder's hand edit, and committing it or a claim over
    // it settles it: it asks nothing, so it is a notice. A guardrail path is still the builder's card.
    // A builder who set this rule to ask (Ask Me Next Time in Activity) gets those writes as cards again.
    const asking = isRuleAsking(db, project.id, DecisionRule.StrayWrite);
    const ordinary = unguarded.filter((rel) => asking || isGuardrailPath(rel));
    noteQuietStrays(
      project,
      site,
      unguarded.filter((rel) => !asking && !isGuardrailPath(rel)),
      left,
      during,
    );
    const single = (rel: string): void => {
      const note = notes.get(rel);
      // A failed run that named the path as it failed, written no later than it failed, left it: the card names that
      // run first. The lanes running now stay candidates, so the card still can't close while one of them runs.
      const leavers = left.get(rel) ?? [];
      const leaver = leavers.length === 1 ? (leavers[0]?.id ?? null) : null;
      const named = [
        ...new Set([
          ...leavers.map((run) => run.id),
          ...(owner === null ? [] : [owner]),
          ...candidates,
        ]),
      ];
      // A path on the guardrail list is a card with the file's diff, and Keep or Revert.
      const shown = guarded.get(rel);
      // The version the card would trust: read once, so the churn check and the card judge the same bytes.
      const known =
        shown !== undefined
          ? shown.sha
          : stamps.has(rel)
            ? (stamps.get(rel) ?? null)
            : stampFile(site.root, rel);
      // Trust This Version only helps for content that holds still; the guardrail cards (Keep and Revert,
      // with the diff) and the foreign-claim card (Keep It) are not judged by it.
      const churning = shown === undefined && keepsChanging(site, rel, known);
      flagStamped(
        site,
        rel,
        {
          projectId: project.id,
          workstreamId: leavers.length === 0 ? workstreamId : leaver,
          tier: CardTier.Ask,
          urgency: Urgency.High,
          closesWhen: BY_ANSWER,
          decision: decidedByBuilder(BuilderOwns.Guardrails),
          // A path the rule would have left to a notice is a card only because the rule asks.
          ...(asking && !isGuardrailPath(rel) && !sensitive.includes(rel)
            ? { sentUp: DecisionRule.StrayWrite }
            : {}),
          title: shown === undefined ? STRAY_TITLE : guardrailStrayTitle(shown.label),
          brief:
            shown === undefined
              ? strayBrief(rel, leavers.length > 0)
              : guardrailStrayBrief(shown.label, rel),
          body: `${labelled(site, rel)}${leavers.length === 0 ? during : leftNote(leavers)}${note === undefined ? '' : `\n${note}`}${
            shown === undefined
              ? `\n\n${strayExplanation(rel, writtenAt(site, rel), known !== null, churning)}`
              : ''
          }`,
          detail: {
            ...cardType(shown === undefined ? CardType.StrayWrite : CardType.GuardrailStray),
            ...blockDetail([{ text: rel, note: null }]),
            path: rel,
            candidates: leavers.length === 0 ? [...candidates] : named,
            ...(isSensitivePath(rel) ? sensitiveDetail : {}),
            ...(shown === undefined ? {} : { [GUARDRAIL_DIFF_DETAIL]: shown.diff.detail }),
          },
          ...(shown === undefined
            ? {
                // Dismiss leaves the file as it is and trusts nothing, so it is the answer to recommend.
                recommendation: describeStray(rel).recommendDismiss ? TrustChoice.Dismiss : null,
                ...(churning
                  ? {
                      options: [DISMISS_OPTION],
                    }
                  : {}),
              }
            : {
                // A committed change has no Revert: putting back `HEAD` would write the same bytes.
                options: guardrailStrayOptions(shown.diff.tracked).filter(
                  (option) => !since.has(rel) || option.label !== GuardrailStrayChoice.Revert,
                ),
              }),
          foldKey: strayFoldKey(site.scope, rel),
        },
        TrustChoice.Trust,
        known,
      );
    };
    sensitive.forEach(single);
    // A path a failed run named gets a card of its own, so the bulk card never blames the running lanes for it.
    ordinary.filter((rel) => left.has(rel)).forEach(single);
    const unnamed = ordinary.filter((rel) => !left.has(rel));
    if (unnamed.length > STRAY_BULK_THRESHOLD) {
      const listed = unnamed.slice(0, BULK_LISTED);
      deps.inbox.flag({
        projectId: project.id,
        workstreamId,
        tier: CardTier.Ask,
        urgency: Urgency.High,
        closesWhen: BY_ANSWER,
        decision: decidedByBuilder(BuilderOwns.Guardrails),
        ...(asking && unnamed.some((rel) => !isGuardrailPath(rel))
          ? { sentUp: DecisionRule.StrayWrite }
          : {}),
        title: strayBulkTitle(unnamed.length),
        brief: strayBulkBrief(unnamed.length),
        body: `${listed.map((rel) => labelled(site, rel)).join('\n')}\n…and ${String(unnamed.length - listed.length)} more${during}`,
        detail: {
          ...cardType(CardType.StrayWrite),
          count: unnamed.length,
          paths: listed,
          candidates: [...candidates],
        },
        foldKey: bulkFoldKey(site.scope),
      });
      return raised;
    }
    unnamed.forEach(single);
    return raised;
  }

  /**
   * The failed runs in the checkout that Retry can still pick up (the task is open and this is its run), with what
   * each said as it failed: its failure reason, its last handoff's progress, code state and continuity (not its
   * objective, which names the files it was asked to touch), and the calls it skipped. A run of a finished or
   * cancelled task owns nothing (`couldBeOwned`), and a run a newer one replaced can't be retried. The row's last
   * update stands for when it failed.
   */
  function retryableFailedRuns(project: ProjectDto, batchId: BatchId | null): EndedRun[] {
    return listRetryableFailedRuns(db, project.id)
      .filter((ws) => placeBatchOf(ws) === batchId)
      .map((ws) => {
        const handoff = latestHandoff(db, ws.id)?.content;
        return {
          id: ws.id,
          title: ws.taskTitle,
          failedAt: Date.parse(ws.updatedAt),
          texts: [
            ws.failureReason ?? '',
            ...(handoff === undefined
              ? []
              : stringLeaves([handoff.progress, handoff.codeState, handoff.continuity])),
            ...listSkipsForWorkstream(db, ws.id).map((skip) => skip.summary),
          ],
        };
      });
  }

  /**
   * Whether the checkout a batch id names (null: Your folder) is the one the pass works in: its
   * batch's copy once it has one, else Your folder.
   */
  function isPassCheckout(pass: PassDto, batchId: BatchId | null): boolean {
    return getBatch(db, pass.batchId).worktreePath !== null
      ? batchId === pass.batchId
      : batchId === null;
  }

  /**
   * The project as a checkout's writes are classified: in the checkout a pass works in, the pass's own
   * areas (the whole-project page for a pass of one); any other batch's worktree and every other time,
   * the project's.
   */
  function forCheckout(project: ProjectDto, batchId: BatchId | null): ProjectDto {
    const pass = findOpenPass(db, project.id);
    return pass && isPassCheckout(pass, batchId)
      ? { ...project, areas: [...passAreasOf(db, pass.id)] }
      : project;
  }

  /**
   * The lanes of the project's pass, while one holds its tasks (open, closing or abandoning), when
   * `batchId` names the checkout the pass works in (its copy, or null for Your folder while it has
   * none): the pass works there alone. Null otherwise. A lane counts as
   * working while it runs, when it is `ending` (its session's end is being read) with its turn still
   * open, and when its last turn ended so recently that a write it made may have waited out the
   * batch window since. A warm session that closes between turns made no write: its agent was not
   * working.
   */
  function passLanes(
    project: ProjectDto,
    batchId: BatchId | null,
    ending: WorkstreamId | null = null,
  ): PassLane[] | null {
    const pass = findOpenPass(db, project.id);
    if (!pass) return null;
    if (!isPassCheckout(pass, batchId)) return null;
    const recent = new Date(deps.state.now()).getTime() - batchMs - TURN_END_SLACK_MS;
    const tasks = listPassTasks(db, pass.id);
    const held = activeClaimsOf(
      db,
      tasks.flatMap((task) => (task.workstreamId === null ? [] : [task.workstreamId])),
    );
    return tasks.flatMap((task) => {
      if (task.workstreamId === null) return [];
      const ws = getWorkstreamRow(db, task.workstreamId);
      const latest = latestPassTurn(db, task.id);
      const endedAt = latest?.endedAt ?? null;
      return [
        {
          id: ws.id,
          title: task.title,
          working:
            ws.state === WorkstreamState.Running ||
            (ws.id === ending && latest !== undefined && endedAt === null) ||
            (endedAt !== null && new Date(endedAt).getTime() >= recent),
          claims: (held.get(ws.id) ?? []).map((c) => ({ kind: c.kind, name: c.name })),
        },
      ];
    });
  }

  /**
   * `paths` without each that still holds what the project's pass accounts for in the checkout `root`
   * (`accountedAt`): a shared change its turn kept and whose hold let the area go is no write made in it. The content must be the one the database recorded,
   * and the mode the one its commit holds. An entry counts as
   * held only when its mode and content both match, so an executable bit or a link holding the same
   * bytes is a write. A sensitive path is kept, as is every path when git can't read either side.
   */
  async function withoutAccounted(
    project: ProjectDto,
    root: string,
    paths: readonly string[],
    lanes: readonly PassLane[],
  ): Promise<string[]> {
    // With no lane working, `passWrites` cards no write outside every claim: nothing is worth a read.
    if (!lanes.some((lane) => lane.working)) return [...paths];
    const pass = findOpenPass(db, project.id);
    if (!pass) return [...paths];
    const accounted = accountedAt({
      shared: listSharedChanges(db, pass.id),
    });
    const named = paths.filter((rel) => accounted.has(rel) && !isSensitivePath(rel));
    if (named.length === 0) return [...paths];
    const byCommit = new Map<string, string[]>();
    for (const rel of named) {
      const at = accounted.get(rel)?.at;
      if (at !== undefined) byCommit.set(at, [...(byCommit.get(at) ?? []), rel]);
    }
    const same = new Set<string>();
    try {
      const onDisk = new Map((await deps.git.hashOnDisk(root, named)).map((f) => [f.path, f]));
      for (const [at, group] of byCommit)
        for (const kept of await deps.git.blobsAt(root, at, group)) {
          const disk = onDisk.get(kept.path);
          const want = accounted.get(kept.path);
          if (disk === undefined || want === undefined) continue;
          if (disk.blob === want.blob && disk.mode === kept.mode) same.add(kept.path);
        }
    } catch (error) {
      deps.logger.warn({ root, err: String(error) }, 'could not read what the pass recorded');
      return [...paths];
    }
    return paths.filter((rel) => !same.has(rel));
  }

  /**
   * Strays among `paths` against the claims of the workstreams in `claimStates`, plus any in `alsoHeldBy`.
   * Area claims and per-copy hazard claims count from the batch's workstreams in a worktree and from the project's
   * workstreams outside any worktree in the main checkout; the other hazard claims always count from the project's,
   * since that hazard names something the worktrees share.
   */
  function straysIn(
    project: ProjectDto,
    batchId: BatchId | null,
    paths: readonly string[],
    claimStates: readonly WorkstreamState[],
    alsoHeldBy: WorkstreamId | null,
  ): { strays: string[]; candidates: WorkstreamId[] } {
    const isPerCopy = perCopyClaims(project);
    const inScope = (ws: WorkstreamPlace) => placeBatchOf(ws) === batchId;
    // Every state asked for here is an active one, so one read of the active runs answers both lists.
    const places = listWorkstreamPlaces(db, { states: ACTIVE_STATES, projectId: project.id });
    const holders = places.filter((ws) => claimStates.includes(ws.state));
    const ids = holders.map((ws) => ws.id);
    const areaHolders = new Set(holders.filter(inScope).map((ws) => ws.id));
    if (alsoHeldBy) {
      areaHolders.add(alsoHeldBy);
      if (!ids.includes(alsoHeldBy)) ids.push(alsoHeldBy);
    }
    const held = activeClaimsOf(db, ids);
    const claims = ids.flatMap((id) =>
      (held.get(id) ?? [])
        .filter((c) => !isPerCopy(c) || areaHolders.has(id))
        .map((c) => ({ kind: c.kind, name: c.name })),
    );
    const candidates = places
      .filter((ws) => WATCHED_STATES.includes(ws.state) && inScope(ws))
      .map((ws) => ws.id);
    return { strays: findStrays(paths, project, claims), candidates };
  }

  /** The unfinished runs of the project working in the checkout of `batchId` (null: the project's own). */
  function lanesInCheckout(projectId: ProjectId, batchId: BatchId | null): WorkstreamId[] {
    return listWorkstreamPlaces(db, { states: ACTIVE_STATES, projectId })
      .filter((ws) => placeBatchOf(ws) === batchId)
      .map((ws) => ws.id);
  }

  /**
   * `strays` less each path a paused run wrote during its own sessions: a run that pauses on a claim, hazard or
   * lane wait goes back to the queue holding no claims but keeps its uncommitted edits in the checkout, and
   * those are still its own work, whatever claims it held when it wrote them. A path counts when it was last
   * written while a session of one of `lanes` that is not running now was open, so a write between or after
   * the sessions (the builder's, or a session outside 10db) is still a stray. A running lane is judged as
   * before: its write outside its claims is carded. Only lanes working in this checkout belong in `lanes`.
   */
  function withoutPausedWrites(
    root: string,
    strays: readonly string[],
    lanes: readonly WorkstreamId[],
  ): string[] {
    if (strays.length === 0) return [...strays];
    const now = deps.clock.now().getTime();
    const windows = lanes
      .filter((lane) => !LANE_STATES.includes(getWorkstreamRow(db, lane).state))
      .flatMap((lane) =>
        listSessions(db, lane).map((session) => ({
          from: Date.parse(session.startedAt),
          until: session.endedAt === null ? now : Date.parse(session.endedAt),
        })),
      );
    if (windows.length === 0) return [...strays];
    const own = new Set(
      findWrittenDuring(strays, windows, (rel) => {
        try {
          return Math.floor(lstatSync(join(root, rel)).mtimeMs);
        } catch {
          return null;
        }
      }),
    );
    return strays.filter((rel) => !own.has(rel));
  }

  /**
   * `foreign` less each path whose bytes and mode are what an active lane's own commits made it at its branch
   * tip: a lane's committed work went through the commit tool's claim check, so the file is its own work,
   * whichever lane's claim covers it now. Only a path the lane's commits changed counts (its blob at the tip
   * differs from the one where the lane left its base), so restoring a file to the base's bytes is still a
   * write. A sensitive path stays, and so does every path when git can't answer.
   */
  async function withoutCommitted<T extends { readonly path: string }>(
    root: string,
    foreign: readonly T[],
    lanes: readonly WorkstreamPlace[],
  ): Promise<T[]> {
    const named = foreign.map((f) => f.path).filter((rel) => !isSensitivePath(rel));
    if (named.length === 0) return [...foreign];
    let same: Set<string>;
    try {
      same = await pathsLanesCommitted(
        deps.git,
        db,
        root,
        lanes.map((lane) => lane.id),
        named,
      );
    } catch (error) {
      deps.logger.warn({ root, err: String(error) }, 'could not read what the lanes committed');
      return [...foreign];
    }
    return foreign.filter((f) => !same.has(f.path));
  }

  /**
   * Writes inside a claim none of whose holders wrote it, attributed to the lanes running when it was
   * written (`writtenWhile`); a path with no record of its write is judged by the lanes running now.
   */
  async function raiseForeign(
    project: ProjectDto,
    site: Site,
    batchId: BatchId | null,
    paths: readonly string[],
    writtenWhile: ReadonlyMap<string, readonly WorkstreamId[]>,
  ): Promise<void> {
    if (paths.length === 0) return;
    const isPerCopy = perCopyClaims(project);
    const places = listWorkstreamPlaces(db, { states: ACTIVE_STATES, projectId: project.id });
    const held = activeClaimsOf(
      db,
      places.map((ws) => ws.id),
    );
    const holders: ClaimHolder[] = places.map((ws) => ({
      id: ws.id,
      // A lane in another checkout holds its claims but isn't writing here, so a write into them is foreign.
      running: LANE_STATES.includes(ws.state) && placeBatchOf(ws) === batchId,
      claims: (held.get(ws.id) ?? [])
        .filter((c) => !isPerCopy(c) || placeBatchOf(ws) === batchId)
        .map((c) => ({ kind: c.kind, name: c.name })),
    }));
    const untrusted = new Set(withoutTrusted(project, site, paths));
    const found = findForeignClaimWrites(
      paths.filter((path) => untrusted.has(path)),
      project,
      holders,
      (path) => {
        const writers = writtenWhile.get(path);
        return writers === undefined ? undefined : new Set(writers);
      },
    );
    const foreign = await withoutCommitted(site.root, found, places);
    if (foreign.length === 0) return;
    const runningNow = holders.filter((h) => h.running).map((h) => h.id);
    const writersOf = (path: string): WorkstreamId[] => [...(writtenWhile.get(path) ?? runningNow)];
    const only = (ids: readonly WorkstreamId[]): WorkstreamId | null =>
      ids.length === 1 ? (ids[0] ?? null) : null;
    for (const { path, holders: claimedBy } of foreign.slice(0, BULK_LISTED))
      deps.logger.info(
        {
          projectId: project.id,
          path,
          claimedBy,
          claims: claimedBy.map((id) => ({
            lane: id,
            held: (held.get(id) ?? []).map((c) => `${c.kind}:${c.name}@${c.createdAt}`),
          })),
          writtenAt: writtenAt(site, path)?.toISOString() ?? null,
          writers: writersOf(path),
        },
        "write inside another task's claim",
      );
    const { sensitive, ordinary: unguarded } = splitSensitive(foreign, (f) => f.path);
    // Only a write that can change what runs, or that the builder set this rule to ask about, is a card;
    // any other path settles when its writer commits or the claim ends, so it is a notice.
    const asking = isRuleAsking(db, project.id, DecisionRule.StrayWrite);
    const ordinary = unguarded.filter((f) => asking || isGuardrailPath(f.path));
    noteQuietForeign(
      project,
      site,
      unguarded.filter((f) => !asking && !isGuardrailPath(f.path)),
      writersOf,
    );
    const single = ({ path, holders: claimedBy }: (typeof foreign)[number]): void => {
      const writers = writersOf(path);
      flagStamped(
        site,
        path,
        {
          projectId: project.id,
          workstreamId: only(writers),
          tier: CardTier.Ask,
          urgency: Urgency.High,
          closesWhen: BY_ANSWER,
          decision: decidedByBuilder(BuilderOwns.Guardrails),
          title: FOREIGN_CLAIM_TITLE,
          brief: foreignBrief(path),
          body: labelled(site, path),
          detail: {
            ...cardType(CardType.ForeignClaimWrite),
            ...blockDetail([{ text: path, note: null }]),
            path,
            candidates: writers,
            claimedBy,
            ...(isSensitivePath(path) ? sensitiveDetail : {}),
          },
          foldKey: strayFoldKey(site.scope, path),
        },
        TrustChoice.Keep,
      );
    };
    sensitive.forEach(single);
    if (ordinary.length > STRAY_BULK_THRESHOLD) {
      const listed = ordinary.slice(0, BULK_LISTED).map((f) => f.path);
      const writers = [...new Set(ordinary.flatMap((f) => writersOf(f.path)))];
      deps.inbox.flag({
        projectId: project.id,
        workstreamId: only(writers),
        tier: CardTier.Ask,
        urgency: Urgency.High,
        closesWhen: BY_ANSWER,
        decision: decidedByBuilder(BuilderOwns.Guardrails),
        title: foreignBulkTitle(ordinary.length),
        brief: foreignBulkBrief(ordinary.length),
        body: `${listed.map((rel) => labelled(site, rel)).join('\n')}\n…and ${String(ordinary.length - listed.length)} more`,
        detail: { count: ordinary.length, paths: listed, candidates: writers },
        foldKey: foreignBulkFoldKey(site.scope),
      });
      return;
    }
    ordinary.forEach(single);
  }

  /** The recent answered Allow Edit cards that allowed one write, oldest first. */
  const answeredEditCards = (projectId: ProjectId) =>
    cardAllowances(
      listInbox(db, { states: [...ANSWERED_STATES], projectId, recent: ANSWERED_CARDS_READ }),
    ).reverse();

  // The allow-once cards a write has used, so one card excuses one write; the cards answered before this
  // watcher started are used up, since they allowed writes it never saw. Each project's own latest answered
  // cards are read, as allowedWrites reads them; a read across every project could miss a card that is old
  // among all of them yet still among its own project's latest.
  // A folded card allows one write for each lane it targets, so a use is a card and a lane.
  // The allow-once cards that excused a write whose file was still changing, without being used: a second
  // such write under the same card is carded (allowedWrites).
  const settling = new Set<string>();
  const usedCards = new Set<string>(
    listActiveProjects(db).flatMap((p) =>
      cardUseKeys(
        listInbox(db, {
          states: [...ANSWERED_STATES],
          projectId: p.id,
          recent: ANSWERED_CARDS_READ,
        }),
      ),
    ),
  );
  // The write each excused path last showed for the lane whose card excused it, by checkout, path and lane: a
  // write seen again unchanged, in a later batch, is the one its card already excused, and a different one
  // is not. It excuses nothing for another lane, and goes when its lane's run ends.
  // Kept in the database too, so a restarted daemon still excuses the write a card allowed before it: the
  // cards answered before it started count as used, which alone would card that write again at the step end.
  const excusedWrites = loadExcusedWrites();
  /** Files 10db itself wrote, by checkout and path, with their stamp (`writeStamp`) just after. */
  const daemonWrites = new Map<string, string>();
  const daemonKey = (root: string, path: string): string => `${root}\0${path}`;

  function loadExcusedWrites(): Map<string, ExcusedWrite> {
    const stored = getAppSetting(db, EXCUSED_WRITES_SETTING);
    const map = new Map<string, ExcusedWrite>();
    if (!Array.isArray(stored)) return map;
    for (const entry of stored) {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue;
      const value: unknown = entry[1];
      if (typeof value !== 'object' || value === null) continue; // an entry with no lane excuses nobody
      const { stamp, workstreamId, useKey } = value as Record<string, unknown>;
      const lane = WorkstreamId.safeParse(workstreamId);
      if (typeof stamp !== 'string' || !lane.success || typeof useKey !== 'string') continue;
      map.set(entry[0], { stamp, workstreamId: lane.data, useKey });
    }
    return map;
  }

  function persistExcusedWrites(): void {
    deps.state.write((ctx) => {
      setAppSetting(
        ctx,
        EXCUSED_WRITES_SETTING,
        [...excusedWrites].map(([key, { stamp, workstreamId, useKey }]) => [
          key,
          { stamp, workstreamId, useKey },
        ]),
      );
    });
  }

  /**
   * `paths` without the files 10db itself wrote in `root` that nobody has written since; one written
   * since is forgotten, so it is judged as any write.
   */
  async function withoutDaemonWrites(root: string, paths: readonly string[]): Promise<string[]> {
    if (daemonWrites.size === 0) return [...paths];
    const kept: string[] = [];
    for (const rel of paths) {
      const key = daemonKey(root, rel);
      const stamp = daemonWrites.get(key);
      if (stamp !== undefined && (await writeStamp(root, rel)) === stamp) continue;
      daemonWrites.delete(key);
      kept.push(rel);
    }
    return kept;
  }

  /** What names a lane's excused write to `path` in `root`. */
  const excusedKey = (root: string, path: string, lane: WorkstreamId): string =>
    `${root}\0${path}\0${lane}`;

  /** Records that `write` was excused, keeping the latest few entries. */
  function excuse(key: string, write: ExcusedWrite): void {
    excusedWrites.delete(key);
    excusedWrites.set(key, write);
    while (excusedWrites.size > MAX_EXCUSED_WRITES) {
      const oldest = excusedWrites.keys().next();
      if (oldest.done) break;
      excusedWrites.delete(oldest.value);
    }
    persistExcusedWrites();
  }

  /**
   * Forgets the excused writes of every lane whose run is over (done, failed or cancelled) or that is gone.
   * A lane still mid-run keeps its own, in every state it passes through between sessions: QUEUED between
   * steps and after a send-back or a restart's recovery, PAUSED_LIMIT.
   */
  function forgetEndedLanes(): void {
    if (excusedWrites.size === 0) return;
    const active = activeIds();
    let forgot = false;
    for (const [key, write] of excusedWrites) {
      if (active.has(write.workstreamId)) continue;
      excusedWrites.delete(key);
      forgot = true;
    }
    if (forgot) persistExcusedWrites();
  }

  /**
   * Forgets each excused deletion in `root` whose file is there again (of `paths` only, when given): the
   * deletion it excused is undone, so a later one is another write its card never allowed.
   */
  function forgetRestored(root: string, paths?: readonly string[]): void {
    if (excusedWrites.size === 0) return;
    const named = paths === undefined ? null : new Set(paths);
    let forgot = false;
    for (const [key, write] of excusedWrites) {
      if (!isDeletionStamp(write.stamp)) continue;
      const [keyRoot = '', path = ''] = key.split('\0');
      if (keyRoot !== root || (named !== null && !named.has(path))) continue;
      if (!existsAsEntry(join(root, path))) continue;
      excusedWrites.delete(key);
      forgot = true;
    }
    if (forgot) persistExcusedWrites();
  }

  /**
   * The paths among `paths` that a permission card, or a rule one stored, allowed a lane among `lanes` to
   * write in `root`: the builder decided about that exact write when they answered its Allow Edit card, so
   * the stray-write card would only repeat it. An allow-once card excuses the next write to its file and
   * is then used, and its write's stamp recorded for the card's lane; a later write no card allowed still
   * cards. The live batch and the step end both go through here, so a write excused by one is excused
   * unchanged by the other (a deletion while the file stays gone), and a later write the live batch never
   * saw is carded at the step end.
   */
  async function allowedWrites(
    projectId: ProjectId,
    root: string,
    paths: readonly string[],
    lanes: readonly WorkstreamId[],
  ): Promise<Set<string>> {
    const allowed = new Set<string>();
    if (paths.length === 0 || lanes.length === 0) return allowed;
    forgetEndedLanes();
    const named = <T extends { path: string }>(list: readonly T[]) =>
      list.flatMap((a) => {
        const rel = relativeIn(root, a.path);
        return rel === null ? [] : [{ rel, a }];
      });
    // The cards and rules that allow a write by one of `scope`, as they are when this is called.
    const allowancesOf = (scope: readonly WorkstreamId[]) => {
      const cardsOf = named(
        answeredEditCards(projectId).filter(
          (a) => a.workstreamId !== null && scope.includes(a.workstreamId),
        ),
      );
      return {
        cards: cardsOf,
        standing: [
          ...cardsOf.filter(({ a }) => a.standing),
          ...(scope.length === 0
            ? []
            : named(ruleAllowances(listLanePermissionRules(db, projectId, scope)))),
        ],
      };
    };
    let { cards, standing } = allowancesOf(lanes);
    const keysOf = (path: string): string[] =>
      lanes.map((l) => excusedKey(root, path, l)).filter((k) => excusedWrites.has(k));
    const unusedCardsOf = (path: string) =>
      cards.filter(
        ({ rel, a }) =>
          rel === path && !a.standing && a.useKey !== null && !usedCards.has(a.useKey),
      );
    // A card withdrawn or a rule removed during a read allows nothing now, and a lane whose run ended
    // meanwhile has no card to use up or write to excuse. Called after every round of reads, so no
    // decision below uses a list made before one.
    const relist = (): void => {
      forgetEndedLanes();
      const active = activeIds();
      ({ cards, standing } = allowancesOf(lanes.filter((l) => active.has(l))));
    };
    // Reading a file to stamp it costs its whole content, so only a path a card or an excused write names
    // is read; any other write is carded as it is. The reads of a round run together, each within its time
    // budget, so a round waits for its slowest file and no longer than that. A card answered during the
    // first round names a path it did not read, so those paths are read together in a second round after
    // the relist. There are at most two rounds, so allowedWrites waits at most two budgets (STAMP_BUDGET_MS
    // each); a path whose card is answered only during the second round is not read and fails closed (it is
    // carded and the card stays unused). The decisions below then run with no await between them, against
    // the cards and lanes as they are after the last round.
    const reads = new Map<string, Awaited<ReturnType<typeof stampOrReason>>>();
    const needsRead = (p: string): boolean =>
      !reads.has(p) &&
      !standing.some(({ rel }) => rel === p) &&
      (keysOf(p).length > 0 || unusedCardsOf(p).length > 0);
    const readRound = async (): Promise<void> => {
      const round = await Promise.all(
        paths.filter(needsRead).map(async (p) => [p, await stampOrReason(root, p)] as const),
      );
      for (const [p, read] of round) reads.set(p, read);
      relist();
    };
    await readRound();
    if (paths.some(needsRead)) await readRound();
    for (const path of paths) {
      if (standing.some(({ rel }) => rel === path)) {
        allowed.add(path);
        continue;
      }
      // The decision is made against the excused writes and cards as they are now, not as they were before
      // the reads: another checkout's batch may have used a card or excused a write meanwhile.
      const keys = keysOf(path);
      const unusedCards = unusedCardsOf(path);
      if (keys.length === 0 && unusedCards.length === 0) continue;
      // A path with no read gained its card during the second round: it fails closed, as an unreadable file.
      const read = reads.get(path) ?? { reason: 'unreadable' as const };
      const stamp = 'stamp' in read ? read.stamp : null;
      if (stamp !== null && keys.some((k) => excusedWrites.get(k)?.stamp === stamp)) {
        allowed.add(path);
        continue;
      }
      if (stamp !== null && keys.length > 0) {
        // The file holds another write now: the one each entry excused is gone for good.
        for (const k of keys) excusedWrites.delete(k);
        persistExcusedWrites();
      }
      // A card that records the file its lane's allowed call makes excuses only that exact file: the watcher
      // can't tell which lane wrote it, but another lane's write to the same path is not what the builder
      // approved, and it leaves the card unused for the write that is. A card that asks for that exact write
      // with none recorded (a NotebookEdit, a file the broker couldn't read) excuses no settled write. A file
      // with no stamp goes on to the fail-closed handling below, which checks the write once it settles.
      const unused = unusedCards.find(
        ({ a }) =>
          a.expected === undefined ||
          (stamp === null
            ? a.expected !== null
            : a.expected !== null && stampMatchesExpected(stamp, a.expected)),
      );
      const lane = unused?.a.workstreamId;
      const use = unused?.a.useKey;
      if (lane == null || use == null) continue;
      if (stamp === null) {
        // A write that can't be told apart from the next one fails closed, so the card never excuses writes
        // without end: a path that can't be read, or is not a regular file (a directory, a link to one), is
        // carded and leaves the card unused; a file still changing is excused once without using the card,
        // which then excuses that write when it settles, and a second time it is still unsettled it is carded.
        if (!('reason' in read) || read.reason !== 'changing' || settling.has(use)) continue;
        settling.add(use);
        allowed.add(path);
        continue;
      }
      settling.delete(use);
      usedCards.add(use);
      // A deletion is remembered by its directory's stamp, which excuses it only while the file stays gone
      // and nothing else is added to or removed from that directory (forgetRestored, deletionStamp).
      excuse(excusedKey(root, path, lane), { stamp, workstreamId: lane, useKey: use });
      allowed.add(path);
    }
    return allowed;
  }

  /** Whether a card names the lane: as the workstream it targets, or as one of its candidates. */
  function names(item: InboxItemDto, lane: WorkstreamId): boolean {
    const candidates = item.detail?.['candidates'];
    return (
      item.targets.some((t) => t.workstreamId === lane) ||
      (Array.isArray(candidates) && candidates.includes(lane))
    );
  }

  /**
   * Resolves each open stray card that names `lane`, in the lane's own checkout, whose path a claim the lane
   * now holds covers. A lane can run before it holds the claim its work needs (a task with no areas launches
   * holding nothing, and takes one through request_claim), so the writes the watcher saw before the grant
   * were carded; once that lane holds a claim over them they are its own work. A claim granted to any other
   * lane, in this checkout or another, resolves nothing: that lane didn't make the write, so the card stays.
   * Sensitive paths stay carded. A bulk card resolves only when every path it lists is covered and not
   * sensitive and, when it lists fewer than it counts, nothing changed since the lane's base lies outside
   * every claim in the checkout (the lane's own and other watched lanes'), since the paths it leaves out
   * can't be read from the card. What counts as changed is the uncommitted changes plus the files of the
   * commits the lane itself made through the commit tool; the builder's commits, merges, pulls and other
   * lanes' commits are left out. The listed paths need the lane's own claims.
   */
  async function resolveCovered(lane: WorkstreamId): Promise<void> {
    if (stopped) return;
    const ws = getWorkstream(db, lane);
    const open = listInbox(db, { states: [InboxState.Open], projectId: ws.projectId }).filter(
      (item) => item.kind === InboxKind.Flag && isStrayCard(item) && names(item, lane),
    );
    if (open.length === 0) return;
    const project = forCheckout(getProject(db, ws.projectId), worktreeBatchOf(ws));
    const root = checkoutOf(db, ws);
    const site = siteOf(project, worktreeBatchOf(ws), root);
    // Every claim the lane holds counts in its own checkout, the one its per-copy claims are scoped to.
    const claims = activeClaims(db, lane).map((c) => ({ kind: c.kind, name: c.name }));
    const covered = (paths: readonly string[]): boolean =>
      paths.every((p) => !isGuardrailPath(p)) && findStrays(paths, project, claims).length === 0;
    let unlistedCovered: boolean | null = null;
    /**
     * Whether nothing the lane has changed since its base lies outside the claims, bar the sensitive paths
     * with cards of their own. The lane's own commits count: a write it committed through the commit tool
     * is gone from the working tree's status but is still a write outside every claim. A lane with no
     * recorded base has run no session, so its HEAD is the base.
     */
    const noStraysNow = async (): Promise<boolean> => {
      if (unlistedCovered !== null) return unlistedCovered;
      try {
        const base = getWorkstreamRow(db, lane).baseHead ?? 'HEAD';
        // Counted: every uncommitted change in the checkout, since an uncommitted write has no author, and the
        // files of the commits this lane made through the commit tool (its recorded commits, each carrying a
        // 10db-Op trailer). Left out: every other commit since the base, whether the builder made it, a merge
        // or pull brought it in, or another lane committed it through the commit tool. None of those is this
        // lane's to answer for, and whether a path counts as covered must not hang on whether the lane that
        // committed it still holds its claim. A path another watched lane's claim covers counts as covered.
        const mine = new Set(listWorkstreamCommitShas(db, lane));
        const ownCommits = (await deps.git.commitsSince(root, base)).filter((sha) => mine.has(sha));
        const committed = await Promise.all(
          ownCommits.map((sha) => deps.git.filesChangedBetween(root, `${sha}^`, sha)),
        );
        const changed = withoutBookkeeping(ws.projectId, root, [
          ...new Set([...committed.flat(), ...(await deps.git.changedPaths(root))]),
        ]);
        unlistedCovered =
          straysIn(
            project,
            worktreeBatchOf(ws),
            changed.filter((p) => !isSensitivePath(p)),
            WATCHED_STATES,
            lane,
          ).strays.length === 0;
      } catch {
        unlistedCovered = false;
      }
      return unlistedCovered;
    };
    for (const item of open) {
      if (isSingleStrayCard(item)) {
        const path = item.detail?.['path'];
        if (typeof path !== 'string' || isSensitiveStray(item) || !covered([path])) continue;
        if (withoutDuring(beforeExplanation(withoutVersion(item.body))) !== labelled(site, path))
          continue;
        deps.inbox.resolve(item.id, 'The task it names now holds a claim covering it.');
        continue;
      }
      const listed = item.detail?.['paths'];
      const count = item.detail?.['count'];
      if (!Array.isArray(listed) || listed.length === 0 || typeof count !== 'number') continue;
      if (!listed.every((p): p is string => typeof p === 'string') || !covered(listed)) continue;
      const lines = listed.map((p) => labelled(site, p));
      if (!item.body.startsWith(lines.join('\n'))) continue;
      if (count > listed.length && !(await noStraysNow())) continue;
      deps.inbox.resolve(item.id, 'The task it names now holds a claim covering every write.');
    }
  }

  /** The checkout a stray card's fold key scopes it to: null when the batch's worktree is gone. */
  function checkoutOfScope(scope: string): string | null {
    const batch = BatchId.safeParse(scope);
    if (batch.success) {
      try {
        return getBatch(db, batch.data).worktreePath;
      } catch {
        return null;
      }
    }
    const project = ProjectId.safeParse(scope);
    if (!project.success) return null;
    try {
      return getProject(db, project.data).repoPath;
    } catch {
      return null;
    }
  }

  /** Whether any workstream a stray card names, or any of its project's when it names none, is unfinished. */
  function couldBeOwned(item: InboxItemDto): boolean {
    const candidates = item.detail?.['candidates'];
    const named = new Set<WorkstreamId>(item.targets.map((t) => t.workstreamId));
    for (const c of Array.isArray(candidates) ? candidates : []) {
      const id = WorkstreamId.safeParse(c);
      if (id.success) named.add(id.data);
    }
    return anyCouldOwn(item.projectId, named);
  }

  /** Whether any of `named`, or any of the project's workstreams when it names none, is unfinished. */
  function anyCouldOwn(projectId: ProjectId, named: ReadonlySet<WorkstreamId>): boolean {
    // A named run that is gone is simply not read.
    const lanes = listWorkstreamPlaces(db, named.size > 0 ? { ids: [...named] } : { projectId });
    // A failed run of a task still open can be retried, so it could still own the write.
    return lanes.some(
      (lane) =>
        !isTerminal(lane.state) ||
        (lane.state === WorkstreamState.Failed && lane.taskStatus === TaskStatus.Open),
    );
  }

  /**
   * The strays among `rels` to card now: a path that can change what runs, a path whose card is open,
   * and an ordinary path that has waited `strayWaitMs` since it was first seen and that a workstream
   * could still own (else `resolveSettledStrays` would close its card at once). Every other ordinary
   * path waits, and is looked at again when its wait is over. A path of the batch that is no stray now
   * stops waiting.
   */
  function dueStrays(
    project: ProjectDto,
    site: Site,
    batchRels: readonly string[],
    rels: readonly string[],
    candidates: readonly WorkstreamId[],
  ): string[] {
    const now = deps.clock.now().getTime();
    const held = heldStrays.get(site.root) ?? new Map<string, HeldStray>();
    heldStrays.set(site.root, held);
    const strays = new Set(rels);
    for (const rel of batchRels) if (!strays.has(rel)) held.delete(rel);
    const due: string[] = [];
    for (const rel of rels) {
      if (
        isGuardrailPath(rel) ||
        findOpenByFoldKey(db, project.id, strayFoldKey(site.scope, rel)) !== undefined
      ) {
        held.delete(rel);
        due.push(rel);
        continue;
      }
      const seen = held.get(rel) ?? { seenAt: now, candidates };
      if (now - seen.seenAt < strayWaitMs) {
        held.set(rel, seen);
        continue;
      }
      held.delete(rel);
      if (anyCouldOwn(project.id, new Set(seen.candidates))) due.push(rel);
    }
    recheckStrays(site.root);
    return due;
  }

  /**
   * Sets the checkout's timer for its first held stray to come due, replacing any set before. When it
   * fires, every held path is read again, and the timer is set afresh for what still waits, whatever
   * that batch did: a path the clock says is not due yet is read again when it is. One already due
   * waited out a batch that failed, and is read again after another wait.
   */
  function recheckStrays(root: string): void {
    strayTimers.get(root)?.cancel();
    strayTimers.delete(root);
    const held = heldStrays.get(root);
    if (stopped || held === undefined || held.size === 0) return;
    const now = deps.clock.now().getTime();
    const first = Math.min(...[...held.values()].map((h) => h.seenAt + strayWaitMs));
    const timer = deps.clock.setTimeout(
      () => {
        strayTimers.delete(root);
        const still = heldStrays.get(root);
        if (stopped || still === undefined) return;
        const set = pending.get(root) ?? new Set<string>();
        for (const rel of still.keys()) set.add(rel);
        pending.set(root, set);
        void flush().then(() => {
          recheckStrays(root);
        });
      },
      Math.max(first > now ? first - now : strayWaitMs, batchMs),
    );
    strayTimers.set(root, timer);
  }

  /**
   * Closes each open "Write outside every claim" card there is nothing left to do about: its checkout is
   * gone; or its paths (every change in the checkout, for a bulk card that lists fewer than it counts) are
   * committed and clean; or no unfinished workstream could own the write. A write that can change what runs
   * stays carded until the builder answers it, whatever its workstreams did, unless its checkout is gone or
   * its file is back to what is committed (`resolveReturned`). Returns how many it closed.
   */
  async function resolveSettledStrays(): Promise<number> {
    let closed = await resolveReturned();
    for (const row of listOpenFlagRows(db)) {
      if (stopped) break;
      const scope = /^stray-write:([^:]+):/.exec(row.foldKey ?? '')?.[1];
      if (scope === undefined) continue;
      try {
        const item = getInboxItem(db, row.id);
        if (item.state !== InboxState.Open || !isStrayCard(item)) continue;
        const single = isSingleStrayCard(item);
        const detailPath = item.detail?.['path'];
        const listed = item.detail?.['paths'];
        const count = item.detail?.['count'];
        const paths: string[] | null = single
          ? typeof detailPath === 'string'
            ? [detailPath]
            : null
          : Array.isArray(listed) && listed.every((p): p is string => typeof p === 'string')
            ? listed
            : null;
        // A bulk card that lists fewer than it counts hides paths: only the whole checkout can vouch for them.
        const partial =
          !single && (paths === null || typeof count !== 'number' || count > paths.length);
        if (paths === null && !partial) continue;
        const root = checkoutOfScope(scope);
        let reason: string | null = null;
        if (root === null || !existsSync(root)) reason = 'Its checkout no longer exists.';
        else if (!isSensitiveStray(item) && !(paths ?? []).some(isGuardrailPath)) {
          if (!couldBeOwned(item)) reason = 'No unfinished task could own the write.';
          else if (
            (await deps.git.changedPaths(root, partial ? undefined : (paths ?? []))).length === 0
          )
            reason = 'Its paths are committed and clean.';
        }
        if (reason === null || isStopped()) continue;
        deps.inbox.resolve(item.id, reason);
        closed += 1;
      } catch (error) {
        deps.logger.warn(
          { cardId: row.id, err: String(error) },
          'could not check whether a stray card is settled',
        );
      }
    }
    return closed;
  }

  /** Logs a path dropped because it is Claude Code's bookkeeping, so the log shows what the list hides. */
  function logBookkeeping(
    projectId: ProjectId,
    root: string,
    rel: string,
    entries: readonly { writtenBy: string }[],
  ): void {
    deps.logger.info(
      { projectId, root, path: rel, writtenBy: entries.map((e) => e.writtenBy).join(' ') },
      'ignored a Claude Code bookkeeping write',
    );
  }

  /** Drops the files Claude Code writes for its own bookkeeping, which raise no card, and logs each one. */
  function withoutBookkeeping(
    projectId: ProjectId,
    root: string,
    paths: readonly string[],
  ): string[] {
    return paths.filter((rel) => {
      const ignored = ignoredBookkeepingWrite(root, rel);
      if (ignored) logBookkeeping(projectId, root, rel, [ignored]);
      return !ignored;
    });
  }

  /**
   * What a checkout's committed files are measured against: `bases`, the commits 10db merges into a batch's
   * copy from (the base branch as last fetched, the base the batch records, and where the copy's branch last
   * met the base branch; none for the main checkout), and `starts`, the commit each task working in the
   * checkout started from (null for a running one with none recorded).
   */
  interface Committed {
    readonly bases: readonly string[];
    readonly starts: readonly (string | null)[];
  }

  async function committedIn(
    projectId: ProjectId,
    batchId: BatchId | null,
    root: string,
  ): Promise<Committed> {
    const starts = lanesInCheckout(projectId, batchId).flatMap((lane) => {
      const { baseHead, state } = getWorkstreamRow(db, lane);
      // A run that has had no session has committed nothing.
      return baseHead === null && !LANE_STATES.includes(state) ? [] : [baseHead];
    });
    if (batchId === null) return { bases: [], starts };
    const batch = getBatch(db, batchId);
    const remote = `refs/remotes/origin/${batch.baseBranch}`;
    const met = await deps.git.mergeBase(root, 'HEAD', remote).catch(() => null);
    return { bases: [remote, batch.baseSha, met].filter((base) => base !== null), starts };
  }

  /** The mode and blob commit `rev` holds for the regular file `rel`; null when it holds none. */
  async function entryAt(root: string, rev: string, rel: string): Promise<string | null> {
    const [entry] = await deps.git.blobsAt(root, rev, [rel]);
    return entry?.blob && entry.mode?.startsWith('100') ? `${entry.mode} ${entry.blob}` : null;
  }

  /** A path with something to card: `since` is the commit to diff from when a task committed the change. */
  interface Differs {
    readonly since: string | null;
  }

  /**
   * Null when a file git reports as unchanged is what was committed with no task's change in it: HEAD holds it
   * as an incoming base does, or as every task working here found it. A task's own commit before its batch runs
   * is a change all the same. Anything git does not hold or can't be asked about differs.
   */
  async function committedFile(
    root: string,
    rel: string,
    { bases, starts }: Committed,
  ): Promise<Differs | null> {
    const unknown = { since: null };
    try {
      const head = await entryAt(root, 'HEAD', rel);
      if (head === null) return unknown;
      for (const base of bases)
        if ((await entryAt(root, base, rel).catch(() => null)) === head) return null;
      for (const start of starts) {
        if (start === null) return unknown;
        if ((await entryAt(root, start, rel)) !== head) return { since: start };
      }
      return null;
    } catch {
      return unknown;
    }
  }

  /**
   * `committedFile` for a path of a batch, which may be a directory: one is quiet when it holds at least one
   * file, git reports nothing under it and every file in it is quiet. An edit, a deletion and an untracked or
   * ignored file (`.env`, `.git/config`) always differ.
   */
  async function committedPath(
    root: string,
    rel: string,
    changed: ReadonlySet<string>,
    committed: Committed,
  ): Promise<Differs | null> {
    const differs = { since: null };
    if (!isRealDirectory(join(root, rel)))
      return changed.has(rel) ? differs : committedFile(root, rel, committed);
    const files = filesUnder(root, rel);
    if (files === null || files.length === 0) return differs;
    const reported = await deps.git.changedPaths(root, [rel]).catch(() => null);
    if (reported === null || reported.length > 0) return differs;
    for (const file of files)
      if ((await committedFile(root, file, committed)) !== null) return differs;
    return null;
  }

  /**
   * Closes each open card about one guardrail or sensitive file that is back to what is committed. A file still
   * holding the very content its card shows stays carded, however it was committed since. `only` limits the
   * check to the paths of one checkout's batch. Returns how many it closed.
   */
  async function resolveReturned(only?: {
    readonly scope: string;
    readonly paths: ReadonlySet<string>;
  }): Promise<number> {
    let closed = 0;
    for (const row of listOpenFlagRows(db)) {
      if (stopped) break;
      const scope = /^stray-write:([^:]+):/.exec(row.foldKey ?? '')?.[1];
      if (scope === undefined || (only !== undefined && scope !== only.scope)) continue;
      try {
        const item = getInboxItem(db, row.id);
        const path = item.detail?.['path'];
        if (item.state !== InboxState.Open || typeof path !== 'string') continue;
        if (row.foldKey !== strayFoldKey(scope, path)) continue;
        if (only !== undefined && !only.paths.has(path)) continue;
        if (!isSensitiveStray(item) && !isGuardrailPath(path)) continue;
        const root = checkoutOfScope(scope);
        if (root === null || !existsSync(root)) continue;
        const shown = stampOf(item.detail);
        if (shown !== null && stampFile(root, path) === shown) continue;
        if ((await deps.git.changedPaths(root, [path])).length > 0) continue;
        const batch = BatchId.safeParse(scope);
        const committed = await committedIn(item.projectId, batch.data ?? null, root);
        if ((await committedFile(root, path, committed)) !== null || isStopped()) continue;
        deps.inbox.resolve(item.id, 'The file is back to what is committed.');
        closed += 1;
      } catch (error) {
        deps.logger.warn(
          { cardId: row.id, err: String(error) },
          'could not check whether a carded file is back to what is committed',
        );
      }
    }
    return closed;
  }

  async function processBatch(
    root: string,
    allPaths: readonly string[],
    writtenWhile: ReadonlyMap<string, readonly WorkstreamId[]>,
  ): Promise<void> {
    const entry = watched.get(root);
    if (!entry) return;
    const { projectId, batchId } = entry;
    if (!existsSync(entry.root)) {
      deps.logger.warn({ projectId }, 'the watched repository is gone; stopped watching it');
      unwatch(root);
      return;
    }
    // Before git's filter, which drops a file restored as it was: an excused deletion ends when it comes back.
    forgetRestored(entry.root, allPaths);
    const paths = await withoutDaemonWrites(
      entry.root,
      withoutBookkeeping(projectId, entry.root, allPaths),
    );
    // A held path that is bookkeeping or 10db's own write now is no stray to wait on.
    const kept = new Set(paths);
    for (const rel of allPaths) if (!kept.has(rel)) heldStrays.get(entry.root)?.delete(rel);
    if (paths.length === 0) return;
    // Only what git still sees as changed now. This drops ignored files and directories. It also drops files
    // already committed through 10db's claim-checked commit, whose claims may have been released since the write.
    // A checkout git refuses to run in (a lane may have written its config) has a card of its own; its
    // sensitive paths are still flagged below.
    const changed = new Set(
      await deps.git.changedPaths(entry.root, paths).catch((error: unknown) => {
        if (error instanceof GitTrustError) return [];
        throw error;
      }),
    );
    const project = forCheckout(getProject(db, projectId), batchId);
    const reported = paths.filter((rel) => changed.has(rel));
    const site = siteOf(project, batchId, entry.root);
    const unclaimed = straysIn(project, batchId, reported, ACTIVE_STATES, null);
    const candidates = unclaimed.candidates;
    const strays = withoutPausedWrites(
      entry.root,
      unclaimed.strays,
      lanesInCheckout(projectId, batchId),
    );
    // Paths that can change what runs are flagged whatever the claims say, whether git reports them or not: a
    // claim over the whole repository covers a `.mcp.json` in it too. Claude Code's staging directory, as a
    // real directory, is its bookkeeping, and a sensitive directory holding only that is the `.claude/` a
    // session start made for it. Each one dropped as bookkeeping is logged.
    // A sensitive path that holds what is committed, with no task's change in it, is no lane's write.
    await resolveReturned({ scope: site.scope, paths: new Set(paths) });
    const hidden: string[] = [];
    const notes = new Map<string, string>();
    const stamps = new Map<string, string | null>();
    const since = new Map<string, string>();
    const committed = await committedIn(projectId, batchId, entry.root);
    for (const rel of paths) {
      if (changed.has(rel) && !isSensitivePath(rel)) continue;
      if (!isSensitivePath(rel) && !isInsideClaudeCodeBookkeeping(rel)) continue;
      if (isSensitivePath(rel)) {
        const differs = await committedPath(entry.root, rel, changed, committed);
        if (differs === null) continue;
        if (differs.since !== null) {
          since.set(rel, differs.since);
          notes.set(rel, 'A task working here committed this change');
        }
      }
      if (!existsAsEntry(join(entry.root, rel))) continue;
      const bookkeeping = bookkeepingAt(entry.root, rel);
      if (bookkeeping.length > 0) logBookkeeping(projectId, entry.root, rel, bookkeeping);
      else if (isSensitivePath(rel)) {
        const checksum = readSmallText(entry.root, rel, MAX_CHECKSUM_BYTES);
        if (checksum !== null && isLefthookChecksum(rel, checksum)) continue;
        if (isConfigFile(rel)) {
          const change = await configChanges(project, site, rel);
          if (change === null) continue;
          notes.set(rel, change.note);
          stamps.set(rel, change.sha);
        }
        hidden.push(rel);
      }
    }
    const lanes = passLanes(project, batchId);
    const inPass =
      lanes === null
        ? null
        : passWrites({
            project,
            lanes,
            strays: await withoutAccounted(project, entry.root, strays, lanes),
            foreign: reported.filter((rel) => !strays.includes(rel) && !hidden.includes(rel)),
          });
    const outside = new Set([...(inPass?.strays ?? strays), ...hidden]);
    const raisedFor = inPass === null ? candidates : inPass.working.map((lane) => lane.id);
    // A write the builder allowed through its permission card needs no second card.
    const allowed = await allowedWrites(projectId, entry.root, [...outside], raisedFor);
    // A directory the allowed write created holds only that write, so it is allowed with it. The files of
    // every such directory go through one allowedWrites call, so a batch makes at most two calls, whatever
    // the number of directories, and waits at most four budgets (STAMP_BUDGET_MS each) for its reads.
    const directories = [...outside].flatMap((rel) => {
      if (allowed.has(rel) || !isRealDirectory(join(entry.root, rel))) return [];
      const files = filesUnder(entry.root, rel);
      return files === null || files.length === 0 ? [] : [{ rel, files }];
    });
    const fileAllowed = await allowedWrites(
      projectId,
      entry.root,
      [...new Set(directories.flatMap(({ files }) => files))],
      raisedFor,
    );
    for (const { rel, files } of directories)
      if (files.every((f) => fileAllowed.has(f))) allowed.add(rel);
    await raise(
      project,
      site,
      dueStrays(
        project,
        site,
        paths,
        [...outside].filter((rel) => !allowed.has(rel)),
        raisedFor,
      ),
      raisedFor,
      null,
      inPass?.working,
      notes,
      stamps,
      since,
    );
    // The card each carded config now has, so its answer can be told from its withdrawal.
    for (const rel of notes.keys()) {
      const card = findOpenByFoldKey(db, projectId, strayFoldKey(site.scope, rel));
      const seen = seenConfigs.get(entry.root)?.get(rel);
      if (card && seen) seen.cardId = card.id;
    }
    await raiseForeign(
      project,
      site,
      batchId,
      inPass?.foreign.filter((rel) => !outside.has(rel)) ??
        reported.filter((rel) => !outside.has(rel)),
      writtenWhile,
    );
  }

  /**
   * Runs `work` after what is already queued for the checkout `root`. Each checkout has a queue of its own, so
   * a file that takes long to stamp holds up only the work behind it in its own checkout, never another
   * checkout's batches or another project's. With at most one batch waiting per checkout (see `flush`), work
   * queued there waits for at most the batch running and the one waiting, each with its stamp reads bounded
   * by four budgets (`processBatch`).
   */
  function onRoot(root: string, work: () => Promise<void>): Promise<void> {
    const queued = (queues.get(root) ?? Promise.resolve()).then(work);
    queues.set(root, queued);
    void queued.then(() => {
      if (queues.get(root) === queued) queues.delete(root);
    });
    return queued;
  }

  /**
   * Queues a batch run for each checkout with pending changes, unless one is already waiting to start there.
   * The run takes the checkout's pending changes when it starts, so events that arrive while an earlier batch
   * is still running join the one waiting run: a checkout never holds more than one batch waiting.
   */
  function flush(): Promise<void> {
    timer?.cancel();
    timer = null;
    for (const root of pending.keys()) {
      if (waiting.has(root)) continue;
      waiting.add(root);
      void onRoot(root, async () => {
        waiting.delete(root);
        const set = pending.get(root);
        pending.delete(root);
        const writtenWhile = writers.get(root);
        writers.delete(root);
        if (set === undefined) return;
        try {
          await processBatch(root, [...set].sort(), writtenWhile ?? new Map());
        } catch (error) {
          deps.logger.warn({ root, err: String(error) }, 'watcher batch failed');
        } finally {
          for (const rel of set)
            if (!pending.get(root)?.has(rel)) notHousekeeping.get(root)?.delete(rel);
        }
      });
    }
    // Settles when everything queued so far has, in every checkout.
    return Promise.all([...queues.values()]).then(() => undefined);
  }

  // Queued behind any batch in progress in the lane's checkout, so a card that batch raises is checked too;
  // outside the write that published the grant, since resolving a card is a write of its own. Only the lane
  // granted the claim can clear cards, and only its own.
  const unsubscribe =
    deps.bus?.subscribe((event) => {
      if (event.type !== EventType.ClaimAcquired || stopped) return;
      const lane = WorkstreamId.safeParse(event.data['workstreamId']);
      if (!lane.success) return;
      let root: string;
      try {
        root = checkoutOf(db, getWorkstream(db, lane.data));
      } catch (error) {
        deps.logger.warn({ err: String(error) }, 'could not re-check stray cards after a claim');
        return;
      }
      void onRoot(root, () =>
        resolveCovered(lane.data).catch((error: unknown) => {
          deps.logger.warn({ err: String(error) }, 'could not re-check stray cards after a claim');
        }),
      );
    }) ?? (() => undefined);

  /** Closes every project's stall card: events arrive again, or nothing is watched for them to matter. */
  function clearStallCards(): void {
    for (const project of listActiveProjects(db))
      clearEventStallCard({ state: deps.state, inbox: deps.inbox }, project.id);
  }

  /**
   * After a stall, queues every file git reports changed that was written since events were last heard, so a
   * write made while none were delivered is judged as a batch would have. A deletion has no write time and is
   * left to the step's end, which reads git's changes whole.
   */
  async function catchUpAfterStall(lastHeard: Date): Promise<void> {
    const since = lastHeard.getTime() - STALL_CATCH_UP_SLACK_MS;
    for (const root of [...watched.keys()]) {
      try {
        for (const rel of await deps.git.changedPaths(root)) {
          if (stopped || !watched.has(root)) break;
          let wrote: number;
          try {
            wrote = lstatSync(join(root, rel)).mtimeMs;
          } catch {
            continue;
          }
          if (wrote >= since) enqueue(root, rel);
        }
      } catch (error) {
        deps.logger.warn({ root, err: String(error) }, 'could not re-check a copy after a stall');
      }
    }
  }

  const probe =
    deps.probeDir === undefined
      ? null
      : createFileEventProbe({
          dir: deps.probeDir,
          watch,
          clock: deps.clock,
          logger: deps.logger,
          onStalled: (lastHeard) => {
            for (const projectId of new Set([...watched.values()].map((w) => w.projectId)))
              raiseEventStallCard({ inbox: deps.inbox }, { projectId, lastHeard });
          },
          onHeard: (stalledSince) => {
            clearStallCards();
            if (stalledSince !== null) void catchUpAfterStall(stalledSince);
          },
        });

  function sync(): void {
    if (stopped) return;
    runningByRoot = null;
    forgetEndedLanes();
    const wanted = new Map<string, { projectId: ProjectId; batchId: BatchId | null }>();
    for (const ws of listWorkstreamPlaces(db, { states: WATCHED_STATES })) {
      const root = placeRootOf(ws);
      if (!wanted.has(root))
        wanted.set(root, { projectId: ws.projectId, batchId: placeBatchOf(ws) });
    }
    // A checkout being removed stays watched until its pending writes are judged; `removing` ends the watch.
    for (const root of [...watched.keys()])
      if (!wanted.has(root) && !isBeingRemoved(root)) unwatch(root);
    for (const [root, { projectId, batchId }] of wanted) {
      if (watched.has(root) || isBeingRemoved(root) || !existsSync(root)) continue;
      try {
        const handle = watch(
          root,
          (rel) => {
            enqueue(root, rel);
          },
          (error) => {
            deps.logger.warn(
              { projectId, root, err: error.message },
              'file watcher failed; it restarts on the next lane change',
            );
            unwatch(root);
          },
        );
        watched.set(root, { projectId, batchId, root, handle });
        // Read now, not at the first batch, so the first change to the config is seen as one.
        const config = readSmallText(root, GIT_CONFIG_PATH, MAX_BOOKKEEPING_READ);
        if (config !== null)
          seenConfigs.set(
            root,
            new Map([[GIT_CONFIG_PATH, { baseline: config, carded: null, cardId: null }]]),
          );
      } catch (error) {
        deps.logger.warn({ projectId, root, err: String(error) }, 'could not watch the checkout');
      }
    }
    if (probe === null) return;
    if (watched.size > 0) probe.start();
    else {
      probe.stop();
      clearStallCards();
    }
  }

  async function removing(root: string): Promise<() => void> {
    const real = realRootOf(root);
    removals.set(real, (removals.get(real) ?? 0) + 1);
    const roots = [...watched.keys()].filter((at) => realRootOf(at) === real);
    // What was written before the removal is still there to read, so it is judged first.
    void flush();
    await Promise.all(roots.map((at) => queues.get(at) ?? Promise.resolve()));
    for (const at of roots) unwatch(at);
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      const others = (removals.get(real) ?? 1) - 1;
      if (others > 0) removals.set(real, others);
      else removals.delete(real);
      sync();
    };
  }

  return {
    sync,

    removing,

    async stepEnd(workstreamId) {
      const ws = getWorkstream(db, workstreamId);
      const batchId = worktreeBatchOf(ws);
      const project = forCheckout(getProject(db, ws.projectId), batchId);
      const root = checkoutOf(db, ws);
      if (!existsSync(root) || isBeingRemoved(root)) return [];
      // A file restored since its excused deletion is no longer in git's changes, so check every one here.
      forgetRestored(root);
      const changed = await withoutDaemonWrites(
        root,
        withoutBookkeeping(ws.projectId, root, await deps.git.changedPaths(root)),
      );
      const unclaimed = straysIn(project, batchId, changed, STEP_END_CLAIM_STATES, workstreamId);
      const candidates = unclaimed.candidates;
      // Another lane's pause leaves its edits here too, so a step end reads them as the batch does. The ending
      // lane still runs, so its own sessions are skipped.
      const strays = withoutPausedWrites(
        root,
        unclaimed.strays,
        lanesInCheckout(ws.projectId, batchId),
      );
      // The ending lane's own write outside every claim is carded: its shell may have made it.
      const lanes = passLanes(project, batchId, workstreamId);
      const inPass =
        lanes === null
          ? null
          : passWrites({
              project,
              lanes,
              strays: await withoutAccounted(project, root, strays, lanes),
              foreign: [],
            });
      // A write that can change what runs is flagged even inside the workstream's own claim.
      const written = [
        ...new Set([...(inPass?.strays ?? strays), ...changed.filter(isSensitivePath)]),
      ];
      // Not a write its permission card allowed: the builder decided about that one already.
      const allowed = await allowedWrites(ws.projectId, root, written, [workstreamId]);
      // Nor a file still showing the write another running lane's card excused: a stamp that matches means
      // nobody has written to it since, so it is that lane's write and not this lane's to answer for. Only a
      // path another lane's excused write names is read (a huge file nobody excused costs nothing). These
      // reads run together as one round within the stamp time budget, after allowedWrites' two, so this step
      // end makes at most three rounds and waits at most three budgets (90 s) for its reads.
      const others = listWorkstreamPlaces(db, { states: WATCHED_STATES, projectId: ws.projectId })
        .map((other) => other.id)
        .filter((id) => id !== workstreamId);
      const undecided = written.filter((rel) => !allowed.has(rel));
      const othersExcused = (rel: string): string[] =>
        others.flatMap((id) => {
          const stamp = excusedWrites.get(excusedKey(root, rel, id))?.stamp;
          return stamp === undefined ? [] : [stamp];
        });
      const stillOthers = new Set<string>();
      await Promise.all(
        undecided.map(async (rel) => {
          if (othersExcused(rel).length === 0) return;
          const stamp = await writeStamp(root, rel);
          if (stamp !== null && othersExcused(rel).includes(stamp)) stillOthers.add(rel);
        }),
      );
      const flagged = undecided.filter((rel) => !stillOthers.has(rel));
      // The step's end cards what still waits: every change in the checkout was looked at just now.
      heldStrays.delete(root);
      return raise(
        project,
        siteOf(project, batchId, root),
        flagged,
        candidates,
        workstreamId,
        inPass?.working,
      );
    },

    flush,

    resolveSettledStrays,

    async daemonWrote(root, paths) {
      for (const rel of paths) {
        const stamp = await writeStamp(root, rel);
        const key = daemonKey(root, rel);
        daemonWrites.delete(key);
        if (stamp === null) continue;
        daemonWrites.set(key, stamp);
        while (daemonWrites.size > MAX_DAEMON_WRITES) {
          const oldest = daemonWrites.keys().next();
          if (oldest.done) break;
          daemonWrites.delete(oldest.value);
        }
      }
    },

    stop() {
      stopped = true;
      unsubscribe();
      probe?.stop();
      timer?.cancel();
      timer = null;
      for (const strayTimer of strayTimers.values()) strayTimer.cancel();
      strayTimers.clear();
      for (const root of [...watched.keys()]) unwatch(root);
    },
  };
}
