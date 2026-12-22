import type { BatchDto, BatchId, Notice, ProjectDto, WorkstreamId } from '@10db/contracts';
import {
  findOpenByFoldKey,
  getBatch,
  getProject,
  getWorkstreamRow,
  listWorkstreams,
  patchBatch,
  patchWorkstream,
  type DbReader,
} from '@10db/db';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { z } from 'zod';
import { FolderWaitCancelledError } from '../folder-hold';
import {
  SecretHandling,
  within,
  type BranchMerge,
  type ResolvedConflict,
  type UnresolvedConflict,
} from '../git';
import { batchBaseRef, hasLocalBase } from './base-ref';
import {
  baseCards,
  baseConflictKey,
  baseKeptKey,
  baseRegenerateKey,
  detailOf,
  LostChoice,
} from './cards';
import { batchCheckout } from './checkout';
import { readConflictResolve, writeConflictResolve } from './conflict-resolve-state';
import {
  hideNotices,
  networkCall,
  raise,
  showNotice,
  withdraw,
  type DeliveryContext,
} from './context';
import { reserveGitNaming } from './folder-wait';
import { checkInstall, describeBroken } from './install-health';
import { installedLockfile, noticeRepaired, recordInstall } from './installed-lockfile';
import { journalDirs, takenNumbers, type TakenNumber } from './migration-numbers';
import {
  absentFrom,
  addedTags,
  carriedSoFar,
  copyCustomSql,
  overwriteFile,
  ownMigrations,
  SCHEMA_FILE,
  SCHEMA_MAX_BYTES,
  schemaSteps,
  stepRuns,
} from './migration-carry';
import {
  baseNotices,
  migrationNotices,
  NOTICE_KEY,
  renumberedLines,
  uncarriedIn,
  uncarriedSaid,
  type RenumberedMigration,
  type UncarriedMigration,
} from './notices';
import { mergeRef, startRef } from './start-refs';
import { PNPM_LOCKFILE, raiseInstallHostCards } from './worktree-dependencies';
import { generatedFor, MIGRATIONS_DIR, type Regeneration } from './worktree-generated';

/**
 * What 10db keeps (`Git.keepNote`, at `mergeRef`) while a base merge's conflict markers wait for a
 * session: the merge commit, the base it brought in, the files with markers, and the generated
 * directories to regenerate once the sources they come from are resolved. It is JSON read back from
 * the git dir, so it is parsed.
 */
const PendingMerge = z.object({
  from: z.string().min(1),
  head: z.string().min(1),
  marked: z.array(z.string().min(1)).min(1),
  regenerate: z.array(z.object({ dir: z.string().min(1), dropped: z.array(z.string()) })),
});
type PendingMerge = z.infer<typeof PendingMerge>;

/** What happened to a batch's branch before its gate (`decisions/2026-10-29-gate-with-base.md`). */
export type BaseUpdate =
  /** The branch holds its base as origin has it now. */
  | { readonly kind: 'up_to_date'; readonly note: string | null }
  /** The base was merged into the worktree batch's branch, now at `head`; the batch's base is `base`. */
  | {
      readonly kind: 'merged';
      readonly base: string;
      readonly head: string;
      readonly note: string | null;
      /** The conflicts the merge settled; only when asked for a pull request (`forPullRequest`). */
      readonly resolved?: readonly ResolvedConflict[];
      /**
       * The migrations the merge renumbered; only when asked for a pull request, whose catch-up may
       * still be put back. The batch's notice is not written for it: the caller keeps it once the
       * merge is pushed (`keepRenumbered`).
       */
      readonly renumbered?: readonly RenumberedMigration[];
    }
  /**
   * The branch lacks a migration of the batch's that a merge of the base lost, and that 10db could
   * not make again: `note` names it. No gate runs, since a custom migration's loss changes no snapshot
   * a check could see, and every later gate answers this until the journal at HEAD holds it. A caller
   * asked for a pull request puts the merge at `head` back instead
   * (`decisions/2026-11-04-a-base-merge-carries-a-batchs-migrations-over.md`). `unreadable` says the
   * batch's notice has no list to read, so no journal clears it: the builder's Clear the notice answer
   * (`LostChoice.Clear`, after checking the journal) does, and abandoning the batch also ends it.
   */
  | {
      readonly kind: 'uncarried';
      readonly head: string;
      readonly note: string;
      readonly unreadable?: true;
    }
  /**
   * Answered only for a pull request's catch-up: the merge took generated directories from the base
   * and the regeneration reported a problem (the install it needs failed, a generator failed, it
   * changed nothing, or it lost a file of the branch's), so the merge at `head` lacks the batch's own
   * changes there. The caller puts it back and pushes nothing, with or without a check; `note` says
   * what went wrong and is the whole of what the builder is told, since no regenerate notice is raised
   * for a merge that is put back.
   */
  | { readonly kind: 'unregenerated'; readonly head: string; readonly note: string }
  /**
   * The gate tests the branch as it is; `note` says why. `held`, asked for the migrations hazard, for
   * a pull request or by a caller that can send a session to resolve conflicts (`inSession`) only,
   * says what in the branch kept the base out.
   */
  | { readonly kind: 'not_merged'; readonly note: string; readonly held?: BaseHeld }
  /**
   * The base is merged into the branch, but git's conflict markers are still in `paths`: no gate
   * runs, because it would test a branch that cannot build. A session resolves them and commits;
   * the next gate finds them gone (`decisions/2026-11-01-a-session-resolves-the-conflicts-of-the-base-merge.md`).
   */
  | {
      readonly kind: 'conflicted';
      readonly base: string;
      readonly paths: readonly string[];
      readonly note: string;
      /**
       * Set when this gate made the merge that left the markers, so no session has seen them; absent
       * when it found markers an earlier gate's merge left. The runner words its failure by it.
       */
      readonly fresh?: true;
    }
  /**
   * The copy's packages do not match its lockfile even after the install ran again: some dependency
   * the lockfile names does not resolve, so the gate's tools could not start. No gate runs, and the
   * task's code is not at fault: the runner does not count an attempt
   * (`decisions/2026-11-03-a-broken-install-is-not-a-failed-gate.md`). Asked for a pull request, it
   * is answered only for a merge this update made: with none there is nothing to stop, and the
   * answer is what the branch holds.
   */
  | {
      readonly kind: 'install_broken';
      readonly note: string;
      /**
       * The head the merge wrote, before the install, when this update made one (generated
       * directories waiting for a regeneration that did not run are in it as the base had them). A
       * caller that does not push puts the branch back from it.
       */
      readonly head?: string;
      /** The generated directories the merge took from the base, which no regeneration made again. */
      readonly unregenerated?: readonly string[];
      /**
       * Set when no install ran because no trustworthy pnpm was found: a Retry meets the same
       * refusal and removes and installs nothing until pnpm is fixed, so the card says to fix it first.
       */
      readonly noPnpm?: true;
      /** Set when no install ran because the node the project pins is not installed: the card says to install it. */
      readonly noNode?: true;
    }
  /**
   * Shutdown or a cancel stopped it: no gate runs. Asked for a pull request, `head` is the head the
   * update had written when it stopped, when it had made a merge: the caller puts that merge back
   * like any other it does not push, and no regenerate notice is raised for it.
   */
  | { readonly kind: 'aborted'; readonly head?: string };

/** What in a worktree batch's branch kept its base out. */
export interface BaseHeld {
  /** Both sides changed `paths`; uncommitted changes, or files git doesn't track, are in the way. */
  readonly reason: 'conflict' | 'uncommitted' | 'untracked';
  readonly paths: readonly string[];
  /** The conflicted files no session can be shown in markers, each with why. */
  readonly unmarkable?: readonly UnresolvedConflict[];
}

/**
 * The files of a held conflict that a message blames, the first `limit` of them: those markers can't
 * show with why each, else every file.
 */
export function heldFiles({ paths, unmarkable = [] }: BaseHeld, limit = Infinity): string {
  const files =
    unmarkable.length > 0 ? unmarkable.map((u) => `${u.path} (${u.reason})`) : [...paths];
  const more = files.length > limit ? ` and ${String(files.length - limit)} more` : '';
  return `${files.slice(0, limit).join(unmarkable.length > 0 ? '; ' : ', ')}${more}`;
}

export interface BeforeGateOptions {
  /**
   * Brings the base in for the task named here, which asked for the migrations hazard, instead of
   * for a gate: no install runs (the next gate's does), a notice says the task is held back, and a
   * branch that can't take the base says why in `held`.
   */
  readonly forMigrations?: { readonly task: string };
  /**
   * Brings the base into the branch of a batch whose pull request is open and conflicts with it
   * (`ship.ts` catches it up). The merge runs the install and the generators as a gate's does. A
   * branch that can't take the base is not told on its tasks: `held` says what kept it out, and
   * the caller raises its one card. The merge lists the conflicts it settled in `resolved`.
   */
  readonly forPullRequest?: boolean;
  /**
   * The caller can send a session to resolve conflicts, as a task's verify gate can: a conflict
   * that only needs both sides' work put together is merged into the branch with its markers
   * (`conflicted`), rather than shown as a notice with the gate running on the stale branch. The
   * shipping gate sends the batch's last task (`ship.ts` `sendToMerge`), so it asks too.
   */
  readonly inSession?: true;
  /**
   * A lane is launching on the copy, not a gate starting: a fetch that fails also leaves a notice on
   * the batch, since no gate note will say that the lane started without the base's newer commits.
   */
  readonly atLaunch?: true;
  /**
   * The lane launching waited on a prerequisite, so it must not start without the base: a batch in
   * the builder's own checkout is merged too, and a branch that can't take the base says why in `held`.
   */
  readonly afterPrerequisite?: true;
  /**
   * A lane asked mid-session (`lane-base-merge.ts`) and is told what happened by the call's answer,
   * so no Inbox card is raised about the base; the next gate raises what still stands.
   */
  readonly forLane?: true;
  /** The caller says on a card of its own that a migration was lost, as the shipping gate's failure does. */
  readonly raisesUncarried?: true;
  /**
   * Nothing is fetched or merged: the answer is `uncarried` while a migration an earlier merge lost is
   * still missing, else `up_to_date`. For a ship with no gate, which brings no base in itself.
   */
  readonly standingOnly?: true;
}

export interface BaseUpdates {
  /**
   * Fetches the batch's base branch, then brings it into a worktree batch's branch so its gate tests
   * what the pull request would merge, and installs again when the worktree's packages don't match
   * its lockfile. For a gate, a batch in the builder's own checkout is not merged into: it is only told
   * how far behind its base it is. A gate runs it as its `beforeStart`, inside `gate`, so no other gate's merge
   * changes the tree under it. Never throws: whatever kept the base or the install out is the note.
   */
  beforeGate(
    batchId: BatchId,
    signal: AbortSignal,
    options?: BeforeGateOptions,
  ): Promise<BaseUpdate>;
  /**
   * Runs `run`, one gate of the batch's at a time: a batch's gates share its checkout, so one gate's
   * base update must wait until the gate before it has finished, whatever the number of gate slots.
   * Gates of other batches don't wait. Resolves null, without running `run`, when `signal` aborts
   * before its turn; the gates behind it keep their order.
   */
  gate<T>(batchId: BatchId, signal: AbortSignal, run: () => Promise<T>): Promise<T | null>;
  /**
   * Brings the base into the batch's copy as a lane launches on it, so the lane sees what merged
   * while its task waited in the queue (`decisions/2026-11-02-a-lane-starts-on-the-base-as-it-is-now.md`).
   * It is `beforeGate` taking its turn among the batch's gates: a copy with no work of its own is
   * fast-forwarded, one with commits gets the base merged in by the same merge, never reset. A fetch
   * that fails leaves a notice on the batch and the copy as it is. A CI fix batch, whose branch is the
   * pull request's, is left alone, and so is a batch in the builder's own checkout unless the lane
   * waited on a prerequisite (`decisions/2026-12-07-a-run-that-waited-restarts-on-the-base.md`).
   * Never throws.
   */
  atLaunch(batchId: BatchId, signal: AbortSignal, launch?: Launch): Promise<BaseUpdate>;
  /**
   * Whether the batch's checkout holds its base branch as origin has it now, fetched first. Nothing is
   * merged. False too when the fetch or git can't answer.
   */
  holdsBase(batchId: BatchId, signal: AbortSignal): Promise<boolean>;
}

/**
 * Whether no launch brings the base into the batch's branch: a CI fix's branch is the pull request's,
 * which stays at the head CI failed on until a resolve step is made to merge it.
 */
export function keepsItsHead(db: DbReader, batchId: BatchId): boolean {
  return getBatch(db, batchId).ciFixOf !== null && readConflictResolve(db, batchId) === null;
}

/** What the lane launching on a batch's copy needs of it. */
export interface Launch {
  /** The lane waited on a prerequisite, whose work its checkout must hold. */
  readonly afterPrerequisite?: boolean;
  /** The session launching can resolve conflicts left as markers. */
  readonly inSession?: boolean;
}

/** What a gate's evidence or card says about its base and packages; null when there is nothing. */
export function gateNote(update: BaseUpdate): string | null {
  switch (update.kind) {
    case 'up_to_date':
    case 'merged':
    case 'not_merged':
    case 'conflicted':
    case 'install_broken':
    case 'uncarried':
    case 'unregenerated':
      return update.note;
    case 'aborted':
      return null;
  }
}

/**
 * Where a regeneration of `dirs` may write: those, and every path the project declares generated, since its one
 * command rebuilds them all. The tree is clean before the generators run, so what changed in any of them is theirs.
 */
function generatorOutput(
  project: Pick<ProjectDto, 'generatedPaths'>,
  dirs: readonly string[],
): string[] {
  return [...new Set([...dirs, ...project.generatedPaths])];
}

/** The files a note names before it counts the rest. */
const NAMED_PATHS = 10;

function named(paths: readonly string[]): string {
  const shown = paths.slice(0, NAMED_PATHS).join(', ');
  const more = paths.length - NAMED_PATHS;
  return more > 0 ? `${shown} and ${String(more)} more` : shown;
}

/** An error's first line, short enough for a note in parentheses. */
function why(error: unknown): string {
  return (
    detailOf(error)
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line !== '') ?? 'no reason given'
  );
}

/** `tail`, which says what a gate ran on; nothing for a lane that does not start without the base. */
const ranWithout = (options: BeforeGateOptions, tail: string): string =>
  options.afterPrerequisite ? '' : tail;

/** `notes` that say something, as one note; null when none does. */
function joined(...notes: readonly (string | null)[]): string | null {
  const said = notes.filter((note): note is string => note !== null);
  return said.length === 0 ? null : said.join('\n\n');
}

/** Where the merge left the branch, before the install has its say. */
type Merged = Exclude<BaseUpdate, { readonly kind: 'aborted' }>;

type NotMerged = Extract<BaseUpdate, { readonly kind: 'not_merged' }>;

/** Where drizzle-kit keeps a migration directory's journal, relative to the directory. */
const JOURNAL_PATH = 'meta/_journal.json';

/** A journal past this is not one drizzle-kit wrote for a project's migrations: it is not read. */
const JOURNAL_MAX_BYTES = 1024 * 1024;

/** What the install before a gate came to: whether the packages match the lockfile, a note to add, or a stop. */
type Installed =
  | {
      readonly kind: 'done';
      readonly ok: boolean;
      readonly note: string | null;
      /** Set when the packages still do not resolve after the install: what is missing, in a sentence. */
      readonly broken?: string;
      /**
       * Set when the install failed: starting over again would not help. `refresh` already started
       * over after a failure that left the copy broken, and does not after a timeout (it would only
       * wait again) or a refused host (the same refusal would come back).
       */
      readonly final?: true;
      /** Set when `refresh` ran no install because it found no trustworthy pnpm. */
      readonly noPnpm?: true;
      /** Set when `refresh` ran no install because the node the project pins is not installed. */
      readonly noNode?: true;
      /** How many installs ran, over every pass, as `refresh` reported them; none when absent. */
      readonly installs?: number;
      /** Some install removed the copy's `node_modules` first, in `refresh` or the second pass. */
      readonly startedOver?: true;
    }
  | { readonly kind: 'aborted' };

/** What the install_broken card says the installs did, from how many ran and whether one removed node_modules. */
function installsSaid(installs: number, startedOver: boolean): string {
  if (installs === 0) return 'No install ran, so node_modules is as it was';
  if (installs === 1)
    return startedOver
      ? '10db removed node_modules and installed from the lockfile, and that install did not bring them back'
      : '10db installed from the lockfile and that install did not bring them back';
  // One gate runs two installs at most, so there is nothing past a pair to count.
  return `10db installed from the lockfile${startedOver ? ', then removed node_modules and installed again by itself' : ' and then installed again by itself'}, and neither install brought them back`;
}

/** A merge that settled conflicts by itself. */
type SettledMerge = Extract<BranchMerge, { readonly kind: 'merged' }>;

/**
 * `merged`, made on top of an `earlier` merge of the base whose generated directories still wait to
 * be regenerated: both merges' directories are regenerated together, and read from the branch as it
 * was before the earlier one (its first parent), which still holds the branch's own migrations.
 */
function carriedInto(merged: SettledMerge, earlier: PendingMerge): SettledMerge {
  if (earlier.regenerate.length === 0) return merged;
  const dropped = new Map<string, readonly string[]>();
  for (const r of [...earlier.regenerate, ...(merged.regenerate ?? [])])
    dropped.set(r.dir, [...new Set([...(dropped.get(r.dir) ?? []), ...r.dropped])]);
  return {
    ...merged,
    head: earlier.head,
    regenerate: [...dropped].map(([dir, files]) => ({ dir, dropped: files })),
  };
}

/** Where merging left the branch, and the merge whose generated directories wait for the install. */
interface Merging {
  readonly update: BaseUpdate;
  readonly regenerate: SettledMerge | null;
  /**
   * The merge's note once its generated directories are regenerated; null with none to regenerate.
   * `update`'s note, until then, says only that they were taken from the base.
   */
  readonly regeneratedNote?: string | null;
  /**
   * `update`'s note as a catch-up words it when a broken install stops it, which says nothing of
   * where the merge is; only a catch-up's merge that settled conflicts has one.
   */
  readonly stoppedNote?: string | null;
}

/** What kept a merge's generated directories from being regenerated. */
interface Unregenerated {
  readonly why: string;
  readonly logPath: string | null;
  /** 10db removed what a failed run wrote there. */
  readonly restored: boolean;
  /** The tag of the migration of the batch's that could not be made again, which `why` names. */
  readonly uncarried?: string;
}

type Regenerated =
  | {
      readonly kind: 'done';
      readonly head: string;
      readonly problem: Unregenerated | null;
      readonly renumbered: readonly RenumberedMigration[];
    }
  | { readonly kind: 'aborted' };

/**
 * Why a generated directory's conflict stays one when a task asks for the migrations hazard: its
 * session is working in the worktree, and its generators would read its uncommitted sources.
 */
const NOT_WHILE_WORKING =
  "it is generated, and 10db regenerates it only at the batch's gate, not while a task's session works in the worktree";

/**
 * A stop between a merge and its regeneration: the next gate finds the branch holding the base and
 * regenerates nothing, so the card is all that says so.
 */
const STOPPED: Unregenerated = {
  why: '10db stopped before it regenerated them',
  logPath: null,
  restored: false,
};

/** Marks an `uncarried` answer given for `lost`, when that notice's list can't be read. */
const unreadableMark = (lost: Notice): { readonly unreadable?: true } =>
  uncarriedIn(lost) === null ? { unreadable: true } : {};

export function createBaseUpdates(ctx: DeliveryContext): BaseUpdates {
  const db = ctx.state.db;
  /** What the base is called in words: a local base is its branch alone. */
  const baseOf = (batch: BatchDto): string =>
    hasLocalBase(db, batch.id) ? batch.baseBranch : `origin/${batch.baseBranch}`;

  function notMerged(batch: BatchDto, reason: string, note: string): NotMerged {
    ctx.logger.warn(
      { batchId: batch.id, baseBranch: batch.baseBranch, reason },
      'base not merged before the gate',
    );
    return { kind: 'not_merged', note };
  }

  /** Where merging left the branch, with nothing to regenerate. */
  const alone = (update: BaseUpdate): Merging => ({ update, regenerate: null });

  /**
   * Shows or clears a notice, or raises a card, without letting the database or the inbox stop the
   * gate. A notice says what the cards an earlier build raised for a conflict or for files in the way
   * said, so those close here too.
   */
  function tell(batch: BatchDto, act: () => void): void {
    try {
      act();
      withdraw(ctx.state, ctx.inbox, batch.projectId, [
        baseConflictKey(batch.id),
        baseKeptKey(batch.id),
      ]);
    } catch (error) {
      ctx.logger.warn({ batchId: batch.id, err: why(error) }, 'base notice not updated');
    }
  }

  /**
   * Where a task that started at `start` would have started on `base`: the base itself for one that
   * started where the batch did, else the merge of its start with `base`, kept reachable at a 10db
   * ref. Null when that merge conflicts or git refuses it; the task then keeps its start. A fix
   * batch starts on its pull request's own head, which holds work the base lacks, so its task's start
   * is always that merge.
   */
  async function startOnBase(
    path: string,
    id: WorkstreamId,
    start: string,
    old: string | null,
    base: string,
    fix: boolean,
  ): Promise<string | null> {
    if (start === old && !fix) return base;
    return ctx.git
      .mergedCommit({
        repo: path,
        ours: start,
        theirs: base,
        ref: startRef(ctx.worktreeRoot, id),
        message: `10db: where ${id} starts on ${base}`,
      })
      .catch(() => null);
  }

  /**
   * The batch now starts from `base`, which its branch holds, and so does each of its tasks, so their
   * changes read against the base they will merge onto. Only ever forward: a base branch forced back
   * or sideways leaves both where they were. A fix batch's base is its pull request's head, which the
   * base branch never holds: its tasks' starts move onto the merge of that head and the base, and the
   * batch's own base stays, so the run's changes leave out what the base brought in.
   */
  async function moveBase(batch: BatchDto, path: string, base: string): Promise<void> {
    const old = getBatch(db, batch.id).baseSha;
    if (old === base) return;
    const fix = batch.ciFixOf !== null;
    const forward = old === null || (await ctx.git.isAncestor(path, old, base));
    if (!forward && !fix) {
      ctx.logger.info({ batchId: batch.id, old, base }, 'batch base not moved back');
      return;
    }
    const starts = new Map<WorkstreamId, { from: string; to: string }>();
    for (const ws of listWorkstreams(db, { batchId: batch.id })) {
      const start = getWorkstreamRow(db, ws.id).baseHead;
      if (start === null || start === base) continue;
      const to = await startOnBase(path, ws.id, start, old, base, fix);
      if (to === null) {
        ctx.logger.warn(
          { batchId: batch.id, workstreamId: ws.id },
          "task start not moved to the merged base: its changes include the base's",
        );
        continue;
      }
      starts.set(ws.id, { from: start, to });
    }
    ctx.state.write((w) => {
      if (forward) patchBatch(w, batch.id, { baseSha: base });
      for (const [id, { from, to }] of starts)
        if (getWorkstreamRow(w.tx, id).baseHead === from)
          patchWorkstream(w, id, null, { baseHead: to });
    });
  }

  /**
   * The builder's own checkout, for a run that waited on a prerequisite: the base is merged into the
   * batch's branch with nothing settled for it, so no conflict marker is written there and no file is
   * taken from either side. Anything in the way leaves the folder as it was. Nothing is installed.
   */
  async function mergeShared(
    batch: BatchDto,
    branch: string,
    from: string,
    signal: AbortSignal,
  ): Promise<BaseUpdate> {
    const origin = baseOf(batch);
    const { repoPath } = getProject(db, batch.projectId);
    const out = (reason: string, held?: BaseHeld): BaseUpdate => ({
      ...notMerged(
        batch,
        reason,
        `10db couldn't merge ${origin} into ${branch} in Your folder (${reason}).`,
      ),
      ...(held === undefined ? {} : { held }),
    });
    let token: symbol;
    try {
      token = await reserveGitNaming(ctx, {
        projectId: batch.projectId,
        batchId: batch.id,
        what: `merging ${origin} into \`${branch}\``,
        signal,
      });
    } catch (error) {
      if (error instanceof FolderWaitCancelledError) return { kind: 'aborted' };
      throw error;
    }
    try {
      const merged = await ctx.git.mergeIntoBranch({
        repo: repoPath,
        branch,
        from,
        message: `Merge ${origin} into ${branch}`,
      });
      switch (merged.kind) {
        case 'conflict':
          return out(`conflict in ${named(merged.paths)}`, {
            reason: 'conflict',
            paths: merged.paths,
          });
        case 'blocked': {
          const { changed, kept } = merged;
          return out(
            `in the way: ${named([...changed, ...kept])}`,
            kept.length > 0
              ? { reason: 'untracked', paths: kept }
              : { reason: 'uncommitted', paths: changed },
          );
        }
        case 'up_to_date':
        case 'merged':
          break;
      }
      try {
        await moveBase(batch, repoPath, merged.from);
      } catch (error) {
        // The folder holds the base all the same, which is what the lane needs.
        ctx.logger.warn({ batchId: batch.id, err: why(error) }, 'batch base not moved');
      }
      return merged.kind === 'up_to_date'
        ? { kind: 'up_to_date', note: null }
        : { kind: 'merged', base: merged.from, head: merged.head, note: null };
    } catch (error) {
      return out(why(error));
    } finally {
      ctx.folderHold.releaseGit(token);
    }
  }

  /** The builder's own checkout, at a gate: counted, not merged into. */
  async function shared(batch: BatchDto, branch: string, from: string): Promise<Merged> {
    const origin = baseOf(batch);
    const project = getProject(db, batch.projectId);
    let behind: number;
    try {
      behind = (await ctx.git.commitsSince(project.repoPath, `refs/heads/${branch}`, from)).length;
    } catch (error) {
      return notMerged(
        batch,
        why(error),
        `10db couldn't compare this branch with ${origin} (${why(error)}), so this gate ran on the branch as it is.`,
      );
    }
    if (behind === 0) return { kind: 'up_to_date', note: null };
    ctx.logger.info(
      { batchId: batch.id, baseBranch: batch.baseBranch, behind },
      'batch branch behind its base in the shared checkout',
    );
    return {
      kind: 'not_merged',
      note: `${origin} has ${String(behind)} commit${behind === 1 ? '' : 's'} this branch doesn't. A gate doesn't merge into the builder's own checkout, so this one ran without them: a failure they fix shows here until ${origin} is merged into ${branch}.`,
    };
  }

  /**
   * What the gate's note says about the conflicts a merge settled; null when it settled none. A
   * generated directory is only taken from the base when the merge is made, so it is said to be
   * regenerated (`regenerated`) only once its regeneration has made it, and a merge not yet whole is
   * not said to be listed anywhere. A `stopped` merge (a catch-up's, stopped by a broken install) has
   * its card raised before the rewind, which leaves a merge under a builder's commit or when it
   * fails: the note says what the merge settled, and neither points to it nor says where it is.
   */
  function settledNote(
    batch: BatchDto,
    merged: SettledMerge,
    regenerated: boolean,
    stopped = false,
  ): string | null {
    const resolved = merged.resolved ?? [];
    if (resolved.length === 0) return null;
    // Said once: a merge with directories to regenerate asks for both wordings.
    if (regenerated && !stopped)
      ctx.logger.info(
        { batchId: batch.id, base: merged.from, files: resolved.map((r) => r.path) },
        'base conflicts settled',
      );
    const origin = baseOf(batch);
    const said = resolved
      .map((r) => {
        if (r.how !== 'regenerated') return `${r.path} (kept both sides' added lines)`;
        return `${r.path} (${regenerated ? 'regenerated from its sources' : `taken from ${origin}, not regenerated`})`;
      })
      .join(', ');
    if (stopped)
      return `10db's merge of ${origin} into this branch settled its conflicts with it: ${said}.`;
    const lead = `10db merged ${origin} into this branch and settled its conflicts with it: ${said}.`;
    return regenerated ? `${lead} The merge commit lists them.` : lead;
  }

  /**
   * Runs the generators of the directories `merged` took from the base and commits what they change
   * there on top of the merge; what the branch had there that the base lacks must come back out of
   * them. The worktree must be clean first: the generators read its sources, and 10db commits only
   * what they make. A failed run's files are removed again.
   *
   * The migrations the branch added are re-created after the base's, in their order and under their
   * names: the generator numbers them, and a custom one gets its SQL back unchanged. All of them are
   * made or nothing is committed, and the problem names the first that wasn't.
   *
   * `wrote.head` is the head the merge step answered with, read before the install: the merge
   * commit, or the session's last commit resolving its markers. A head that has moved past it since
   * holds a commit the builder made in the worktree meanwhile, and nothing is committed on top of it:
   * the answer stays the head 10db wrote, so a failed catch-up's rewind leaves the branch alone.
   * `wrote.head` becomes the generators' commit once it is made, for a caller whose run then throws.
   */
  async function generate(
    batch: BatchDto,
    project: ProjectDto,
    branch: string,
    path: string,
    merged: SettledMerge,
    wrote: { head: string; ran: boolean },
    signal: AbortSignal,
  ): Promise<Regenerated> {
    const regenerating = merged.regenerate ?? [];
    const dirs = regenerating.map((r) => r.dir);
    const output = generatorOutput(project, dirs);
    const current = wrote.head;
    const unchanged = (problem: Unregenerated): Regenerated => ({
      kind: 'done',
      head: current,
      problem,
      renumbered: [],
    });
    const tip = `${merged.head}^1`;
    const notCarried = (
      tag: string,
      reason: string,
      logPath: string | null,
      restored: boolean,
    ): Regenerated =>
      unchanged({
        why: `the batch's migration ${tag} could not be carried over after ${batch.baseBranch}'s (${reason}). Its file is in ${merged.head.slice(0, 12)}^1: re-create it under the same name, after ${batch.baseBranch}'s`,
        logPath,
        restored,
        uncarried: tag,
      });
    /** The problem when HEAD is no longer the head 10db wrote; null while it is. */
    const moved = async (): Promise<string | null> => {
      const now = await ctx.git.head(path);
      return now === current
        ? null
        : `the branch moved to ${now.slice(0, 12)} while 10db ran, a commit 10db did not make, so it didn't commit the generators' output on top of it`;
    };
    const movedBefore = await moved();
    if (movedBefore !== null)
      return unchanged({ why: movedBefore, logPath: null, restored: false });
    const dirty = await ctx.git.changedPaths(path);
    if (dirty.length > 0)
      return unchanged({
        why: `the worktree has uncommitted changes the generators would read (${named(dirty)})`,
        logPath: null,
        restored: false,
      });
    const own = regenerating.some((r) => r.dir === MIGRATIONS_DIR)
      ? await ownMigrations(ctx.git, path, tip, merged.from)
      : null;
    if (own?.kind === 'unreadable') return notCarried(own.tag, own.why, null, false);
    const migrations = own?.migrations ?? [];
    const baseTags = own?.baseTags ?? [];
    const steps = await schemaSteps(ctx.git, path, tip, merged.from, migrations);
    if (steps.kind === 'unknown')
      return notCarried(
        steps.tag,
        `it is one of several generated migrations, and ${steps.why}`,
        null,
        false,
      );
    // With several generated migrations each is made from a schema file that stands for that step, so
    // the file is replaced between runs and is the merge's again after the last, whatever happens.
    const mergedSchema =
      steps.before.size > 0
        ? await ctx.git.bytesAt(path, current, SCHEMA_FILE, SCHEMA_MAX_BYTES)
        : null;
    if (steps.before.size > 0 && mergedSchema === null)
      return notCarried(migrations[0]?.tag ?? '', `${SCHEMA_FILE} could not be read`, null, false);
    let replaced = false;
    let generated: Regeneration = { kind: 'aborted' };
    wrote.ran = true;
    try {
      for (const [i, run] of stepRuns(migrations, steps.before).entries()) {
        const schema = run.schema ?? mergedSchema;
        if (schema !== null && (run.schema !== null || replaced)) {
          overwriteFile(path, SCHEMA_FILE, schema);
          replaced = true;
        }
        generated = await ctx.generators.regenerate({
          batch,
          project,
          path,
          dirs: i === 0 ? dirs : dirs.filter((dir) => dir === MIGRATIONS_DIR),
          signal,
          ...(run.migrations.length > 0 ? { migrations: run.migrations } : {}),
        });
        if (generated.kind !== 'done') break;
      }
    } finally {
      if (replaced && mergedSchema !== null) overwriteFile(path, SCHEMA_FILE, mergedSchema);
    }
    if (generated.kind === 'aborted') {
      // What a stopped run wrote would be in the next merge's way.
      await ctx.git.restoreDirs(path, output).catch(() => []);
      return { kind: 'aborted' };
    }
    if (generated.kind === 'failed') {
      const how = generated.timedOut ? 'timed out' : `exit ${String(generated.exitCode)}`;
      // Read before the restore: the journal says how far the run got.
      const stuck = carriedSoFar(path, baseTags, migrations).missing ?? migrations[0];
      const restored = (await ctx.git.restoreDirs(path, output)).length > 0;
      if (stuck !== undefined)
        return notCarried(stuck.tag, `generating it failed, ${how}`, generated.logPath, restored);
      return unchanged({
        why: `regenerating them failed (${how})`,
        logPath: generated.logPath,
        restored,
      });
    }
    const movedDuring = await moved();
    if (movedDuring !== null) {
      // What the run wrote is removed: it is not the builder's, and it would be in the next merge's
      // way. The card's "as the merge left them" would not hold, since the builder's commit is on top.
      await ctx.git.restoreDirs(path, output);
      return unchanged({ why: movedDuring, logPath: generated.logPath, restored: false });
    }
    const carried = carriedSoFar(path, baseTags, migrations);
    const uncopied =
      carried.missing === null ? await copyCustomSql(ctx.git, path, tip, carried.made) : null;
    if (carried.missing !== null || uncopied !== null) {
      const restored = (await ctx.git.restoreDirs(path, output)).length > 0;
      const tag = carried.missing?.tag ?? uncopied?.tag ?? '';
      const reason =
        uncopied !== null
          ? uncopied.why
          : carried.missing?.custom === true
            ? 'the generator wrote no file for it'
            : 'generating it made no migration: the schema holds nothing it adds, so an earlier migration of the batch took its changes, or the base made them';
      return notCarried(tag, reason, generated.logPath, restored);
    }
    const regenerated = (await ctx.git.changedPaths(path)).filter((file) =>
      output.some((dir) => within(dir, file)),
    );
    // A secret file in a generated folder is never committed: it stays in the copy, named in the log.
    const secret = new Set(await ctx.git.secretPaths(path, regenerated));
    if (secret.size > 0)
      ctx.logger.warn({ batchId: batch.id, paths: [...secret] }, 'secret files left uncommitted');
    const changed = regenerated.filter((file) => !secret.has(file));
    let head = current;
    if (changed.length > 0) {
      const { sha } = await ctx.git.commit({
        repo: path,
        paths: changed,
        message: `Regenerate ${dirs.join(', ')} after merging ${baseOf(batch)}`,
        opId: `regenerate-${merged.head}`,
        branch,
        secrets: SecretHandling.LeaveOut,
      });
      head = sha;
      wrote.head = sha;
    }
    const done = (problem: Unregenerated | null): Regenerated => ({
      kind: 'done',
      head,
      problem,
      renumbered: carried.renumbered,
    });
    // Each of 10db's own directories conflicted, so the branch's version of it differs from the base's,
    // which the merge took: one the generators left as it was has lost the branch's changes there. A
    // path the project declared is not held to that: the command rebuilds it from the merged sources,
    // and those may legitimately give the base's output.
    const same = dirs.filter(
      (dir) => !project.generatedPaths.includes(dir) && !changed.some((file) => within(dir, file)),
    );
    if (same.length > 0)
      return done({
        why: `regenerating changed nothing in ${named(same)}, so the batch's own changes there are gone from it`,
        logPath: generated.logPath,
        restored: false,
      });
    // A migration the branch made that the generator didn't make again is lost from the branch's
    // tree: a hand-written one, or one the sources no longer produce.
    const made = new Set<string>();
    for (const file of changed.filter((f) => f.endsWith('.sql'))) {
      const oid = await ctx.git.blobAt(path, 'HEAD', file);
      if (oid !== null) made.add(oid);
    }
    const missing: string[] = [];
    // A migration carried over is made again, though its SQL may differ on the base's schema.
    const carriedFiles = new Set(migrations.map((m) => `${MIGRATIONS_DIR}${m.tag}.sql`));
    const lost = regenerating
      .flatMap((r) => r.dropped)
      .filter((f) => f.endsWith('.sql') && !carriedFiles.has(f));
    for (const file of lost) {
      const was = await ctx.git.blobAt(path, tip, file);
      const is = await ctx.git.blobAt(path, 'HEAD', file);
      if (was !== null && was !== is && !made.has(was)) missing.push(file);
    }
    if (missing.length === 0) return done(null);
    return done({
      why: `${named(missing)} from the batch's branch ${missing.length === 1 ? 'is' : 'are'} gone from it, and regenerating did not make ${missing.length === 1 ? 'it' : 'them'} again`,
      logPath: generated.logPath,
      restored: false,
    });
  }

  /**
   * Regenerates the generated directories a merge took from the base, after the install the merged
   * lockfile needs: run before it, an older generator would write the files, or the run would fail.
   * What kept them from it is one card. Never throws. Resolves with the head 10db wrote (`start`, the
   * head the merge step answered with, or the generators' commit on it; never one read back from the
   * worktree, where the builder may have committed meanwhile) and the note to add, or with a stop.
   * A migration the merge lost and this did not make again is `uncarried`, kept on the batch's notice
   * (`keepLost`), so no gate passes without it. A caller that raises its own card gets no regenerate
   * card as well: for a pull request that is the one card of a catch-up that stopped.
   */
  async function regenerate(
    batch: BatchDto,
    project: ProjectDto,
    branch: string,
    path: string,
    merged: SettledMerge,
    start: string,
    installed: boolean,
    options: BeforeGateOptions,
    signal: AbortSignal,
  ): Promise<
    | {
        readonly kind: 'done';
        readonly head: string;
        readonly note: string | null;
        readonly uncarried?: true;
        /** The batch's lost-migrations notice has no list to read. */
        readonly unreadable?: true;
        /** A pull request's catch-up whose regeneration reported a problem that lost no migration. */
        readonly unregenerated?: true;
        /** The generators ran and reported no problem: the directories are regenerated. */
        readonly made?: true;
        /** What moved, when the caller keeps the notice itself (`forPullRequest`). */
        readonly renumbered?: readonly RenumberedMigration[];
      }
    | { readonly kind: 'aborted'; readonly head?: string }
  > {
    const forPullRequest = options.forPullRequest === true;
    const dirs = (merged.regenerate ?? []).map((r) => r.dir);
    const wrote = { head: start, ran: false };
    let outcome: Regenerated;
    try {
      outcome = installed
        ? await generate(batch, project, branch, path, merged, wrote, signal)
        : {
            kind: 'done',
            head: start,
            problem: {
              why: "the install the merged lockfile needs failed, so 10db didn't run the generators",
              logPath: null,
              restored: false,
            },
            renumbered: [],
          };
    } catch (error) {
      // Before the generators ran, a change there is someone else's and stays.
      const restored =
        wrote.ran &&
        (await ctx.git.restoreDirs(path, generatorOutput(project, dirs)).then(
          (paths) => paths.length > 0,
          () => false,
        ));
      outcome = signal.aborted
        ? { kind: 'aborted' }
        : {
            kind: 'done',
            head: wrote.head,
            problem: {
              why: `10db couldn't run the generators (${why(error)})`,
              logPath: null,
              restored,
            },
            renumbered: [],
          };
    }
    if (outcome.kind === 'aborted') {
      await keepLost(batch, path, merged, forPullRequest);
      // A catch-up's merge goes back and its worktree goes: a card would name both.
      unregenerated(batch, path, merged, STOPPED, { card: !forPullRequest });
      return forPullRequest ? { kind: 'aborted', head: wrote.head } : outcome;
    }
    const { head, problem, renumbered } = outcome;
    // The merge stands, whatever else is said of it. A catch-up's may still be put back, though: its
    // caller keeps the notice once it is pushed.
    const stands = (other: string | null) =>
      ({
        kind: 'done',
        head,
        note: joined(renumberedNote(batch, renumbered, !forPullRequest), other),
        ...(forPullRequest && renumbered.length > 0 ? { renumbered } : {}),
      }) as const;
    if (problem === null) {
      // A catch-up's caller may put the merge back, so it decides whether the notice goes.
      if (!forPullRequest) cleared(batch);
      return { ...stands(null), made: true };
    }
    const lost = await keepLost(batch, path, merged, forPullRequest, problem.uncarried);
    if (lost === null) {
      // The generated directories are the base's, without the batch's changes in them: a catch-up
      // pushes nothing, so its merge goes back and its own card says why. No regenerate notice is
      // raised, which would name a worktree the catch-up removes and a merge it rewinds.
      if (forPullRequest)
        return {
          kind: 'done',
          head,
          unregenerated: true,
          note: unregenerated(batch, path, merged, problem, { lost: true, card: false }),
        };
      return stands(unregenerated(batch, path, merged, problem));
    }
    return {
      kind: 'done',
      head,
      uncarried: true,
      ...unreadableMark(lost),
      note: joined(
        // A merge that goes back moved nothing.
        forPullRequest ? null : renumberedNote(batch, renumbered, true),
        unregenerated(batch, path, merged, problem, {
          lost: true,
          card: !forPullRequest && options.raisesUncarried !== true,
        }),
        uncarriedSaid(lost),
      ),
    };
  }

  /**
   * Puts the builder's way out on the batch's regenerate notice: the lost-migrations notice has no
   * list to read, so only the builder can say the journal holds the migrations. A card that already
   * offers it is left as it is, so a gate that meets the notice again changes nothing.
   */
  function offerClear(batch: BatchDto, path: string): void {
    try {
      const open = findOpenByFoldKey(db, batch.projectId, baseRegenerateKey(batch.id));
      if (open?.options.some((o) => o.label === LostChoice.Clear) === true) return;
      raise(ctx.inbox, batch.projectId, baseCards.lostUnreadable(batch, path));
    } catch (error) {
      ctx.logger.warn({ batchId: batch.id, err: why(error) }, 'lost migrations card not raised');
    }
  }

  /** The batch's notice, as it stands now, of migrations a merge lost. */
  const uncarriedNotice = (batch: BatchDto): Notice | undefined =>
    getBatch(db, batch.id).notices.find((n) => n.key === NOTICE_KEY.migrationsUncarried);

  /**
   * Puts the words for a notice whose list can't be read on the notice itself, where the app shows
   * it: its own text names steps for a list that is gone, and re-creating migrations clears nothing.
   * Only the body changes; the record stays as it is, so the gate stays stopped. Writing it again
   * changes nothing.
   */
  function showUnreadable(batch: BatchDto, notice: Notice): void {
    const body = uncarriedSaid(notice);
    if (notice.body === body) return;
    tell(batch, () => {
      showNotice(ctx.state, batch.id, { ...notice, body });
    });
  }

  /**
   * The migrations the branch added that `merged` dropped, or that it shares a tag with the base as a
   * different migration (the merge took the base's file), and the journal at HEAD doesn't hold, with
   * `named`, which the carry stopped at, among them whatever the journal says; null when there are
   * none. They go on the batch's notice, which later gates read (`standing`), unless the caller puts
   * the merge back. Answers with the notice in any case, for what it says. Never throws: a journal or
   * history it can't read counts every `.sql` the merge dropped as lost.
   */
  async function keepLost(
    batch: BatchDto,
    path: string,
    merged: SettledMerge,
    forPullRequest: boolean,
    named?: string,
  ): Promise<Notice | null> {
    const dropped = (merged.regenerate ?? []).flatMap((r) => r.dropped);
    let tags: readonly string[];
    try {
      const tip = `${merged.head}^1`;
      const added = await addedTags(ctx.git, path, tip, merged.from, dropped);
      // A tag both sides added as different migrations is in no `dropped`: the merge took the base's
      // file. It is the branch's still, lost until the journal holds it beyond the base's.
      const { contested } = await ownMigrations(ctx.git, path, tip, merged.from);
      tags = await absentFrom(
        ctx.git,
        path,
        'HEAD',
        [...new Set([...added, ...contested])],
        merged.from,
      );
    } catch (error) {
      ctx.logger.warn({ batchId: batch.id, err: why(error) }, 'lost migrations not read');
      tags = dropped.filter((f) => f.endsWith('.sql')).map((f) => basename(f, '.sql'));
    }
    const lost = [...new Set(named === undefined ? tags : [...tags, named])].sort();
    if (lost.length === 0) return null;
    const stored = uncarriedNotice(batch);
    const earlier = uncarriedIn(stored);
    // A notice whose list can't be read stays as it is, and keeps the gate stopped: rewriting it with
    // only these migrations would forget the ones it lists, and the next gate would clear it.
    if (earlier === null) {
      if (stored !== undefined) showUnreadable(batch, stored);
      return stored ?? null;
    }
    const at = `${merged.head.slice(0, 12)}^1`;
    const notice = migrationNotices.uncarried([
      ...earlier,
      ...lost
        .filter((tag) => !earlier.some((m) => m.tag === tag))
        .map((tag): UncarriedMigration => ({ tag, at, base: merged.from })),
    ]);
    if (!forPullRequest)
      tell(batch, () => {
        showNotice(ctx.state, batch.id, notice);
      });
    return notice;
  }

  /**
   * Takes the failed-regeneration notice off the batch once a merge of the base regenerated cleanly
   * or had nothing to regenerate (a standing lost-migrations notice keeps it): the notice would otherwise stand on every task for good, with no
   * way for the builder to dismiss it.
   */
  function cleared(batch: BatchDto): void {
    // While a lost migration is still missing, the notice carries what the gate says of it.
    if (uncarriedNotice(batch) !== undefined) return;
    tell(batch, () => {
      hideNotices(ctx.state, batch.id, [NOTICE_KEY.baseRegenerate]);
    });
  }

  /**
   * What a gate is told while a migration an earlier merge lost is still missing: that merge's answer
   * came and went, and the branch now holds the base, so nothing else would look at it again. Once
   * the journal at HEAD holds them all, the notices go.
   */
  async function standing(
    batch: BatchDto,
    answer: BaseUpdate,
    options: BeforeGateOptions = {},
  ): Promise<BaseUpdate> {
    if (answer.kind !== 'up_to_date' && answer.kind !== 'merged' && answer.kind !== 'not_merged')
      return answer;
    const notice = uncarriedNotice(batch);
    const path = batch.worktreePath;
    if (notice === undefined || path === null) return answer;
    const held = uncarriedIn(notice);
    if (held === null) {
      // Which migrations were lost can't be told, so nothing can say they are carried: the notice
      // stays, and the gate stops, here and at every gate after, until the builder clears it
      // (`createLostMigrationsAnswers`) on the card offered here.
      ctx.logger.warn({ batchId: batch.id }, 'lost migrations notice has no readable list');
      // A caller that raises a card of its own for the stop (a ship) offers the answer there.
      if (
        options.forPullRequest !== true &&
        options.raisesUncarried !== true &&
        options.standingOnly !== true &&
        options.forLane !== true
      )
        offerClear(batch, path);
      showUnreadable(batch, notice);
      const said = uncarriedSaid(notice);
      return {
        kind: 'uncarried',
        head: await ctx.git.head(path),
        note: joined(gateNote(answer), said) ?? said,
        ...unreadableMark(notice),
      };
    }
    const left: UncarriedMigration[] = [];
    try {
      for (const m of held)
        if ((await absentFrom(ctx.git, path, 'HEAD', [m.tag], m.base)).length > 0) left.push(m);
    } catch (error) {
      ctx.logger.warn({ batchId: batch.id, err: why(error) }, 'lost migrations not read');
      left.splice(0, left.length, ...held);
    }
    if (left.length === 0) {
      tell(batch, () => {
        hideNotices(ctx.state, batch.id, [
          NOTICE_KEY.migrationsUncarried,
          NOTICE_KEY.baseRegenerate,
        ]);
        withdraw(ctx.state, ctx.inbox, batch.projectId, [baseRegenerateKey(batch.id)]);
      });
      return answer;
    }
    const now = migrationNotices.uncarried(left);
    if (left.length < held.length)
      tell(batch, () => {
        showNotice(ctx.state, batch.id, now);
      });
    return {
      kind: 'uncarried',
      head: await ctx.git.head(path),
      note: joined(gateNote(answer), now.body) ?? now.body,
    };
  }

  /** Puts what `renumbered` moved on the batch's notice, with what it already lists. */
  function keepRenumbered(batch: BatchDto, renumbered: readonly RenumberedMigration[]): void {
    tell(batch, () => {
      const earlier = getBatch(db, batch.id).notices.find(
        (n) => n.key === NOTICE_KEY.migrationsRenumbered,
      );
      showNotice(ctx.state, batch.id, migrationNotices.renumbered(earlier, renumbered));
    });
  }

  /**
   * Keeps what `renumbered` moved on the batch (unless `keep` is false: a catch-up's caller keeps it
   * itself once the merge is pushed), where every later step's brief reads it. Resolves
   * with what the gate's note says of it; null when nothing moved.
   */
  function renumberedNote(
    batch: BatchDto,
    renumbered: readonly RenumberedMigration[],
    keep: boolean,
  ): string | null {
    if (renumbered.length === 0) return null;
    ctx.logger.info({ batchId: batch.id, renumbered }, 'migrations renumbered after the base');
    if (keep) keepRenumbered(batch, renumbered);
    return `10db re-created this batch's migrations after ${baseOf(batch)}'s. These changed number:\n${renumberedLines(renumbered)}`;
  }

  /**
   * Tells the builder, on one notice, what kept the generated directories `merged` took from the base
   * from being regenerated, unless `card` is false: a caller that puts the merge back has nothing
   * for that notice's instructions to act on, and says so on its own. Resolves with what the gate's
   * note says of it; with `lost` no gate will run, so it says nothing of one.
   */
  function unregenerated(
    batch: BatchDto,
    path: string,
    merged: SettledMerge,
    problem: Unregenerated,
    { lost = false, card = true }: { readonly lost?: boolean; readonly card?: boolean } = {},
  ): string {
    const dirs = (merged.regenerate ?? []).map((r) => r.dir);
    ctx.logger.warn(
      { batchId: batch.id, dirs, reason: problem.why, logPath: problem.logPath },
      'generated files not regenerated after the base merged',
    );
    // A plain regeneration would make these again under a random name, or not at all. Not while a
    // notice with no readable list stands: re-creating migrations clears nothing then, and the
    // builder is told as much instead.
    const dropped = (merged.regenerate ?? [])
      .flatMap((r) => r.dropped)
      .filter((f) => f.endsWith('.sql'));
    const told: Unregenerated =
      problem.uncarried !== undefined ||
      dropped.length === 0 ||
      uncarriedIn(uncarriedNotice(batch)) === null
        ? problem
        : {
            ...problem,
            why: `${problem.why}, and the merge took ${named(dropped)} off the branch, to re-create under the same name after ${batch.baseBranch}'s`,
          };
    if (card)
      tell(batch, () => {
        showNotice(ctx.state, batch.id, baseNotices.regenerate(batch, path, dirs, told));
      });
    const said = `10db couldn't regenerate ${named(dirs)} after merging ${baseOf(batch)}: ${told.why}.`;
    return lost
      ? said
      : `${said} This gate may see generated files that don't match their sources; the builder has a notice.`;
  }

  /**
   * The branch's migrations whose number the base already gives another, in the drizzle journals
   * that conflict. Read from the commits, so nothing in the worktree changes; none when they can't be read.
   */
  async function takenIn(path: string, base: string, paths: readonly string[]) {
    const taken: TakenNumber[] = [];
    for (const dir of journalDirs(paths)) {
      const journal = dir === '.' ? JOURNAL_PATH : `${dir}/${JOURNAL_PATH}`;
      try {
        const [ours, theirs] = await Promise.all(
          ['HEAD', base].map(async (rev) => {
            const found = await ctx.git.fileAt(path, rev, journal, JOURNAL_MAX_BYTES);
            return found.kind === 'file' ? found.text : null;
          }),
        );
        taken.push(...takenNumbers(dir, ours ?? null, theirs ?? null));
      } catch (error) {
        ctx.logger.warn({ path, journal, err: why(error) }, 'migration journal not read');
      }
    }
    return taken;
  }

  /** The note of a merge whose markers wait for a session; null when there is none or it can't be read. */
  async function pendingOf(batch: BatchDto, path: string): Promise<PendingMerge | null> {
    const ref = mergeRef(ctx.worktreeRoot, batch.id);
    try {
      const text = await ctx.git.keptNote(path, ref);
      if (text === null) return null;
      const parsed = PendingMerge.safeParse(JSON.parse(text));
      if (parsed.success) return parsed.data;
      ctx.logger.warn({ batchId: batch.id, ref }, 'base merge note not understood');
    } catch (error) {
      ctx.logger.warn({ batchId: batch.id, ref, err: why(error) }, 'base merge note not read');
    }
    return null;
  }

  /** The branch holds the base with git's markers still in `paths`: no gate runs until a session resolves them. */
  function conflicted(
    batch: BatchDto,
    base: string,
    paths: readonly string[],
    extra: string | null = null,
    fresh = false,
  ): BaseUpdate {
    return {
      kind: 'conflicted',
      base,
      paths,
      ...(fresh ? { fresh: true as const } : {}),
      note:
        joined(
          `10db merged ${baseOf(batch)} into this branch and left git's conflict markers in ${named(paths)} for a session to resolve, so no gate ran on it.`,
          extra,
        ) ?? '',
    };
  }

  /**
   * The session committed a resolution of every file `pending` left with markers: the merge stands
   * with the base as its second parent, so the gate tests the merged branch. The generated
   * directories the merge took from the base are regenerated now, from the resolved sources.
   */
  async function resolved(batch: BatchDto, path: string, pending: PendingMerge): Promise<Merging> {
    const ref = mergeRef(ctx.worktreeRoot, batch.id);
    try {
      await ctx.git.deleteKeptRef(path, ref);
    } catch (error) {
      ctx.logger.warn({ batchId: batch.id, ref, err: why(error) }, 'base merge note not dropped');
    }
    tell(batch, () => {
      hideNotices(ctx.state, batch.id, [
        NOTICE_KEY.baseConflict,
        NOTICE_KEY.baseKept,
        NOTICE_KEY.baseUncommitted,
      ]);
    });
    const head = await ctx.git.head(path);
    ctx.logger.info(
      { batchId: batch.id, base: pending.from, head, files: pending.marked },
      'base conflicts resolved by a session',
    );
    return {
      update: {
        kind: 'merged',
        base: pending.from,
        head,
        note: `10db merged ${baseOf(batch)} into this branch, and a session resolved its conflicts in ${named(pending.marked)}.`,
      },
      regenerate:
        pending.regenerate.length > 0
          ? {
              kind: 'merged',
              from: pending.from,
              head: pending.head,
              fastForward: false,
              paths: pending.marked,
              regenerate: pending.regenerate,
            }
          : null,
    };
  }

  /**
   * A worktree 10db made: the base is merged into its branch. The generated directories a settled
   * merge took from the base are left to regenerate after the install (`regenerate`).
   */
  async function merge(
    batch: BatchDto,
    branch: string,
    path: string,
    from: string,
    options: BeforeGateOptions,
  ): Promise<Merging> {
    const migrationsFor = options.forMigrations?.task;
    const context = migrationsFor === undefined ? {} : { migrationsFor };
    const forPullRequest = options.forPullRequest === true;
    const holding = (held: BaseHeld) =>
      migrationsFor === undefined &&
      !forPullRequest &&
      options.inSession !== true &&
      options.afterPrerequisite !== true
        ? {}
        : { held };
    const origin = baseOf(batch);
    // An earlier gate merged the base and left markers: the merge stands, and what is left is whether
    // a session has resolved them.
    const pending = await pendingOf(batch, path);
    // A lane that waited on a prerequisite starts only on the base fetched now: the earlier merge,
    // its markers resolved or not, is carried into this one rather than answered for it. Its note
    // stays until this merge settles, so a merge that fails leaves it as it was.
    let carried: { readonly pending: PendingMerge; readonly waiting: readonly string[] } | null =
      null;
    if (pending !== null) {
      const waiting = await ctx.git.conflictMarkers(path, pending.marked);
      if (options.afterPrerequisite === true) carried = { pending, waiting };
      else if (waiting.length > 0)
        return alone(
          migrationsFor === undefined
            ? conflicted(batch, pending.from, waiting)
            : {
                ...notMerged(
                  batch,
                  `conflict markers in ${named(waiting)}`,
                  `${origin} is merged into this branch, but its conflicts in ${named(waiting)} are not resolved yet, so this gate ran without waiting for them.`,
                ),
                ...holding({ reason: 'conflict', paths: waiting }),
              },
        );
      // The hazard's merge leaves the regeneration to the next gate, which has a clean worktree.
      else if (migrationsFor === undefined) return resolved(batch, path, pending);
    }
    let merged: BranchMerge;
    try {
      // The directories the project's own packages make, on the branch and on the base (in any other
      // project the same paths are just files), and the paths the project declares.
      const generated = await generatedFor(ctx.git, getProject(db, batch.projectId), path, [
        `refs/heads/${branch}`,
        from,
      ]);
      merged = await ctx.git.mergeIntoBranch({
        repo: path,
        branch,
        from,
        message: `Merge ${origin} into ${branch}`,
        resolve:
          migrationsFor === undefined
            ? { generated, ...(options.inSession ? { leaveMarkers: true } : {}) }
            : { generated, generatedHeld: NOT_WHILE_WORKING },
      });
    } catch (error) {
      return alone(
        notMerged(
          batch,
          why(error),
          `10db couldn't merge ${origin} into this branch (${why(error)})${ranWithout(options, ', so this gate ran without its newer commits')}.`,
        ),
      );
    }
    switch (merged.kind) {
      case 'conflict': {
        const { paths } = merged;
        const reasons = new Map((merged.unresolved ?? []).map((u) => [u.path, u.reason]));
        // Read every conflicted path, not only the ones 10db left: a journal it would have settled by
        // taking the base's directory still shows the migration the branch must renumber.
        const taken = await takenIn(path, merged.from, merged.conflicted ?? paths);
        // The batch's tasks show it; no card asks the builder anything about a conflict that stands.
        // A pull request's caller raises the one card instead.
        // Whatever uncommitted changes a launch named are no longer what keeps the base out.
        tell(batch, () => {
          hideNotices(ctx.state, batch.id, [NOTICE_KEY.baseUncommitted]);
        });
        if (!forPullRequest)
          tell(batch, () => {
            showNotice(
              ctx.state,
              batch.id,
              baseNotices.conflict(batch, path, paths, { ...context, taken, reasons }),
            );
          });
        return alone({
          ...notMerged(
            batch,
            `conflict in ${named(paths)}`,
            `${origin} conflicts with this branch in ${named(paths)}, so this gate ran without its newer commits: a failure they fix shows here until the conflict is resolved, which the batch's tasks show.`,
          ),
          ...holding({
            reason: 'conflict',
            paths,
            unmarkable: (merged.unresolved ?? []).filter((u) => !u.markable),
          }),
        });
      }
      case 'blocked': {
        const { changed, kept } = merged;
        // Only a block that still names uncommitted changes keeps a launch's notice about them.
        if (changed.length === 0)
          tell(batch, () => {
            hideNotices(ctx.state, batch.id, [NOTICE_KEY.baseUncommitted]);
          });
        if (kept.length > 0 && !forPullRequest)
          tell(batch, () => {
            showNotice(ctx.state, batch.id, baseNotices.kept(batch, path, kept, context));
          });
        // A gate's note says it ran without the base; a lane launching has no gate note, so the
        // batch's tasks are told it started on the stale copy. A gate meeting a notice that is already
        // showing brings it up to date, so it names the files in the way now, not the ones a launch saw.
        const showing = batch.notices.some((n) => n.key === NOTICE_KEY.baseUncommitted);
        // A lane that waited on a prerequisite does not start on the stale copy.
        const startsStale = options.atLaunch === true && options.afterPrerequisite !== true;
        if (changed.length > 0 && (startsStale || showing))
          tell(batch, () => {
            showNotice(ctx.state, batch.id, baseNotices.uncommitted(batch, changed));
          });
        return alone({
          ...notMerged(
            batch,
            `in the way: ${named([...changed, ...kept])}`,
            joined(
              changed.length === 0
                ? null
                : `Uncommitted changes in ${named(changed)} are in the way of ${origin}'s newer commits, so this gate ran without them.`,
              kept.length === 0
                ? null
                : `10db didn't merge ${origin} because files in the worktree that git doesn't track are in the way (${named(kept)}). Don't remove or move them: they may be the builder's, and the batch's tasks show them. This gate ran without ${origin}'s newer commits.`,
            ) ??
              `Files are in the way of ${origin}'s newer commits, so this gate ran without them.`,
          ),
          // The builder's files outrank the task's own: only the builder can move them.
          ...holding(
            kept.length > 0
              ? { reason: 'untracked', paths: kept }
              : { reason: 'uncommitted', paths: changed },
          ),
        });
      }
      case 'up_to_date':
        // The earlier merge already brought this base in: what is left of it is as a gate finds it.
        if (carried !== null)
          return carried.waiting.length > 0
            ? alone(conflicted(batch, carried.pending.from, carried.waiting))
            : resolved(batch, path, carried.pending);
        break;
      case 'merged':
        break;
    }
    // The branch holds the base, the builder's own hand merge included: nothing is in its way.
    tell(batch, () => {
      hideNotices(ctx.state, batch.id, [
        NOTICE_KEY.baseConflict,
        NOTICE_KEY.baseKept,
        NOTICE_KEY.baseUncommitted,
      ]);
    });
    let unmoved: string | null = null;
    try {
      await moveBase(batch, path, merged.from);
    } catch (error) {
      ctx.logger.warn({ batchId: batch.id, err: why(error) }, 'batch base not moved');
      const held =
        merged.kind === 'merged'
          ? `10db merged ${origin} into this branch`
          : `This branch already holds ${origin}`;
      unmoved = `${held} but couldn't move the batch's base to it (${why(error)}), so this task's changes may still count ${origin}'s as its own.`;
    }
    if (merged.kind === 'up_to_date') return alone({ kind: 'up_to_date', note: unmoved });
    // A resolve step's first merge of the base is what its branch is put back from if it fails and
    // the pull request moves on (`conflict-resolve-end.ts`).
    const resolve = readConflictResolve(db, batch.id);
    if (resolve !== null && resolve.merge === null && !merged.fastForward)
      ctx.state.write((w) => {
        writeConflictResolve(w, batch.id, { ...resolve, merge: merged.head });
      });
    // What is left to settle: this merge's own, and what a carried merge left, its markers and the
    // directories it took from the base.
    const settled = carried === null ? merged : carriedInto(merged, carried.pending);
    const marked = [...new Set([...(carried?.waiting ?? []), ...(merged.marked ?? [])])];
    if (marked.length > 0) {
      // The merge commit stands with git's markers in these files. The generated directories wait
      // for the sources they come from, so 10db keeps what to regenerate until they are resolved.
      const note: PendingMerge = {
        from: settled.from,
        head: settled.head,
        marked: [...marked],
        regenerate: (settled.regenerate ?? []).map((r) => ({
          dir: r.dir,
          dropped: [...r.dropped],
        })),
      };
      // The note names the merge commit, so it can only be kept once the merge is made. Without it
      // the next gate finds the branch up to date with the base, and nothing would regenerate the
      // directories or report a migration they dropped: so a note that can't be kept is a card.
      let unkept: string | null = null;
      try {
        await ctx.git.keepNote(path, mergeRef(ctx.worktreeRoot, batch.id), JSON.stringify(note));
      } catch (error) {
        ctx.logger.warn({ batchId: batch.id, err: why(error) }, 'base merge note not kept');
        // The migrations the base's directory dropped from the branch are only in the note, so
        // name them here: otherwise the builder would diff against the merge's first parent.
        const dropped = note.regenerate.flatMap((r) => r.dropped).filter((f) => f.endsWith('.sql'));
        const lost =
          dropped.length > 0
            ? `, and the merge removed ${named(dropped)} from the branch, which nothing will check was made again`
            : '';
        const reason = `10db couldn't keep the note of what to regenerate (${why(error)}), so it won't regenerate them once the conflicts in ${named(marked)} are resolved${lost}`;
        unkept = `10db couldn't keep a note of this merge (${why(error)}), so the next gate won't know that ${named(marked)} still hold conflict markers.`;
        if (note.regenerate.length > 0) {
          await keepLost(batch, path, settled, forPullRequest);
          unkept = `${unregenerated(batch, path, settled, { why: reason, logPath: null, restored: false })} ${unkept}`;
        }
      }
      ctx.logger.info(
        { batchId: batch.id, base: merged.from, head: merged.head, files: marked },
        'base merged with conflict markers left for a session',
      );
      tell(batch, () => {
        showNotice(ctx.state, batch.id, baseNotices.resolving(batch, marked));
      });
      return alone(conflicted(batch, merged.from, marked, joined(unmoved, unkept), true));
    }
    ctx.logger.info(
      {
        batchId: batch.id,
        base: merged.from,
        head: merged.head,
        fastForward: merged.fastForward,
        files: merged.paths.length,
      },
      'base merged into the batch branch',
    );
    let earlier: string | null = null;
    if (carried !== null) {
      const ref = mergeRef(ctx.worktreeRoot, batch.id);
      try {
        await ctx.git.deleteKeptRef(path, ref);
      } catch (error) {
        ctx.logger.warn({ batchId: batch.id, ref, err: why(error) }, 'base merge note not dropped');
      }
      earlier = `A session resolved the conflicts an earlier merge of ${origin} left in ${named(carried.pending.marked)}.`;
    }
    const waiting = (settled.regenerate ?? []).length > 0;
    return {
      update: {
        kind: 'merged',
        base: merged.from,
        head: merged.head,
        note: joined(settledNote(batch, merged, !waiting), earlier, unmoved),
        ...(forPullRequest ? { resolved: merged.resolved ?? [] } : {}),
      },
      regenerate: waiting ? settled : null,
      ...(waiting
        ? { regeneratedNote: joined(settledNote(batch, merged, true), earlier, unmoved) }
        : {}),
      // A catch-up stopped by a broken install doesn't push this merge: its card cannot point to it.
      ...(forPullRequest
        ? { stoppedNote: joined(settledNote(batch, merged, !waiting, true), unmoved) }
        : {}),
    };
  }

  /**
   * Installs again when the lockfile at the worktree's HEAD is not the one its packages were last
   * installed from: a merge or a hand merge changed it, or the last install failed or was stopped.
   * Resolves with whether the packages now match it and the note to add, or with a stop.
   */
  async function install(
    batch: BatchDto,
    project: ProjectDto,
    path: string,
    signal: AbortSignal,
  ): Promise<Installed> {
    const first = await installOnce(batch, project, path, signal, false);
    if (first.kind !== 'done') return first;
    if (first.broken === undefined) return first;
    // A failed install (`final`) never gets the second pass: `refresh` already started it over, or
    // it was a timeout or a refused host that a repeat would only meet again, or no pnpm could run
    // it. It is reported as it is. Among installs that exited zero and left the copy broken, only
    // `refresh`'s retry after a failed install (`installs` 2 and not `final`) rules the second pass
    // out: it would be that same install from nothing again. A copy broken on arrival makes
    // `refresh` remove node_modules before its first install (`startedOver`, `installs` 1): if that
    // install exits zero and the copy is still broken, the second pass runs, and that is two
    // installs. `refresh` adds no retry to a start over it was asked for, so one gate runs two
    // installs at most.
    if (first.final === true || (first.installs ?? 0) >= 2) return first;
    // The first recovery is automatic: remove node_modules, install from nothing, and let the step
    // run if that resolves. Only a second broken install in a row is reported
    // (`decisions/2026-11-03-a-broken-install-repairs-itself-once.md`).
    ctx.logger.warn(
      { batchId: batch.id, unresolved: first.broken },
      'worktree install left the copy broken; starting over once',
    );
    const secondPass = await installOnce(batch, project, path, signal, true);
    if (secondPass.kind !== 'done') return secondPass;
    // What the card says ran is every install of both passes.
    const installs = (first.installs ?? 0) + (secondPass.installs ?? 0);
    const second: Extract<Installed, { readonly kind: 'done' }> = {
      ...secondPass,
      ...(installs === 0 ? {} : { installs }),
      ...(first.startedOver === true || secondPass.startedOver === true
        ? { startedOver: true as const }
        : {}),
    };
    // What the second pass answers can't say the copy is whole: it may have thrown, or found no
    // node_modules to expect anything of. So the copy itself is asked, and only a whole one goes on.
    // An install that exited non-zero with every link whole goes on too, with its failure in the note.
    const after = checkInstall(path);
    if (after.kind !== 'whole') {
      return {
        ...second,
        ok: false,
        broken: after.kind === 'broken' ? describeBroken(after) : first.broken,
      };
    }
    noticeRepaired(ctx, batch.id, first.broken);
    return second;
  }

  /** One install, and the check after it; `again` removes `node_modules` first whatever it holds. */
  async function installOnce(
    batch: BatchDto,
    project: ProjectDto,
    path: string,
    signal: AbortSignal,
    again: boolean,
  ): Promise<Installed> {
    try {
      const lockfile = await ctx.git.blobAt(path, 'HEAD', PNPM_LOCKFILE);
      if (lockfile === null) return { kind: 'done', ok: true, note: null };
      const recorded = installedLockfile(db, batch.id);
      // A copy that was installed (it has a node_modules, or an install passed and was recorded)
      // must still resolve what its lockfile names, whether or not the lockfile changed: an install
      // made outside the sandbox, or one the sandbox stopped half way, leaves a node_modules the
      // gate's tools cannot start from. A project with neither was never installed, and is left so.
      const expected = existsSync(join(path, 'node_modules')) || recorded !== null;
      const before = expected ? checkInstall(path) : { kind: 'not_pnpm' as const };
      if (lockfile === recorded && before.kind !== 'broken' && !again)
        return { kind: 'done', ok: true, note: null };
      if (before.kind === 'broken')
        ctx.logger.warn(
          { batchId: batch.id, unresolved: before.unresolved, total: before.total },
          'worktree packages do not match the lockfile; installing again',
        );
      const installed = await ctx.dependencies.refresh({
        owner: { kind: 'batch', id: batch.id },
        project,
        path,
        signal,
        // A broken copy is one an install is expected for, even when its node_modules is gone.
        ...(before.kind === 'broken' || again ? { seeded: false } : {}),
        ...(again ? { startOver: true as const } : {}),
      });
      // A failed install with every package resolved goes on to the gate, with the failure in its note.
      await recordInstall(ctx, batch.id, path, installed, { goesOnAfterFailure: true });
      const after = expected && installed.kind !== 'aborted' ? checkInstall(path) : null;
      const broken = after?.kind === 'broken' ? describeBroken(after) : undefined;
      switch (installed.kind) {
        case 'aborted':
          return { kind: 'aborted' };
        case 'failed': {
          ctx.logger.warn(
            {
              batchId: batch.id,
              exitCode: installed.exitCode,
              logPath: installed.logPath,
              blockedHosts: installed.blockedHosts,
            },
            'worktree dependencies not installed before the gate',
          );
          try {
            await raiseInstallHostCards(ctx, project.id, installed);
          } catch (error) {
            ctx.logger.warn({ batchId: batch.id, err: why(error) }, 'base card not updated');
          }
          const how = installed.timedOut ? 'timed out' : `exit ${String(installed.exitCode)}`;
          const blocked =
            installed.blockedHosts.length === 0
              ? ''
              : ` The sandbox blocked it from reaching ${named(installed.blockedHosts)}.`;
          return {
            kind: 'done',
            ok: false,
            // With no install run (no trustworthy pnpm) the exit code is made up: the reason is the text.
            note:
              installed.installs === 0
                ? `10db could not run the install this branch's lockfile needs (${installed.tail.trim()}; log: ${installed.logPath}), so its packages may not match it.`
                : `The install this branch's lockfile needs failed (${how}; log: ${installed.logPath}), so its packages may not match it.${blocked}`,
            final: true as const,
            ...(installed.installs !== 0
              ? {}
              : installed.unmetNodePin === undefined
                ? { noPnpm: true as const }
                : { noNode: true as const }),
            installs: installed.installs,
            ...(installed.startedOver ? { startedOver: true as const } : {}),
            ...(broken === undefined ? {} : { broken }),
          };
        }
        case 'installed':
          ctx.logger.info(
            { batchId: batch.id, logPath: installed.logPath, durationMs: installed.durationMs },
            'worktree dependencies installed',
          );
          return {
            kind: 'done',
            ok: broken === undefined,
            note: null,
            installs: installed.installs,
            ...(installed.startedOver ? { startedOver: true as const } : {}),
            ...(broken === undefined ? {} : { broken }),
          };
        case 'skipped':
          return {
            kind: 'done',
            ok: broken === undefined,
            note: null,
            ...(broken === undefined ? {} : { broken }),
          };
      }
    } catch (error) {
      if (signal.aborted) return { kind: 'aborted' };
      ctx.logger.warn({ batchId: batch.id, err: why(error) }, 'worktree install not run');
      return {
        kind: 'done',
        ok: false,
        note: `10db couldn't run the install this branch's lockfile needs (${why(error)}), so its packages may not match it.`,
      };
    }
  }

  async function update(
    batchId: BatchId,
    signal: AbortSignal,
    options: BeforeGateOptions,
  ): Promise<BaseUpdate> {
    // A function, so a check after an await is not narrowed away by the one before it.
    const stopped = (): boolean => signal.aborted;
    const batch = getBatch(db, batchId);
    if (batch.branch === null)
      return notMerged(batch, 'no branch', 'The batch has no branch yet, so nothing was merged.');
    const project = getProject(db, batch.projectId);
    // A local base is the local branch, and nothing is fetched.
    const local = hasLocalBase(db, batchId);
    const from = batchBaseRef(db, batchId);
    let merging: Merging | null = null;
    // Once per gate, in the project's checkout, whose pin holds the origin the builder trusted; a
    // worktree shares its refs.
    try {
      if (!local) await ctx.git.fetch(project.repoPath, batch.baseBranch, networkCall(ctx, signal));
    } catch (error) {
      if (stopped()) return { kind: 'aborted' };
      if (options.atLaunch && !options.afterPrerequisite)
        try {
          showNotice(ctx.state, batch.id, baseNotices.fetchFailed(batch, error));
        } catch (noticeError) {
          ctx.logger.warn({ batchId, err: why(noticeError) }, 'fetch notice not written');
        }
      merging = alone(
        notMerged(
          batch,
          why(error),
          `10db couldn't fetch ${batch.baseBranch} from origin (${why(error)})${ranWithout(options, `, so this gate ran on the branch without any newer commits on ${batch.baseBranch}`)}.`,
        ),
      );
    }
    if (merging === null)
      try {
        hideNotices(ctx.state, batch.id, [NOTICE_KEY.baseFetch]);
      } catch (error) {
        ctx.logger.warn({ batchId, err: why(error) }, 'fetch notice not cleared');
      }
    if (stopped()) return { kind: 'aborted' };
    merging ??=
      batch.worktreePath === null
        ? alone(
            options.afterPrerequisite
              ? await mergeShared(batch, batch.branch, from, signal)
              : await shared(batch, batch.branch, from),
          )
        : await merge(batch, batch.branch, batch.worktreePath, from, options);
    const merged = merging.update;
    const path = batch.worktreePath;
    const pending = merging.regenerate;
    const forPullRequest = options.forPullRequest === true;
    const stop = async (): Promise<BaseUpdate> => {
      if (pending !== null && path !== null) {
        await keepLost(batch, path, pending, forPullRequest);
        // A catch-up's merge goes back and its worktree goes: a card would name both.
        unregenerated(batch, path, pending, STOPPED, { card: !forPullRequest });
      }
      // A merge made before the stop, for the caller to put back (a catch-up's).
      const head = merged.kind === 'merged' ? merged.head : pending?.head;
      return forPullRequest && head !== undefined ? { kind: 'aborted', head } : { kind: 'aborted' };
    };
    if (merged.kind === 'aborted' || stopped()) return stop();
    // Asked for the migrations hazard, the task's session waits on it: the next gate installs. Its
    // merge settled no generated directory (`NOT_WHILE_WORKING`), so none waits to be regenerated.
    if (path === null || options.forMigrations) return merged;
    // A lane that waited on a prerequisite does not start without the base, so nothing is installed
    // for it: a broken install must not answer for the missing merge, which lets the lane start.
    if (options.afterPrerequisite && merged.kind === 'not_merged') return merged;
    const installed = await install(batch, project, path, signal);
    if (installed.kind === 'aborted' || stopped()) return stop();
    // The packages still do not resolve what the lockfile names, so the gate's tools would not even
    // start; the gate does not run, and the generated directories wait for a working install. A
    // pull request's catch-up only tests and pushes a merge, so with none the install stops nothing,
    // and a merge it does stop goes back, with the catch-up's own card saying so.
    if (installed.broken !== undefined && (!forPullRequest || merged.kind === 'merged')) {
      const left = (pending?.regenerate ?? []).map((r) => r.dir);
      if (pending !== null) {
        const lost = await keepLost(batch, path, pending, forPullRequest);
        const putBack = forPullRequest && lost !== null;
        const note = unregenerated(
          batch,
          path,
          pending,
          { why: 'the install is broken', logPath: null, restored: false },
          { lost: putBack, card: !forPullRequest },
        );
        // A catch-up with no check would push the merge, and the merge lacks the migration.
        if (putBack)
          return {
            kind: 'uncarried',
            head: merged.kind === 'merged' ? merged.head : pending.head,
            note: joined(note, uncarriedSaid(lost)) ?? uncarriedSaid(lost),
            ...unreadableMark(lost),
          };
      }
      return {
        kind: 'install_broken',
        note:
          joined(
            forPullRequest && merged.kind === 'merged'
              ? (merging.stoppedNote ?? merged.note)
              : merged.note,
            `The install in this copy is broken: ${installed.broken}. ${installsSaid(installed.installs ?? 0, installed.startedOver === true)}${installed.note === null ? '' : ` (${installed.note})`}. This is the copy's packages, not the task's code, so no fix attempt was counted.`,
          ) ?? 'The install in this copy is broken.',
        ...(merged.kind === 'merged' ? { head: merged.head } : {}),
        ...(left.length > 0 ? { unregenerated: left } : {}),
        ...(installed.noPnpm === true ? { noPnpm: true as const } : {}),
        ...(installed.noNode === true ? { noNode: true as const } : {}),
      };
    }
    switch (merged.kind) {
      // Installed now, so the session works with the merged packages; its markers are not regenerated from.
      case 'conflicted':
        return { ...merged, note: joined(merged.note, installed.note) ?? merged.note };
      case 'not_merged':
        return { ...merged, note: joined(merged.note, installed.note) ?? merged.note };
      case 'up_to_date':
        return { ...merged, note: joined(merged.note, installed.note) };
      // The merge step never says so: only the install, above, and a later check do.
      case 'install_broken':
      case 'uncarried':
      case 'unregenerated':
        return merged;
      case 'merged': {
        if (pending === null) {
          // Nothing to regenerate from: the files stay as they were, so a standing notice does too.
          return { ...merged, note: joined(merged.note, installed.note) };
        }
        // Its own stop says so on the card; once it has run, a stop leaves nothing undone.
        const regenerated = await regenerate(
          batch,
          project,
          batch.branch,
          path,
          pending,
          // Read by the merge step, before the install: the head 10db's merge (or the session) left.
          merged.head,
          installed.ok,
          options,
          signal,
        );
        if (regenerated.kind === 'aborted') return regenerated;
        if (stopped())
          return forPullRequest ? { kind: 'aborted', head: regenerated.head } : { kind: 'aborted' };
        // The merge's note says its generated directories were regenerated only once they were.
        const settled =
          regenerated.made === true ? (merging.regeneratedNote ?? merged.note) : merged.note;
        const note = joined(settled, regenerated.note, installed.note);
        if (regenerated.uncarried === true)
          return {
            kind: 'uncarried',
            head: regenerated.head,
            note: note ?? '',
            ...(regenerated.unreadable === true ? { unreadable: true } : {}),
          };
        // Not the merge's own note: it names the directories the merge took from the base, and
        // this card has its own words for what became of them.
        if (regenerated.unregenerated === true)
          return {
            kind: 'unregenerated',
            head: regenerated.head,
            note: joined(regenerated.note, installed.note) ?? '',
          };
        return {
          ...merged,
          head: regenerated.head,
          note,
          ...(regenerated.renumbered === undefined ? {} : { renumbered: regenerated.renumbered }),
        };
      }
    }
  }

  /** Each batch's latest gate, which the next one waits for. */
  const gates = new Map<BatchId, Promise<unknown>>();

  const baseUpdates: BaseUpdates = {
    gate<T>(batchId: BatchId, signal: AbortSignal, run: () => Promise<T>): Promise<T | null> {
      const ahead = gates.get(batchId) ?? Promise.resolve();
      const turn = new Promise<boolean>((resolve) => {
        if (signal.aborted) {
          resolve(false);
          return;
        }
        const onAbort = (): void => {
          resolve(false);
        };
        signal.addEventListener('abort', onAbort, { once: true });
        void ahead.then(() => {
          signal.removeEventListener('abort', onAbort);
          resolve(true);
        });
      });
      const next = turn.then((go) => (go ? run() : null));
      // The next gate waits for the one ahead too: a gate stopped while waiting holds no turn.
      const settled = Promise.all([ahead, next]).then(
        () => undefined,
        () => undefined,
      );
      gates.set(batchId, settled);
      // The last gate of a batch to settle forgets it, so finished batches hold no entry.
      void settled.then(() => {
        if (gates.get(batchId) === settled) gates.delete(batchId);
      });
      return next;
    },
    async beforeGate(batchId, signal, options = {}) {
      // A function, so the check in the catch below is not narrowed away by the one before it.
      const stopped = (): boolean => signal.aborted;
      if (stopped()) return { kind: 'aborted' };
      try {
        const batch = getBatch(db, batchId);
        if (options.standingOnly === true)
          return await standing(batch, { kind: 'up_to_date', note: null }, options);
        const answer = await update(batchId, signal, options);
        // No gate follows: a lane is told by the notice, and a hazard's task waits only for the base.
        return options.atLaunch === true || options.forMigrations !== undefined
          ? answer
          : await standing(batch, answer, options);
      } catch (error) {
        if (stopped()) return { kind: 'aborted' };
        ctx.logger.warn({ batchId, err: why(error) }, 'base not merged before the gate');
        return {
          kind: 'not_merged',
          note: `10db couldn't bring the base into this branch (${why(error)})${ranWithout(options, ', so this gate ran on it as it is')}.`,
        };
      }
    },
    async atLaunch(batchId, signal, launch = {}) {
      const batch = getBatch(db, batchId);
      // The builder's own checkout is merged into only for a lane that waited on a prerequisite. A
      // resolve step merges the base, its conflicts left as markers for the session: that is what it
      // was made for.
      const resolve = readConflictResolve(db, batchId) !== null;
      const waited = launch.afterPrerequisite === true;
      if ((batch.worktreePath === null && !waited) || keepsItsHead(db, batchId))
        return { kind: 'up_to_date', note: null };
      const update = await baseUpdates.gate(batchId, signal, () =>
        baseUpdates.beforeGate(batchId, signal, {
          atLaunch: true,
          ...(waited ? { afterPrerequisite: true } : {}),
          ...(resolve || launch.inSession === true ? { inSession: true } : {}),
        }),
      );
      return update ?? { kind: 'aborted' };
    },
    async holdsBase(batchId, signal) {
      try {
        const batch = getBatch(db, batchId);
        const { repoPath } = getProject(db, batch.projectId);
        if (!hasLocalBase(db, batchId))
          await ctx.git.fetch(repoPath, batch.baseBranch, networkCall(ctx, signal));
        return await ctx.git.isAncestor(
          batchCheckout(db, batch),
          batchBaseRef(db, batchId),
          'HEAD',
        );
      } catch (error) {
        ctx.logger.warn({ batchId, err: why(error) }, 'base not compared with the checkout');
        return false;
      }
    },
  };
  return baseUpdates;
}
