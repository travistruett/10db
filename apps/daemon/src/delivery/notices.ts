import {
  BatchId,
  CardDecider,
  DecisionRule,
  INSTALL_REPAIRED_NOTICE_KEY,
  LEFT_OUT_NOTICE_KEY,
  MIGRATIONS_RENUMBERED_NOTICE_KEY,
  MIGRATIONS_UNCARRIED_NOTICE_KEY,
  NOTICE_LINE_MAX,
  type BatchDto,
  type FailingCheckDto,
  type Notice,
} from '@10db/contracts';
import { z } from 'zod';
import { worktreeMergeCommand, worktreeRestoreCommand } from '../git';
import { CardTier } from '../inbox';
import { revertCommitLine } from '../team';
import { detailOf, inSteps, listPaths, RERAN, testLines, type DeliveryNotice } from './cards';
import { flakeNote, type FlakyTest } from './flaky-tests';
import type { GateStepFailure } from './gate-failures';
import type { TakenNumber } from './migration-numbers';

/**
 * What a batch's tasks show on their cards and drawers while something stands that asks the builder
 * nothing: the branch can't take its base yet, or its pull request waits to be merged by hand. Each is
 * a `Notice` on the batch, written when the cause is found and cleared when it is gone. Writing the same
 * notice again changes nothing, so a gate that meets the same cause again raises nothing and tells no
 * one (`decisions/2026-10-31-notices-not-cards.md`).
 */
export const NOTICE_KEY = {
  /** The branch conflicts with its base. */
  baseConflict: 'base-conflict',
  /** Files git doesn't track keep the base out. */
  baseKept: 'base-kept',
  /** A lane launched without the base's newer commits because origin could not be fetched. */
  baseFetch: 'base-fetch',
  /** The base merged but 10db couldn't regenerate the generated files it took from it. */
  baseRegenerate: 'base-regenerate',
  /** A lane launched without the base's newer commits because uncommitted changes were in the way. */
  baseUncommitted: 'base-uncommitted',
  /** The pull request waits for the builder to merge it. */
  merge: 'pull-request-merge',
  /** The pull request was clean with every required check passed and auto-merge on, and 10db merged it because GitHub had not. */
  autoMergeStalled: 'auto-merge-stalled',
  /** The shipping gate failed once, in tests the batch didn't change, and passed when run again. */
  gateRerun: 'gate-rerun',
  /** The shipping gate failed only in tests that passed when 10db ran just their files again. */
  gateFlaky: 'gate-flaky',
  gateHeld: 'gate-held',
  /** 10db merged the base into the open pull request's branch. */
  update: 'pull-request-update',
  /** The landing line could not move the pull request onto its base. Its record is the head it stopped at. */
  landingLine: 'landing-line',
  /** The line left the pull request out because its local branch holds commits GitHub lacks; it stays until a check passes. */
  landingLineBranch: 'landing-line-branch',
  /** The branch the batch lands in lacks commits the project's base branch has. */
  landingBehind: 'landing-behind',
  /** The branch the batch lands in is used by no other task under way or unfinished batch, and isn't the project's base. */
  landingUnused: 'landing-unused',
  /** The batch is a landing's second, because the landing's earlier batch had already shipped. */
  landingShipped: 'landing-shipped',
  /** A copy was cut without the ignored directories a seed clones, and 10db could not make them. */
  seedSkipped: 'seed-skipped',
  /** A restore brought the batch here without its branch, which was made again. */
  restoreRemade: 'restore-remade',
  /** A copy's install skipped the install scripts of packages the project allows to build. */
  scriptsSkipped: 'install-scripts-skipped',
  /** The pull request's head has no run of the checks GitHub requires, and 10db could not start them. */
  checksNeverStarted: 'checks-never-started',
  /**
   * GitHub holds the pull request for a required check no workflow of its head reports. Its record is
   * the head, so the base's rules are read once per head.
   */
  requiredCheckMissing: 'required-check-missing',
  /** A required check GitHub cancelled stayed cancelled after 10db ran it again, or 10db could not run it again. */
  checksCancelled: 'checks-cancelled',
  /**
   * 10db ran a cancelled required check again. The key ends in `:` and the head it ran for, so a
   * restarted daemon reads that head as already asked and never runs it a second time.
   */
  checksRerun: 'checks-rerun',
  /**
   * GitHub cancelled a required job because no hosted runner picked it up, and 10db ran it again. The
   * key ends in `:` and the head, and its record counts the reruns for that head, so a restart keeps
   * the count and a new head starts from zero.
   */
  checksNoRunner: 'checks-no-runner',
  /**
   * The pull request's failing required checks fail on its base too, so 10db started no fix. The key
   * ends in `:` and the head; its record says since when and which checks, so a restart keeps the wait.
   */
  checksWaitingOnBase: 'checks-waiting-on-base',
  /**
   * A required check fails for the cause another pull request's CI fix is for, so 10db started none
   * here. Its record says which checks wait on which pull request, across heads.
   */
  checksWaitingOnFix: 'checks-waiting-on-fix',
  /**
   * A required check failed on the pull request's head, the base passing it, and 10db ran it again
   * once before fixing it. The key ends in `:` and the head; its record says which runs and jobs were
   * run and how the rerun came out, so a restart never runs the head's checks a second time.
   */
  checksFailedRerun: 'checks-failed-rerun',
  /**
   * Required checks fail and a CI fix, this pull request's or another's, is correcting them, so the
   * builder is asked for nothing about those.
   */
  checksBeingFixed: 'checks-being-fixed',
  /** 10db stopped fixing the pull request's CI and asks the builder later, unless the checks recover first. */
  ciOutOfMoves: 'ci-out-of-moves',
  /** A task started over from a failed attempt whose commits are still on the batch's branch. */
  supersededAttempt: 'superseded-attempt',
  /** Every run of the batch was cancelled and left edits or commits, so the batch waits instead of shipping. */
  cancelledKept: 'cancelled-kept',
  /** The install before a gate left the copy broken, and 10db removed node_modules and installed again. */
  installRepaired: INSTALL_REPAIRED_NOTICE_KEY,
  /** A merge of the base re-created the batch's migrations under new numbers. */
  migrationsRenumbered: MIGRATIONS_RENUMBERED_NOTICE_KEY,
  /** A merge of the base lost migrations of the batch's that 10db could not re-create. */
  migrationsUncarried: MIGRATIONS_UNCARRIED_NOTICE_KEY,
} as const;

/** A migration of the batch's that moved: its tag before the base came in, and now. */
const RenumberedMigration = z.object({ from: z.string().min(1), to: z.string().min(1) });
export type RenumberedMigration = z.infer<typeof RenumberedMigration>;

/**
 * A migration of the batch's that a merge lost: its tag, the commit whose tree still has its file,
 * and the base that merge took, whose migrations of that name aren't this one. A notice an older
 * daemon wrote has no `base`.
 */
const UncarriedMigration = z.object({
  tag: z.string().min(1),
  at: z.string().min(1),
  base: z.string().min(1).optional(),
});
export type UncarriedMigration = z.infer<typeof UncarriedMigration>;

/**
 * What `notice` keeps, read as `schema`. Empty when there is no notice; null when there is one whose
 * record is missing (`fitNotice` leaves out one that is too long) or unreadable, so a caller can tell
 * "nothing listed" from "a list that could not be read".
 */
function recordIn<T>(notice: Notice | undefined, schema: z.ZodType<T>): T[] | null {
  if (notice === undefined) return [];
  if (notice.record === undefined) return null;
  try {
    const parsed = z.array(schema).safeParse(JSON.parse(notice.record));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * The migrations the batch's lost-migrations `notice` lists: none without a notice; null when the
 * notice is there and its list can't be read, which must never count as "all carried".
 */
export const uncarriedIn = (notice: Notice | undefined): UncarriedMigration[] | null =>
  recordIn(notice, UncarriedMigration);

/**
 * What a gate, a session's brief and a card are told in place of the notice's text when its list
 * can't be read. That text won't do: `fitNotice` cuts the body of a list long enough to lose its
 * record, steps and all, and a later merge's losses never reach it (`keepLost`). Nothing but the list
 * could clear the notice, so its steps wouldn't either.
 */
const UNREADABLE_LOST =
  "A merge of the base lost migrations of this work's, and the list of them could not be read from its lost-migrations notice, so 10db cannot tell whether the journal holds them. The notice's text may be cut short and may miss migrations lost since, so it is not the whole list. Re-creating migrations won't clear this notice, so don't: no gate passes and nothing ships while it stands. Only the builder ends it, by checking the journal and clearing the notice on the card 10db raised, or by giving up the work.";

/** What the lost-migrations `notice` tells a lane or the builder: its text, while its list reads. */
export const uncarriedSaid = (notice: Notice): string =>
  uncarriedIn(notice) === null ? UNREADABLE_LOST : notice.body;

/** One line per migration, saying where it went. */
export const renumberedLines = (moved: readonly RenumberedMigration[]): string =>
  moved.map(({ from, to }) => `- ${from} → ${to}`).join('\n');

/** What a batch's tasks, and every later step's brief, are told about its renumbered migrations. */
export const migrationNotices = {
  /**
   * The merge stands without `lost`, and 10db could not make them again. No gate passes until the
   * branch's journal holds each one, since a custom migration's loss changes no snapshot a check
   * could see, so this says what the lane has to do.
   */
  uncarried: (lost: readonly UncarriedMigration[]): Notice => {
    const one = lost.length === 1;
    return {
      key: NOTICE_KEY.migrationsUncarried,
      tone: 'warning',
      line: `${String(lost.length)} of this work's migrations ${one ? 'was' : 'were'} lost merging the base: ${lost.map((m) => m.tag).join(', ')}`,
      body: `10db merged the base into this work's branch, and both had added migrations, but it could not re-create these after the base's:\n${lost.map((m) => `- ${m.tag} (its file is in ${m.at})`).join('\n')}\n\nNo gate passes and nothing ships until the journal holds ${one ? 'it' : 'them all'}. The task takes the migrations hazard, then re-creates ${one ? 'it' : 'each'} after the base's, in this order and under the same name: the package's generate with --name <name>, or for a hand-written one with --custom --name <name> and its SQL copied back byte for byte from the commit named.`,
      record: JSON.stringify(lost),
    };
  },
  /**
   * `moved` joins what `earlier`, the batch's notice so far, already lists: a migration renumbered
   * again keeps its first tag, so the list runs from the names the batch's work knows to the names
   * that hold now. A migration renumbered again from a tag the list already starts at (a catch-up
   * that began over from the same branch) replaces its line rather than adding one.
   */
  renumbered: (earlier: Notice | undefined, moved: readonly RenumberedMigration[]): Notice => {
    // A list that can't be read starts over: the notice is only a courtesy, and blocks nothing.
    const all = recordIn(earlier, RenumberedMigration) ?? [];
    for (const { from, to } of moved) {
      const chained = all.findIndex((m) => m.to === from);
      const at = chained >= 0 ? chained : all.findIndex((m) => m.from === from);
      const first = all[at];
      if (first === undefined) all.push({ from, to });
      else all[at] = { from: first.from, to };
    }
    return {
      key: NOTICE_KEY.migrationsRenumbered,
      tone: 'info',
      line: `${String(all.length)} of this work's migrations ${all.length === 1 ? 'was' : 'were'} renumbered after the base's`,
      body: `10db merged the base into this work's branch, and both had added migrations, so it re-created this work's after the base's. These changed number:\n${renumberedLines(all)}\n\nDocs that name a renumbered migration are the task's to fix: 10db changed only the migrations directory, so any doc, comment or test that names an old tag must be made to say the new one.`,
      record: JSON.stringify(all),
    };
  },
};

/** What a batch's tasks are told about an install 10db repaired by itself. */
export const installNotices = {
  /** An install left the copy broken; a check after the install that started over found it whole. */
  repaired: (unresolved: string, at: Date): Notice => {
    const when = `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
    return {
      key: NOTICE_KEY.installRepaired,
      tone: 'info',
      line: `The install in this copy was repaired at ${when}`,
      body: `An install left this copy's packages broken (${unresolved}). At ${when} 10db removed node_modules and installed again from the lockfile. A check after that found every package resolved, so the step went on with no card and no attempt counted.`,
    };
  },
};

/**
 * What a batch's tasks are told when tasks in it failed, started over in a run of their own, and
 * left their failed attempts' commits on the batch's branch: those commits are unverified, so the
 * batch doesn't ship by itself, and Ship anyway would put them in its pull request.
 */
export const supersededNotices = {
  committed: (batch: BatchDto, titles: readonly string[]): Notice => {
    const named = titles.map((t) => `"${t}"`).join(', ');
    const one = titles.length === 1;
    return {
      key: NOTICE_KEY.supersededAttempt,
      tone: 'warning',
      line: `${named} started over; ${one ? 'its' : 'their'} failed attempt${one ? '' : 's'}' commits are still on this branch`,
      body: `${named} failed here and ${one ? 'was' : 'were'} started over in a new run, which does the work again from ${batch.baseBranch}. Nothing will run the failed attempt${one ? '' : 's'} again, but the commits ${one ? 'it' : 'they'} made are still on ${batch.branch ?? 'the branch'}, and no gate or review passed them. So this work doesn't ship by itself.\n\nShip anyway puts those commits in the pull request with the other tasks' work, and the new run may then conflict with them or repeat them. To keep them out, revert them on the branch first, then Ship anyway, or give up the work.`,
    };
  },
  /**
   * The batch holds a failed attempt that left no commits, because the fresh start meant to replace
   * it was refused: nothing runs the task now, and the batch waits so the builder can start again.
   */
  refusedStart: (titles: readonly string[]): Notice => {
    const named = titles.map((t) => `"${t}"`).join(', ');
    const one = titles.length === 1;
    return {
      key: NOTICE_KEY.supersededAttempt,
      tone: 'warning',
      line: `${named} failed here and ${one ? 'its' : 'their'} start over was refused: this work is waiting`,
      body: `${named} failed here and ${one ? 'was' : 'were'} started over, but that new start was refused, so nothing is running ${one ? 'it' : 'them'} now. This work keeps the failed attempt${one ? '' : 's'} so ${one ? 'it' : 'they'} can still be tried again, and doesn't ship by itself.\n\nStart ${one ? 'the task' : 'the tasks'} again to try again, or Ship anyway to ship the other tasks' work without ${one ? 'it' : 'them'}. Closing ${one ? 'the task' : 'the tasks'} lets the rest ship by itself.`,
    };
  },
};

/** The most uncommitted paths a cancelled-work notice names; the rest are counted. */
const CANCELLED_PATHS_SHOWN = 10;

/**
 * What a batch's tasks are told when every run of the batch was cancelled: nothing ships, and what
 * the runs left stays where it was until the task starts again or the cleanup sweep saves it.
 */
export const keptRunNotices = {
  /**
   * `where` is the folder holding the uncommitted `paths`; `commits` are the run's commits on the branch.
   * Starting a task of the batch again joins it there, so the new run goes on from them. A batch in a
   * copy of its own with no pull request is one the cleanup sweep parks (`cancelled-park.ts`), so its
   * notice says the copy goes then and the work comes back at the task's next start.
   */
  kept: (
    batch: BatchDto,
    kept: { readonly where: string; readonly paths: readonly string[]; readonly commits: number },
  ): Notice => {
    const branch = batch.branch ?? 'the batch branch';
    const parts: string[] = [];
    if (kept.paths.length > 0) {
      const shown = kept.paths.slice(0, CANCELLED_PATHS_SHOWN);
      const more = kept.paths.length - shown.length;
      parts.push(
        `${String(kept.paths.length)} uncommitted file${kept.paths.length === 1 ? '' : 's'} in ${kept.where}:\n${shown.map((p) => `- ${p}`).join('\n')}${more > 0 ? `\n- and ${String(more)} more` : ''}`,
      );
    }
    if (kept.commits > 0)
      parts.push(
        `${String(kept.commits)} commit${kept.commits === 1 ? '' : 's'} on ${branch}, which are not in any pull request`,
      );
    const parks = batch.worktreePath !== null && batch.prUrl === null;
    const later = parks
      ? " If the task is not started again first, 10db's next cleanup, which runs every 6 hours, saves this work with the task and removes the copy. The task's next start then puts the work back in a new copy."
      : '';
    return {
      key: NOTICE_KEY.cancelledKept,
      tone: 'info',
      line: `Cancelled: nothing shipped, and its work is kept in ${kept.where}`,
      body: `The run was cancelled, so 10db did not ship this work. What it left is kept:\n\n${parts.join('\n\n')}\n\nStarting the task again goes on from them, in the same copy.${later} To give them up instead, abandon this batch.`,
    };
  },
};

/**
 * What a task's drawer says once its batch shipped without its run: the run stays as it was, and its
 * work is not in the pull request. `happened` opens each body, `bringBack` closes the first two and
 * `rerun` the last.
 */
function leftOutNoticeSet(happened: string, bringBack: string, rerun: string) {
  return {
    /** Its `count` commits on the batch's branch were undone in the one commit `revert`. */
    reverted: (count: number, revert: string): Notice => ({
      key: LEFT_OUT_NOTICE_KEY,
      tone: 'info',
      line: `Left out of the pull request: ${count === 1 ? 'its commit was' : `its ${String(count)} commits were`} reverted`,
      body: `${happened} 10db reverted ${count === 1 ? 'its commit' : `its ${String(count)} commits`} on the branch in one commit (${revert.slice(0, 9)}) before the work shipped, so the pull request has none of this task's changes and all of the finished tasks'.\n\n${bringBack}\n\n${revertCommitLine(revert)}`,
    }),
    /**
     * The run's record names `revert`, which is still on the branch, but no revert on the branch lists
     * a commit of the task and this answer reverted none of them. A run with a commit a revert lists
     * gets `reverted` instead, naming that revert. Either kind of run may or may not have been retried,
     * so the wording says nothing of a retry. The revert line is what a Retry reads to tell the session.
     */
    alreadyReverted: (revert: string): Notice => ({
      key: LEFT_OUT_NOTICE_KEY,
      tone: 'info',
      line: 'Left out of the pull request: its commits were already reverted',
      body: `${happened} Its commits on the branch were reverted by an earlier answer (${revert.slice(0, 9)}) and none has been added since, so 10db reverted nothing more, and the pull request has none of this task's changes.\n\n${bringBack}\n\n${revertCommitLine(revert)}`,
    }),
    /** It had no commit on the branch, so the pull request already lacked its work. */
    nothingToRevert: (): Notice => ({
      key: LEFT_OUT_NOTICE_KEY,
      tone: 'info',
      line: 'Left out of the pull request: it had no commits to revert',
      body: `${happened} It had no commits on the branch that were still there, so 10db reverted nothing, and the pull request has none of this task's changes.${rerun}`,
    }),
  };
}

/** A failed run the builder shipped without (Ship without it). */
export const leftOutNotices = leftOutNoticeSet(
  'This run failed, and you chose Ship without it.',
  'To bring the work back, start the task again; it runs from the base, not from the reverted commits. Trying the task again keeps the revert on the branch and tells the session so; the task is in the pull request only if the retried run commits again.',
  '\n\nTo run the task again, start it again.',
);

/** A run held on its branch, which its batch shipped without once the rest had settled. */
export const heldLeftOutNotices = leftOutNoticeSet(
  'This run is held on its branch, waiting on your answer, and the rest of its batch was ready, so the batch shipped without it.',
  'Its card in the Inbox is still open. Answering it puts the run back in the queue in a new batch, and tells it of the revert.',
  '',
);

/** How many unusable packages the notice names before it counts the rest. */
const UNBUILT_SHOWN = 10;

/** How many of the project's scripts the notice names as failing. */
const SCRIPTS_SHOWN = 3;

/**
 * What a copy's tasks are told when its cut skipped the seed because Your folder had an unfinished
 * shared batch, and the install did not make every directory the seed would have cloned.
 */
export const seedNotices = {
  skipped: (dirs: readonly string[]): Notice => {
    const named = dirs.join(', ');
    return {
      key: NOTICE_KEY.seedSkipped,
      tone: 'warning',
      line: `This copy has no ${named}: Your folder had unfinished work when it was made`,
      body: `A new copy usually gets a clone of Your folder's ignored ${dirs.length === 1 ? 'directory' : 'directories'} ${named}. A task in Your folder was unfinished when this copy was made, and a task there can write those directories, so 10db cloned nothing into the copy. 10db can only rebuild node_modules, and only in a pnpm project, so ${named} ${dirs.length === 1 ? 'is' : 'are'} missing from the copy, and its gate may fail on that.\n\nTo get them, give up this work and start the task again once the work in Your folder has shipped or been given up, or make them in the copy yourself.`,
    };
  },
  /**
   * The install made `node_modules` but ran no install script, and `names`, packages the project
   * allows to build, don't work without theirs. `scripts` are the project's own scripts that run
   * them, which are what fails; none known says a build or a test run will.
   */
  scriptsSkipped: (names: readonly string[], scripts: readonly string[] = []): Notice => {
    const shown = names.slice(0, UNBUILT_SHOWN);
    const rest = names.length - shown.length;
    const named = rest > 0 ? `${shown.join(', ')} and ${String(rest)} more` : shown.join(', ');
    const one = names.length === 1;
    // pnpm rebuild with no names rebuilds every package, so a long list needn't be typed out.
    const rebuild = rest > 0 ? 'pnpm rebuild' : `pnpm rebuild ${named}`;
    const failing = scripts.slice(0, SCRIPTS_SHOWN).map((s) => `pnpm run ${s}`);
    const it = one ? 'it' : 'them';
    const anyRun = `build or test run that uses ${it}`;
    const failure = failing.length > 0 ? failing.join(', ') : `any ${anyRun}`;
    const fails = failing.length > 0 ? failure : `Any ${anyRun}`;
    return {
      key: NOTICE_KEY.scriptsSkipped,
      tone: 'warning',
      line: `${named} ${one ? "doesn't" : "don't"} work in this copy: ${failure} will fail`,
      body: `${named} ${one ? 'needs' : 'need'} a build step after install (a native addon, a generated client, a downloaded program), and it hasn't run in this copy, so ${one ? 'it is' : 'they are'} unusable here. ${fails} will fail, and so will the copy's gate.\n\nTo fix it, run ${rebuild} in the copy.`,
    };
  },
};

/** What a batch's tasks are told when the branch they land in has fallen behind the project's base. */
export const landingNotices = {
  /** A task of a landing started after the landing's batch shipped, so it makes a pull request of its own. */
  shipped: (landing: string, shipped: string): Notice => ({
    key: NOTICE_KEY.landingShipped,
    tone: 'info',
    line: `Part of ${landing}, which has already shipped`,
    body: `This task belongs to the landing ${landing}, whose pull request ("${shipped}") has already shipped, so it can't join it. It makes a new pull request of its own, with its own CI run.`,
  }),
  behind: (branch: string, base: string, missing: number): Notice => ({
    key: NOTICE_KEY.landingBehind,
    tone: 'warning',
    line: `${branch} lacks ${String(missing)} commit${missing === 1 ? '' : 's'} ${base} has`,
    body: `This work lands in ${branch}, and is built from it, but origin/${branch} doesn't hold ${String(missing)} commit${missing === 1 ? '' : 's'} that origin/${base} has, so this work lacks any fix made there. Work landed in ${branch} also won't reach ${base} unless ${branch} is merged into it.\n\nIf ${branch} is no longer in use, change where this task lands to the base and start it again. Otherwise merge ${base} into ${branch} on origin first.`,
  }),
  /** The branch is not the project's default, and no other task under way or unfinished batch lands in it. */
  unused: (branch: string, base: string): Notice => ({
    key: NOTICE_KEY.landingUnused,
    tone: 'warning',
    line: `Nothing else under way lands in ${branch}`,
    body: `This work lands in ${branch}, which isn't ${base}, the project's base branch, and no other task under way or unfinished work lands in it. Tasks only filed against it, not started, don't count. A branch kept for a run of work is often retired once its last piece merges, and work landed in a retired branch never reaches ${base}.\n\nIf ${branch} is still in use, carry on. If it is retired, change where this task lands to the base and start it again.`,
  }),
};

/** Why a base notice was written beyond the gate, and what more it found. */
export interface BaseNoticeContext {
  /** The task that asked for the migrations hazard, which 10db holds back until the branch holds its base. */
  readonly migrationsFor?: string;
  /** The branch's migrations whose number the base already gives another. */
  readonly taken?: readonly TakenNumber[];
  /** Why each conflicting path stayed a conflict, when 10db tried to settle it. */
  readonly reasons?: ReadonlyMap<string, string>;
}

/** What a task held back from the migrations hazard is told, after the first paragraph. */
function migrationsHeld(batch: BatchDto, context: BaseNoticeContext, until: string): string {
  return context.migrationsFor === undefined
    ? ''
    : `\n\nTask "${context.migrationsFor}" asked for the migrations hazard. 10db gives it only once this branch holds ${batch.baseBranch}, so that a migration it generates is numbered after ${batch.baseBranch}'s latest: until ${until}, the task generates no migration.`;
}

/** The migrations a conflict renumbers, in a line: "migration 0009_x" or "migrations 0009_x, 0010_y". */
function migrationNames(taken: readonly TakenNumber[]): string {
  const tags = [...new Set(taken.map((t) => t.ours))];
  return `${tags.length === 1 ? 'migration' : 'migrations'} ${tags.join(', ')}`;
}

/** How the builder makes the branch's migrations again on top of the base, step by step. */
function regenerateSteps(batch: BatchDto, worktree: string, taken: readonly TakenNumber[]): string {
  const base = batch.baseBranch;
  const dirs = [...new Set(taken.map((t) => t.dir))];
  const named = dirs.map((d) => `${d}/`).join(' and ');
  const each = taken
    .map(
      (t) =>
        `Migration ${t.ours} takes number ${t.number}, which ${base}'s ${t.theirs} already has.`,
    )
    .join('\n');
  const restores = dirs.map((d) => worktreeRestoreCommand(worktree, base, d)).join(', then ');
  return `${each}\n\nMigrations are numbered in order, and ${named} is generated, so it is never merged by hand: this work's migration has to be generated again on top of ${base}. In the worktree:\n1. ${worktreeMergeCommand(worktree, base)}, which stops at the conflict.\n2. ${restores}, which takes ${base}'s migrations whole and drops this work's own.\n3. Run drizzle-kit generate the way the project does, in the package that holds ${named}, so this work's schema change becomes the migration after ${base}'s latest.\n4. Resolve any other file listed above, then git add and git commit, with hooks off as in step 1.\n\nUntil then the gates test the branch without ${base}'s newer commits. The next gate tests the result, and this notice goes once the branch holds ${base}.`;
}

/** A few paths for a card's one line. */
const LINE_PATHS = 3;

function shortPaths(paths: readonly string[]): string {
  const more = paths.length - LINE_PATHS;
  return `${paths.slice(0, LINE_PATHS).join(', ')}${more > 0 ? ` and ${String(more)} more` : ''}`;
}

/** What delivery shows on a worktree batch's tasks when its branch can't take its base before a gate. */
export const baseNotices = {
  /**
   * 10db merged the base, taking its version of the generated directories `dirs`, but couldn't
   * regenerate them. `why` is the reason; `restored` says it removed what a failed run wrote there.
   * `worktree` is the batch's worktree. It asks nothing, and goes once a gate finds the journal whole.
   */
  regenerate: (
    batch: BatchDto,
    worktree: string,
    dirs: readonly string[],
    problem: { readonly why: string; readonly logPath: string | null; readonly restored: boolean },
  ): Notice => ({
    key: NOTICE_KEY.baseRegenerate,
    tone: 'warning',
    line: `"${batch.title}": 10db couldn't regenerate files after merging ${batch.baseBranch}`,
    body: `10db merged ${batch.baseBranch} into its branch. Both sides changed generated files, which are regenerated from their sources and never merged by hand, so 10db took ${batch.baseBranch}'s version of these directories to regenerate them:\n${listPaths(dirs)}\n\nBut ${problem.why}.${problem.restored ? ` 10db removed what the failed run wrote there, so they hold ${batch.baseBranch}'s version as the merge left them.` : ''}\n\nRegenerate them in the worktree ${worktree} (each package's generate script) and commit the result. Until then the gates see generated files that may not match the sources${problem.logPath === null ? '' : `. The log: ${problem.logPath}`}.`,
  }),
  /**
   * `worktree` is the batch's worktree, where the builder can merge by hand. A conflict that renumbers
   * a migration says how to generate it again instead of how to merge.
   */
  conflict: (
    batch: BatchDto,
    worktree: string,
    paths: readonly string[],
    context: BaseNoticeContext = {},
  ): Notice => {
    const taken = context.taken ?? [];
    const reasons = context.reasons ?? new Map<string, string>();
    const conflicting = `${batch.baseBranch} on origin changed these files in ways that conflict with this work's own changes, and 10db couldn't settle them itself:\n${listPaths(paths.map((p) => (reasons.has(p) ? `${p}: ${reasons.get(p) ?? ''}` : p)))}`;
    const held = migrationsHeld(batch, context, 'the conflict is resolved');
    return {
      key: NOTICE_KEY.baseConflict,
      tone: 'warning',
      line:
        taken.length > 0
          ? `Must regenerate ${migrationNames(taken)} on top of ${batch.baseBranch}`
          : `Conflicts with ${batch.baseBranch}: ${shortPaths(paths)}`,
      body:
        taken.length > 0
          ? `${conflicting}${held}\n\n${regenerateSteps(batch, worktree, taken)}`
          : `${conflicting}${held}\n\nBefore each gate 10db merges ${batch.baseBranch} into its branch, so the gate tests what the pull request would merge. It settles a conflict by itself when both sides only added lines at the same place, and regenerates the generated directories it knows the generator of; anything else needs a choice. A task commits only its own files and never records a merge, so it can't make it: a task that needs a claim this conflict holds back is sent to resolve what git can lay out as conflict markers in its own copy, and a task or follow-up filed to reconcile the copy would run in another checkout and can't reach it. Until the conflict is resolved, the gates test the branch without ${batch.baseBranch}'s newer commits, so a failure they fix still shows.\n\nOnce the pull request is open, resolve it there (GitHub's Update branch, then Resolve conflicts). Or merge it yourself in the worktree: ${worktreeMergeCommand(worktree, batch.baseBranch)}. That command turns the repository's hooks off, because tasks write in the worktree, so the hook config there is theirs to choose. The next gate tests the result, and this notice goes once the branch holds ${batch.baseBranch}.`,
    };
  },
  /**
   * 10db merged the base into the branch and left git's conflict markers in `paths` for a session to
   * resolve: nothing is asked of the builder, and no gate runs until the markers are gone. Replaces
   * the conflict notice, which it shares a key with; the next merge that finds the branch holding the
   * base clears it.
   */
  resolving: (batch: BatchDto, paths: readonly string[]): Notice => ({
    key: NOTICE_KEY.baseConflict,
    tone: 'info',
    line: `Resolving conflicts with ${batch.baseBranch}: ${shortPaths(paths)}`,
    body: `${batch.baseBranch} on origin changed these files in ways that overlap this work's own changes. 10db merged ${batch.baseBranch} into its branch and left git's conflict markers in them for a session to resolve:\n${listPaths(paths)}\n\nThe session keeps both sides' work and commits the resolution; no gate runs on the branch until the markers are gone, so a gate never tests a branch without ${batch.baseBranch}'s newer commits. The builder is asked only if a resolution would change what either side does. This notice goes once the markers are resolved.`,
  }),
  /**
   * The batch shipped with its branch still in conflict with its base, and the worktree that held the
   * merge is gone: the open pull request conflicts, and only the builder can resolve it.
   */
  shippedConflict: (batch: BatchDto): Notice => ({
    key: NOTICE_KEY.baseConflict,
    tone: 'warning',
    line: `Pull request conflicts with ${batch.baseBranch}`,
    body: `${batch.baseBranch} on origin changed files in ways that conflict with this work's own changes, and the work shipped anyway: the pull request${batch.prUrl === null ? '' : ` (${batch.prUrl})`} can't merge until the conflict is resolved.\n\nResolve it on GitHub (Update branch, then Resolve conflicts). 10db never resolves a conflict in a pull request.`,
  }),
  /**
   * A lane launched on the batch's copy as it is, because the base could not be fetched: anything
   * that merged into the base since the copy was cut is not in it. The next fetch that works clears it.
   */
  fetchFailed: (batch: BatchDto, error: unknown): Notice => ({
    key: NOTICE_KEY.baseFetch,
    tone: 'warning',
    line: `Couldn't fetch ${batch.baseBranch}: this task started on the copy as it is`,
    body: `10db brings ${batch.baseBranch} into a copy when a task launches, so the task sees what merged while it waited. It couldn't fetch ${batch.baseBranch} from origin (${detailOf(error)}), so this task started on the copy as it is, without any commits that merged into ${batch.baseBranch} since the copy was cut.\n\nThe next launch or gate fetches again, and this notice goes once a fetch works.`,
  }),
  /**
   * A lane launched on the batch's copy without the base's newer commits, because uncommitted changes
   * in `paths` (most likely another task's, mid-session) are in the way of the merge. The next launch
   * or gate that can take the base clears it.
   */
  uncommitted: (batch: BatchDto, paths: readonly string[]): Notice => ({
    key: NOTICE_KEY.baseUncommitted,
    tone: 'warning',
    line: `Uncommitted changes in ${shortPaths(paths)}: this task started without ${batch.baseBranch}’s newer commits`,
    body: `10db brings ${batch.baseBranch} into a copy when a task launches, so the task sees what merged while it waited. Uncommitted changes, most likely another task's of this work that is still going, are in files ${batch.baseBranch} has changed:\n${listPaths(paths)}\n\n10db never overwrites them, so it didn't merge ${batch.baseBranch}, and this task started without the newer commits on ${batch.baseBranch}. It may build on code that has since changed there.\n\nThe next launch or gate tries again once those changes are committed, and this notice goes once the branch holds ${batch.baseBranch}.`,
  }),
  /** `worktree` is the batch's worktree, which holds `paths`. */
  kept: (
    batch: BatchDto,
    worktree: string,
    paths: readonly string[],
    context: BaseNoticeContext = {},
  ): Notice => ({
    key: NOTICE_KEY.baseKept,
    tone: 'warning',
    line: `Can't take ${batch.baseBranch}: files git doesn't track are in the way (${shortPaths(paths)})`,
    body: `${batch.baseBranch} on origin adds files where the worktree ${worktree} holds files git doesn't track, most likely ignored ones such as a hand-made .env or a build directory:\n${listPaths(paths)}${migrationsHeld(batch, context, 'they are out of the way')}\n\n10db never overwrites or deletes them, so it didn't merge ${batch.baseBranch}, and the gates test the branch without its newer commits. A fix session is told to leave them. If you don't need them, move or delete them; otherwise leave the merge to the pull request. The next gate tries again, and this notice goes once the branch holds ${batch.baseBranch}.`,
  }),
};

/** What delivery posts, as an event, about a finished worktree: nothing is asked of the builder. */
export const worktreeNotices = {
  /**
   * A kept worktree gave up `branch`, at its commit `head`, for work on the pull request. `takenBack`
   * is whether it is the pull request's own batch's, which a later catch-up puts back on the branch.
   */
  detached: (path: string, branch: string, head: string, takenBack: boolean): DeliveryNotice => ({
    tier: CardTier.Notice,
    taskId: null,
    key: `worktree-detached:${path}:${head}`,
    tone: 'info',
    line: `Detached a kept worktree from ${branch} so work on its pull request can go on`,
    body: `The worktree ${path} was kept and held ${branch}, so 10db detached it at its commit ${head.slice(0, 7)}. No file in it changed.\n\n${
      takenBack
        ? `10db puts it back on ${branch} the next time it updates the pull request. That may not happen: to have it back sooner, switch it to ${branch} once that work is over.`
        : `Its own fix is over, so 10db leaves it detached.`
    }`,
  }),
  /** `saved` are the worktree's files now under `dir`; the worktree is removed. */
  savedAndRemoved: (path: string, dir: string, saved: readonly string[]): DeliveryNotice => ({
    tier: CardTier.Notice,
    taskId: null,
    key: `worktree-saved:${path}`,
    tone: 'info',
    line: `Saved ${String(saved.length)} ${saved.length === 1 ? 'file' : 'files'} from a finished worktree and removed it`,
    body: `The worktree ${path} held files found nowhere else, so 10db copied them to ${dir}, checked each copy by size and hash, and then removed the worktree:\n${listPaths(saved)}\n\nFiles with an identical copy in the project's checkout, and files a tool writes again, were not saved.`,
    decision: {
      by: CardDecider.Rule,
      rule: DecisionRule.WorktreeLeftovers,
      confidence: null,
      undo: {
        state: 'final',
        reason: 'The files are in the kept folder; the worktree is not made again.',
      },
    },
  }),
};

/** What delivery shows on a batch's tasks about a shipping gate that needed no answer from the builder. */
export const gateNotices = {
  /** The second run 10db made by itself passed, and the batch went on to ship. */
  rerunPassed: (steps: readonly GateStepFailure[]): Notice => ({
    key: NOTICE_KEY.gateRerun,
    tone: 'info',
    line: 'The gate passed when 10db ran it again',
    body: `The shipping gate's first run failed${inSteps(steps)}. ${RERAN}, and it passed, so the work went on to ship. These tests may be flaky:\n${testLines(steps)}`,
  }),
  /** The failing test files passed when 10db ran just them again, and the batch went on to ship. */
  flakyPassed: (tests: readonly FlakyTest[]): Notice => ({
    key: NOTICE_KEY.gateFlaky,
    tone: 'info',
    line: 'The gate passed when 10db ran its failing test files again',
    body: `${flakeNote(tests)}\n\nEach test file has a task. It waits in the Icebox after the file's first flake; a flake that finds it there starts it.`,
  }),
  /** The failing test files are set aside by the project's flake policy, and the batch went on to ship. */
  quarantinedPassed: (files: readonly string[]): Notice => ({
    key: NOTICE_KEY.gateFlaky,
    tone: 'info',
    line: 'The gate passed: only quarantined test files failed',
    body: `The shipping gate failed only in test files the project's flake policy sets aside: ${files.join(', ')}. Each has an open task that fixes it; the quarantine ends when it closes.`,
  }),
  /** The shipping gate failed on files another task can still settle: the ship waits and loses nothing. */
  heldOnFiles: (owner: string, paths: readonly string[]): Notice => ({
    key: NOTICE_KEY.gateHeld,
    tone: 'info',
    line: `The ship waits for "${owner}" to settle files its gate read`,
    body: `The shipping gate failed only on files another task is still working on: ${paths.join(', ')}. They are "${owner}"'s, not this batch's, so nothing is sent back for them. The gate runs again once "${owner}" commits to them again or no task is left that can.`,
  }),
  /** The shipping gate's machinery crashed: it runs again, and keeps doing so while others hit it too. */
  crashed: (label: string, everyMinutes: number | null): Notice => ({
    key: NOTICE_KEY.gateHeld,
    tone: 'info',
    line: `The shipping gate crashed: ${label}`,
    body:
      everyMinutes === null
        ? `That is the gate's machinery, not this batch's change, so 10db runs it again.`
        : `Another task's gate failed the same way within the hour, so this is the machinery, not this batch's change. The gate runs again in ${String(everyMinutes)} minutes.`,
  }),
};

/** What delivery shows on a shipped batch's tasks about its pull request's required checks. */
export const ciNotices = {
  /** The head has no check at all while GitHub waits for a required one, and starting CI again did not help or is not 10db's to do. */
  neverStarted: (batch: BatchDto): Notice => {
    const prUrl = batch.prUrl;
    const number = prUrl === null ? null : /\/pull\/(\d+)$/.exec(prUrl)?.[1];
    const named =
      number === undefined || number === null ? 'the pull request' : `pull request #${number}`;
    return {
      key: NOTICE_KEY.checksNeverStarted,
      tone: 'warning',
      line: `Checks never started on ${named}`,
      body: `GitHub waits for the required checks of ${batch.baseBranch}, but the head of ${named}${prUrl === null ? '' : ` (${prUrl})`} has no run of them, minutes after it was pushed. GitHub skips a pull request's workflows when it cannot build the merge commit at push time, so the pull request waits for checks that will never come.\n\n${batch.autoMerge ? '10db tried to start them again by merging the base into the pull request, and they still did not start. ' : 'This pull request is held for you, so 10db pushes nothing to it. '}Push a commit to the branch, or merge ${batch.baseBranch} into it on GitHub (Update branch), to start the checks. This notice goes once any check appears on the head.`,
    };
  },
  /**
   * The base requires `missing` contexts that no check on the pull request's head reports, though every
   * check there has finished: GitHub holds it, and auto-merge waits, for ever.
   */
  requiredMissing: (
    batch: BatchDto,
    base: string,
    missing: readonly string[],
    head: string,
  ): Notice => {
    const prUrl = batch.prUrl;
    const number = prUrl === null ? null : /\/pull\/(\d+)$/.exec(prUrl)?.[1];
    const named =
      number === undefined || number === null ? 'the pull request' : `pull request #${number}`;
    const list = missing.map((name) => `"${name}"`).join(', ');
    const one = missing.length === 1;
    return {
      key: NOTICE_KEY.requiredCheckMissing,
      tone: 'warning',
      line: `${named[0]?.toUpperCase() ?? ''}${named.slice(1)} waits for ${one ? 'a required check' : 'required checks'} that never ${one ? 'reports' : 'report'}: ${list}`,
      body: `${base} requires ${list} before a pull request merges, but no check by ${one ? 'that name' : 'those names'} reported on the head of ${named}${prUrl === null ? '' : ` (${prUrl})`}, and every other check there has finished. GitHub holds the pull request until ${one ? 'it reports' : 'they report'}, so it never merges, by itself or otherwise. Usually the job was renamed, or the workflow that runs it never landed on ${base}.\n\nEither land the workflow that reports ${list} on ${base} and update the pull request's branch, or drop ${list} from ${base}'s required checks on GitHub (Settings › Rules › Rulesets, or Settings › Branches for branch protection). This notice goes once the pull request can merge or a check by ${one ? 'that name' : 'those names'} reports.`,
      record: head,
    };
  },
  /**
   * 10db stopped fixing the pull request's failing checks after `fixes` fixes, and raises its
   * out-of-moves card `afterMinutes` later unless the checks pass or run again first. `baseBrought`:
   * 10db had merged the base into the branch, and the checks still fail on the result.
   */
  outOfMovesPending: (
    batch: BatchDto,
    fixes: number,
    afterMinutes: number,
    baseBrought = false,
  ): Notice => ({
    key: NOTICE_KEY.ciOutOfMoves,
    tone: 'warning',
    line: `CI still fails after ${String(fixes)} ${fixes === 1 ? 'fix' : 'fixes'}; 10db asks you in ${String(afterMinutes)} minutes`,
    body: `10db made ${String(fixes)} ${fixes === 1 ? 'fix' : 'fixes'} for ${batch.prUrl ?? 'the pull request'} and its required checks still fail${baseBrought ? ` even with ${batch.baseBranch} merged into the branch` : ''}, so it starts no more. In ${String(afterMinutes)} minutes it asks you whether to keep trying, change the task, or give up and close the pull request. If the checks pass or run again before then (a rerun, or a commit someone pushed), it asks nothing.`,
  }),
};

/** Why 10db stopped trying to get a cancelled required check to run. */
export type CancelledWhy =
  | { readonly kind: 'again' }
  | { readonly kind: 'no_run' }
  | { readonly kind: 'refused'; readonly detail: string };

/** What delivery shows on a shipped batch's tasks when a required check stays cancelled. */
export const cancelledNotices = {
  /** `checks` are the cancelled required checks; each is named with its link. */
  stuck: (
    batch: BatchDto,
    checks: readonly { readonly name: string; readonly link: string | null }[],
    why: CancelledWhy,
    /** The pull request head the checks were cancelled on, stored so a restart knows the notice's head. */
    head: string | null = null,
  ): Notice => {
    const prUrl = batch.prUrl;
    const number = prUrl === null ? null : /\/pull\/(\d+)$/.exec(prUrl)?.[1];
    const named =
      number === undefined || number === null ? 'the pull request' : `pull request #${number}`;
    const names = checks.map((c) => `"${c.name}"`).join(', ');
    const one = checks.length === 1;
    const list = checks.map((c) => `- ${c.name}${c.link === null ? '' : `: ${c.link}`}`).join('\n');
    const what = one ? `Required check ${names}` : `Required checks ${names}`;
    const it = one ? 'it' : 'them';
    let line: string;
    let tail: string;
    switch (why.kind) {
      case 'again':
        line = `${what} on ${named} was cancelled again`;
        tail = `10db ran ${it} again once and GitHub cancelled ${it} again, so 10db leaves ${it} alone now.`;
        break;
      case 'no_run':
        line = `${what} on ${named} was cancelled and can't be run again by 10db`;
        tail = `${one ? 'It is' : 'They are'} not a GitHub Actions job, so 10db has nothing to run again.`;
        break;
      case 'refused':
        line = `${what} on ${named} was cancelled and 10db could not run ${it} again`;
        tail = `GitHub refused to run ${it} again: ${why.detail.slice(0, 300)}`;
        break;
    }
    return {
      key: NOTICE_KEY.checksCancelled,
      tone: 'warning',
      line,
      body: `GitHub cancelled ${one ? 'a check' : 'checks'} that ${batch.baseBranch} requires, so ${named}${prUrl === null ? '' : ` (${prUrl})`} cannot merge.\n\n${list}\n\n${tail} Run ${one ? 'it' : 'them'} again from the link${one ? '' : 's'} above (Re-run jobs), or push a commit to the branch. This notice goes once the check runs again or passes.`,
      // Read back after a restart, so 10db knows which kind of notice this was.
      record: JSON.stringify({ kind: why.kind === 'again' ? 'again' : 'stopped', head }),
    };
  },
};

/**
 * The pull request head a stored cancelled-check notice is about. Null when the notice is an older
 * one that did not record it.
 */
export function cancelledNoticeHead(notice: Notice): string | null {
  if (notice.record === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(notice.record);
    const head = (parsed as { head?: unknown } | null)?.head;
    return typeof head === 'string' ? head : null;
  } catch {
    return null;
  }
}

/**
 * Which kind of cancelled-check notice is stored: 'again' (10db ran the checks it names, and still
 * runs one it has not run) or 'stopped' (10db could not run a check, so it asks nothing more). Null
 * when the notice is an older one with no record of its kind.
 */
export function cancelledNoticeKind(notice: Notice): 'again' | 'stopped' | null {
  if (notice.record === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(notice.record);
    const kind = (parsed as { kind?: unknown } | null)?.kind;
    return kind === 'again' || kind === 'stopped' ? kind : null;
  } catch {
    return null;
  }
}

/** The key of the rerun notice for one pull request head. */
export const rerunNoticeKey = (head: string): string => `${NOTICE_KEY.checksRerun}:${head}`;

/** The head a stored notice key says 10db ran a cancelled check for; null for any other key. */
export function rerunNoticeHead(key: string): string | null {
  const prefix = `${NOTICE_KEY.checksRerun}:`;
  return key.startsWith(prefix) ? key.slice(prefix.length) : null;
}

/** The Actions runs GitHub took a rerun of for one head, each with the checks it reran. */
export type RerunRuns = ReadonlyMap<string, readonly { readonly name: string }[]>;

/** Where an older daemon put the record: at the end of the notice's displayed body. */
const LEGACY_RUNS_MARK = 'Runs 10db started (run id: its checks, then whether it is done): ';

/**
 * What a stored rerun notice records of the head: the runs GitHub took, and whether 10db is done
 * asking (a run GitHub refused as still running is asked again, also by a daemon that restarted).
 * The record is `Notice.record`, never part of the displayed body; a notice an older daemon stored
 * carries it at the end of the body instead. Null when the notice carries no record (the head
 * counts as fully asked).
 */
export function rerunRecord(
  notice: Notice,
): { runs: Map<string, { name: string }[]>; done: boolean } | null {
  let json = notice.record;
  if (json === undefined) {
    const at = notice.body.lastIndexOf(LEGACY_RUNS_MARK);
    if (at < 0) return null;
    json = notice.body.slice(at + LEGACY_RUNS_MARK.length);
  }
  try {
    const parsed: unknown = JSON.parse(json);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { runs, done } = parsed as { runs?: unknown; done?: unknown };
    if (typeof runs !== 'object' || runs === null || typeof done !== 'boolean') return null;
    const out = new Map<string, { name: string }[]>();
    for (const [runId, names] of Object.entries(runs)) {
      if (!Array.isArray(names) || !names.every((n): n is string => typeof n === 'string'))
        return null;
      out.set(
        runId,
        names.map((name) => ({ name })),
      );
    }
    return { runs: out, done };
  } catch {
    return null;
  }
}

/** What delivery shows on a shipped batch's tasks once it ran a cancelled required check again. */
export const rerunNotices = {
  /**
   * Also the record that the head was asked: it is read back after a restart, from `record`, which
   * no one sees. It names only the checks of runs GitHub took. `state` says what is left: `asking`
   * is a run GitHub refused as still running, which 10db asks for again; `refused` is a run GitHub
   * refused outright, which 10db never asks for again (the record still says it is not done, so a
   * restart does not read the head as fully asked); `done` is no run left to ask for. `stopped` is
   * 10db stopping at a check with no Actions run: it asks for no other run, and says nothing of
   * which notice it is beside. `cleared` is the check that stopped 10db (refused, or with no run)
   * having cleared, so no notice is beside this one; 10db may ask again if one is cancelled again.
   * Both keep the record as not done.
   */
  ran: (
    head: string,
    runs: RerunRuns,
    state: 'asking' | 'refused' | 'stopped' | 'cleared' | 'done',
  ): Notice => {
    const checks = [...runs.values()].flat();
    const names = checks.map((c) => `"${c.name}"`).join(', ');
    const one = checks.length === 1;
    const record = JSON.stringify({
      runs: Object.fromEntries([...runs].map(([runId, c]) => [runId, c.map((x) => x.name)])),
      done: state === 'done',
    });
    const rest = {
      asking: 'Another cancelled run was still running, so 10db runs it as soon as GitHub allows. ',
      refused:
        'GitHub refused to run another cancelled check, so 10db will not ask again; a notice beside this one says which. ',
      stopped:
        'Another cancelled check is not a GitHub Actions job, so 10db will not run another check; a notice beside this one says which. ',
      cleared:
        'Another cancelled check was not run by 10db; if it is cancelled again, 10db decides then whether it can run it. ',
      done: '',
    }[state];
    return {
      key: rerunNoticeKey(head),
      tone: 'info',
      line: `${one ? `Required check ${names} was` : `Required checks ${names} were`} cancelled; 10db ran ${one ? 'it' : 'them'} again`,
      body: `GitHub cancelled ${one ? 'a check' : 'checks'} that the base branch requires, so 10db ran ${one ? 'it' : 'them'} again once for this head (${head}). 10db runs it only once: if ${one ? 'it is' : 'they are'} cancelled again, a notice says so. ${rest}This notice goes when the pull request merges, closes or gets a new commit.`,
      record,
    };
  },
};

/** The key of the runner-shortage notice for one pull request head. */
export const noRunnerNoticeKey = (head: string): string => `${NOTICE_KEY.checksNoRunner}:${head}`;

/** The head a stored notice key counts runner-shortage reruns for; null for any other key. */
export function noRunnerNoticeHead(key: string): string | null {
  const prefix = `${NOTICE_KEY.checksNoRunner}:`;
  return key.startsWith(prefix) ? key.slice(prefix.length) : null;
}

export const waitingOnBaseKey = (head: string): string =>
  `${NOTICE_KEY.checksWaitingOnBase}:${head}`;

/** The head a stored waiting-on-base notice is about; null for any other notice. */
export function waitingOnBaseHead(key: string): string | null {
  const prefix = `${NOTICE_KEY.checksWaitingOnBase}:`;
  return key.startsWith(prefix) ? key.slice(prefix.length) : null;
}

/** A job the base fails as the pull request does, and what its log there says is wrong, if it says. */
const BaseMatchedJob = z.object({ job: z.string(), cause: z.string().nullable() });
export type BaseMatchedJob = z.infer<typeof BaseMatchedJob>;

/** The matched jobs as one phrase, naming at most three. */
const namedJobs = (matched: readonly BaseMatchedJob[]): string => {
  const names = matched.map((m) => m.job);
  const shown =
    names.length > 3 ? [...names.slice(0, 2), `${String(names.length - 2)} more jobs`] : names;
  const last = shown.at(-1) ?? '';
  return shown.length < 2 ? last : `${shown.slice(0, -1).join(', ')} and ${last}`;
};

/** What is stored of a pull request head that waits on a base that is not green. */
export interface WaitingOnBaseRecord {
  /** Epoch milliseconds when the watch first saw the head failing like the base. */
  readonly since: number;
  readonly checks: readonly string[];
  /** The base passed the checks and 10db asked for them to run again on a new head. */
  readonly asked: boolean;
  /** The wait outlived its hour and goes on for the fix task of the base. */
  readonly fixing: boolean;
  /** The jobs last seen failing on the base as on this head. */
  readonly matched: readonly BaseMatchedJob[];
}

/** Reads a stored waiting-on-base notice's record; null when it has none or cannot be read. */
export function waitingOnBaseRecord(notice: Notice): WaitingOnBaseRecord | null {
  if (notice.record === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(notice.record);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { since, checks, asked, fixing, matched } = parsed as Record<string, unknown>;
    if (typeof since !== 'number' || !Array.isArray(checks)) return null;
    if (!checks.every((c): c is string => typeof c === 'string')) return null;
    // A record without the matched jobs still says what the head waits on.
    const jobs = z.array(BaseMatchedJob).catch([]).parse(matched);
    return { since, checks, asked: asked === true, fixing: fixing === true, matched: jobs };
  } catch {
    return null;
  }
}

export const waitingOnBaseNotice = (
  head: string,
  base: string,
  record: WaitingOnBaseRecord,
): Notice => {
  const { matched } = record;
  const found =
    matched.length === 0
      ? `Failing checks are not green on ${base} either`
      : `${namedJobs(matched)} also ${matched.length === 1 ? 'fails' : 'fail'} on ${base}`;
  const causes = matched.flatMap((m) => (m.cause === null ? [] : [`- ${m.job}: ${m.cause}`]));
  const said = causes.length === 0 ? '' : `\n\nWhat ${base} says is wrong:\n${causes.join('\n')}`;
  return {
    key: waitingOnBaseKey(head),
    tone: 'info',
    line: `${found}; 10db started no fix and waits for ${base}`,
    body: `${record.checks.map((c) => `"${c}"`).join(', ')} failed here and ${record.checks.length === 1 ? 'is' : 'are'} not green on ${base} (failing, cancelled or still running there), so 10db started no CI fix. When ${base} passes them, 10db merges ${base} into the pull request so its checks run again. If ${base} is still failing after an hour, 10db starts one fix task for ${base} that every waiting pull request shares; a check only cancelled or still running there by then counts as this pull request's own.${said}`,
    record: JSON.stringify(record),
  };
};

/** A check this pull request leaves to the CI fix of another one, the lead. */
const SharedFixWait = z.object({
  check: z.string(),
  lead: BatchId,
  /** Epoch milliseconds the wait counts from. */
  since: z.number(),
  /** The head the base was asked into, once the lead merged; null before that. */
  askedHead: z.string().nullable(),
});
export type SharedFixWait = z.infer<typeof SharedFixWait>;

const WaitingOnFixRecord = z.object({
  waits: z.array(SharedFixWait),
  /** The leads this pull request waited on in vain: it never waits on one of them again. */
  gaveUp: z.array(BatchId),
});
export type WaitingOnFixRecord = z.infer<typeof WaitingOnFixRecord>;

/** What the batch's notices say it waits on; nothing when there is no notice or it can't be read. */
export function waitingOnFixRecord(notices: readonly Notice[]): WaitingOnFixRecord {
  const stored = notices.find((n) => n.key === NOTICE_KEY.checksWaitingOnFix);
  if (stored?.record !== undefined) {
    try {
      const parsed = WaitingOnFixRecord.safeParse(JSON.parse(stored.record));
      if (parsed.success) return parsed.data;
    } catch {
      // Unreadable: as if it waited on nothing.
    }
  }
  return { waits: [], gaveUp: [] };
}

export const waitingOnFixNotice = (
  record: WaitingOnFixRecord,
  /** The pull requests of the leads waited on. */
  fixes: readonly string[],
): Notice => {
  const checks = record.waits.map((w) => `"${w.check}"`).join(', ');
  return {
    key: NOTICE_KEY.checksWaitingOnFix,
    tone: 'info',
    line:
      record.waits.length === 0
        ? "10db stopped waiting on another pull request's CI fix"
        : "Waiting on another pull request's CI fix",
    body:
      record.waits.length === 0
        ? 'A fix 10db waited for did not reach this pull request, so a check that still fails is fixed here.'
        : `${checks} fails here for the same cause as on ${fixes.join(', ')}, which has the one fix. When that pull request merges, 10db merges the base into this one so its checks run again. If it closes, stops or has not merged within three hours, 10db fixes the failure here.`,
    record: JSON.stringify(record),
  };
};

/** What 10db has done about cancelled-for-no-runner jobs on one pull request head. */
export interface NoRunnerRecord {
  /** Reruns made for the head: the count the limit is checked against. */
  readonly attempts: number;
  /** The cancelled Actions jobs (by job id) 10db has dealt with: GitHub lists one for a while after its rerun. */
  readonly jobs: readonly string[];
  /** The names of the checks that had no runner. */
  readonly names: readonly string[];
  /** The limit was reached and its one card is raised. */
  readonly carded: boolean;
}

export const EMPTY_NO_RUNNER: NoRunnerRecord = { attempts: 0, jobs: [], names: [], carded: false };

/** Reads a stored runner-shortage notice's record; null when it has none or cannot be read. */
export function noRunnerRecord(notice: Notice): NoRunnerRecord | null {
  if (notice.record === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(notice.record);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { attempts, jobs, names, carded } = parsed as Record<string, unknown>;
    const strings = (v: unknown): v is string[] =>
      Array.isArray(v) && v.every((x) => typeof x === 'string');
    if (typeof attempts !== 'number' || !strings(jobs) || !strings(names)) return null;
    return { attempts, jobs, names, carded: carded === true };
  } catch {
    return null;
  }
}

/** What delivery shows on a shipped batch's tasks when GitHub cancelled a required job for want of a runner. */
export const noRunnerNotices = {
  /**
   * `ran`: 10db ran the job(s) again, attempt `attempts` of `limit`. `refused`: GitHub would not run
   * them again. `stopped`: the limit is reached and 10db raised its card. It is a runner shortage,
   * not a test failure, whatever the state says.
   */
  of: (
    head: string,
    record: NoRunnerRecord,
    state: 'ran' | 'refused' | 'stopped',
    limit: number,
    detail = '',
  ): Notice => {
    const names = record.names.map((n) => `"${n}"`).join(', ');
    const one = record.names.length === 1;
    const it = one ? 'it' : 'them';
    const what = `Required ${one ? 'check' : 'checks'} ${names}`;
    const tail = {
      ran: `10db ran ${it} again (attempt ${String(record.attempts)} of ${String(limit)}).`,
      refused: `10db could not run ${it} again: GitHub refused (${detail.slice(0, 300)}).`,
      stopped: `10db ran ${it} again ${String(record.attempts)} times and stopped; a card says so.`,
    }[state];
    const line = {
      ran: `${what} had no runner; 10db ran ${it} again (attempt ${String(record.attempts)} of ${String(limit)})`,
      refused: `${what} had no runner and 10db could not run ${it} again`,
      stopped: `${what} still had no runner after ${String(record.attempts)} reruns; 10db stopped`,
    }[state];
    return {
      key: noRunnerNoticeKey(head),
      tone: state === 'ran' ? 'info' : 'warning',
      line,
      body: `GitHub cancelled ${one ? 'a job' : 'jobs'} that the base branch requires because no hosted runner picked ${it} up: a runner shortage, not a test failure, and nothing in the code is wrong. ${tail} 10db reruns a job like this up to ${String(limit)} times for each head of the pull request. This notice goes when the pull request merges, closes or gets a new commit.`,
      record: JSON.stringify(record),
    };
  },
};

/** The key of the failed-check rerun notice for one pull request head. */
export const failedRerunKey = (head: string): string => `${NOTICE_KEY.checksFailedRerun}:${head}`;

/** The head a stored notice key records a failed-check rerun for; null for any other key. */
export function failedRerunHead(key: string): string | null {
  const prefix = `${NOTICE_KEY.checksFailedRerun}:`;
  return key.startsWith(prefix) ? key.slice(prefix.length) : null;
}

/**
 * How a failed-check rerun on one head came out. `rerun`: GitHub took it and it is still to settle.
 * `failed`: a check failed again, so the failure is the change's. `flaked`: the checks passed on the
 * rerun. `refused`: GitHub would not run them again.
 */
export const FailedRerunOutcome = {
  Rerun: 'rerun',
  Failed: 'failed',
  Flaked: 'flaked',
  Refused: 'refused',
} as const;
export type FailedRerunOutcome = (typeof FailedRerunOutcome)[keyof typeof FailedRerunOutcome];

/** What 10db ran again of a head's failing required checks, and how it came out. */
export interface FailedRerunRecord {
  /** The Actions runs GitHub took a rerun of. */
  readonly runs: readonly string[];
  /** The failing jobs (by job id) at the rerun: GitHub lists them for a while after it, and a new id is the rerun's. */
  readonly jobs: readonly string[];
  /** The names of the checks that were run again. */
  readonly names: readonly string[];
  /** Epoch milliseconds of the rerun. */
  readonly at: number;
  readonly outcome: FailedRerunOutcome;
}

const FailedRerunRecordSchema = z.object({
  runs: z.array(z.string()),
  jobs: z.array(z.string()),
  names: z.array(z.string()),
  at: z.number(),
  outcome: z.enum([
    FailedRerunOutcome.Rerun,
    FailedRerunOutcome.Failed,
    FailedRerunOutcome.Flaked,
    FailedRerunOutcome.Refused,
  ]),
});

/** Reads a stored failed-check rerun notice's record; null when it has none or cannot be read. */
export function failedRerunRecord(notice: Notice): FailedRerunRecord | null {
  if (notice.record === undefined) return null;
  try {
    const parsed = FailedRerunRecordSchema.safeParse(JSON.parse(notice.record));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** What delivery shows on a shipped batch's tasks when 10db ran a failed required check again once. */
export const failedRerunNotices = {
  /** `detail`: GitHub's words, for a rerun it refused. */
  of: (head: string, record: FailedRerunRecord, detail = ''): Notice => {
    const names = record.names.map((n) => `"${n}"`).join(', ');
    const one = record.names.length === 1;
    const what = `Required ${one ? 'check' : 'checks'} ${names}`;
    const it = one ? 'it' : 'them';
    const short = head.slice(0, 7);
    const line = {
      [FailedRerunOutcome.Rerun]: `${what} failed; 10db ran ${it} again once, and ${one ? 'its' : 'their'} result is not confirmed yet`,
      [FailedRerunOutcome.Failed]: `${what} failed again on ${one ? 'its' : 'their'} rerun, so ${one ? 'it counts' : 'they count'} as the change's`,
      [FailedRerunOutcome.Flaked]: `${what} failed on ${short}, then passed when 10db ran ${it} again: a flaky check`,
      [FailedRerunOutcome.Refused]: `${what} failed and 10db could not run ${it} again: ${detail.slice(0, 300)}`,
    }[record.outcome];
    const tail = {
      [FailedRerunOutcome.Rerun]: `10db ran ${it} again once before starting a CI fix or asking you: a check that passes on the rerun was flaky, and one that fails again is the change's.`,
      [FailedRerunOutcome.Failed]: `${one ? 'It' : 'They'} failed again, so the failure is the change's, and 10db fixes it as it would any failing check.`,
      [FailedRerunOutcome.Flaked]: `${one ? 'It' : 'They'} passed when 10db ran ${it} again, so there is nothing to fix in the change. A "Flaky check" notice in Activity names ${it}.`,
      [FailedRerunOutcome.Refused]: `GitHub refused the rerun, so 10db treats the failure as the change's.`,
    }[record.outcome];
    return {
      key: failedRerunKey(head),
      tone:
        record.outcome === FailedRerunOutcome.Flaked ||
        record.outcome === FailedRerunOutcome.Refused
          ? 'warning'
          : 'info',
      line,
      body: `${what} failed on the pull request's head (${head}), and the base branch does not fail ${it}. ${tail} 10db runs a head's failed checks again only once. This notice goes when the pull request gets a new commit.`,
      record: JSON.stringify(record),
    };
  },
  /**
   * The minutes a rerun gets have passed and GitHub shows no pass or failure of `missing`. The record
   * stays as it was, still to settle.
   */
  unconfirmed: (head: string, record: FailedRerunRecord, missing: readonly string[]): Notice => {
    const names = missing.map((n) => `"${n}"`).join(', ');
    const one = missing.length === 1;
    const what = `required ${one ? 'check' : 'checks'} ${names}`;
    return {
      key: failedRerunKey(head),
      tone: 'warning',
      line: `The rerun of ${what} is unconfirmed: GitHub shows no pass or failure`,
      body: `10db ran the failed checks of the pull request's head (${head}) again once, and GitHub shows neither a pass nor a failure of ${what} from that rerun. 10db does not count ${one ? 'it' : 'them'} as passed. The rerun may still be running or waiting for a runner, or ${one ? 'the check' : 'a check'} may have been skipped or may never report: the pull request's checks on GitHub say which. A result that shows up is read then, and 10db does not run this head's failed checks again. This notice goes when the pull request gets a new commit.`,
      record: JSON.stringify(record),
    };
  },
};

/** What is correcting a failing check: a rerun 10db waits on, its CI fix, or another pull request's. */
export type Repair =
  | { readonly kind: 'rerun' }
  | { readonly kind: 'fix'; readonly title: string; readonly waitsForTomorrow: boolean }
  | { readonly kind: 'shared'; readonly prUrl: string };

/**
 * The line of a notice with checks that wait for tomorrow: the state first, then each waiting check
 * with its link while a whole one still fits. The rest are counted and left to the pull request, so
 * the line's length limit never cuts a link.
 */
function waitingLine(
  prUrl: string,
  head: string,
  waiting: readonly { readonly name: string; readonly link: string }[],
  working: number,
): string {
  const rest = (left: number, shown: number): string =>
    left === 0 ? '' : `; ${String(left)} ${shown === 0 ? 'listed' : 'more'} on ${prUrl}`;
  const others =
    working === 0 ? '' : `; 10db is fixing ${String(working)} other${working === 1 ? '' : 's'}`;
  let line = `${waiting.length === 1 ? 'Check' : 'Checks'} failing on ${head.slice(0, 7)}, the fix is waiting for tomorrow`;
  let shown = 0;
  for (const check of waiting) {
    const next = `${line}${shown === 0 ? ': ' : ', '}"${check.name}" ${check.link}`;
    const after = `${rest(waiting.length - shown - 1, shown + 1)}${others}`;
    if (next.length + after.length > NOTICE_LINE_MAX) break;
    line = next;
    shown += 1;
  }
  return `${line}${rest(waiting.length - shown, shown)}${others}`;
}

/**
 * The failing checks of the head that a CI fix is correcting, each with its link and its fix. Null
 * when there are none: a rerun says so in its own notice. A fix that waits for tomorrow puts its
 * checks' links in the line too (`waitingLine`), which is all the CLI prints.
 */
export function repairNotice(
  batch: BatchDto,
  head: string | null,
  failing: readonly FailingCheckDto[],
  repairs: ReadonlyMap<string, Repair>,
): Notice | null {
  const listed = failing.flatMap((check) => {
    const repair = repairs.get(check.name);
    if (repair === undefined || repair.kind === 'rerun') return [];
    const waits = repair.kind === 'fix' && repair.waitsForTomorrow;
    const by =
      repair.kind === 'shared'
        ? `it takes the fix from ${repair.prUrl}`
        : waits
          ? `10db's task "${repair.title}" is waiting for tomorrow to fix it: the project is at its daily limit`
          : `10db's task "${repair.title}" is fixing it`;
    const link = check.url ?? '(no link)';
    return [{ name: check.name, link, waits, line: `- ${check.name}: ${link}\n  ${by}` }];
  });
  if (head === null || listed.length === 0) return null;
  const names = listed.map((check) => `"${check.name}"`).join(', ');
  const one = listed.length === 1;
  const waiting = listed.filter((check) => check.waits);
  return {
    key: NOTICE_KEY.checksBeingFixed,
    tone: 'info',
    line:
      waiting.length === 0
        ? `${one ? 'Check' : 'Checks'} ${names} failing on ${head.slice(0, 7)}: 10db is fixing ${one ? 'it' : 'them'}`
        : waitingLine(
            batch.prUrl ?? 'the pull request',
            head,
            waiting,
            listed.length - waiting.length,
          ),
    body: `Failing on the head ${head} of ${batch.prUrl ?? '(no pull request)'}:\n${listed.map((check) => check.line).join('\n')}\n\nYou have nothing to do for ${one ? 'it' : 'them'}. 10db asks you if the fix stops before ${one ? 'the check passes' : 'the checks pass'}.`,
  };
}

/** What delivery shows on a shipped batch's tasks once 10db brought its base into the pull request. */
export const updateNotices = {
  /** The pull request conflicts, and a CI fix still running holds its branch, so the merge waits for it. */
  waiting: (batch: BatchDto): Notice => ({
    key: NOTICE_KEY.baseConflict,
    tone: 'warning',
    line: `Pull request conflicts with ${batch.baseBranch}; 10db merges it after the CI fix ends`,
    body: `${batch.baseBranch} on origin changed files in ways that conflict with the pull request${batch.prUrl === null ? '' : ` (${batch.prUrl})`}. A CI fix of it is still running in a checkout that holds the branch, so 10db can't merge ${batch.baseBranch} into it yet.\n\n10db tries again once that fix ends, and raises a card if it can't settle the conflict.`,
  }),
  /** The pull request conflicts, and a session 10db started is resolving it. */
  resolving: (batch: BatchDto): Notice => ({
    key: NOTICE_KEY.baseConflict,
    tone: 'warning',
    line: `Pull request conflicts with ${batch.baseBranch}; a session is resolving it`,
    body: `${batch.baseBranch} on origin changed files in ways that conflict with the pull request${batch.prUrl === null ? '' : ` (${batch.prUrl})`}, and git could not merge them by itself, so 10db started a session to resolve them. 10db pushes what it resolves, and raises a card only if it can't.`,
  }),
  /** A session resolved the conflict and 10db pushed it onto the pull request. */
  resolved: (batch: BatchDto, paths: readonly string[]): Notice => ({
    key: NOTICE_KEY.update,
    tone: 'info',
    line: `A session merged ${batch.baseBranch} into the pull request, resolving ${shortPaths(paths)}`,
    body: `The pull request${batch.prUrl === null ? '' : ` (${batch.prUrl})`} conflicted with ${batch.baseBranch} in files git could not merge. A session resolved them, and 10db pushed the merge onto the pull request:\n${listPaths(paths)}\n\nThe pull request merges once GitHub has checked the new head.`,
  }),
  /** 10db merged the base into the pull request because its head got none of the checks GitHub requires. */
  restarted: (
    batch: BatchDto,
    resolved: readonly { readonly path: string; readonly how: 'kept_both' | 'regenerated' }[],
  ): Notice => {
    const base = batch.baseBranch;
    const settled =
      resolved.length === 0
        ? ''
        : `\n\nThe merge settled these conflicts itself:\n${listPaths(resolved.map((r) => r.path))}`;
    return {
      key: NOTICE_KEY.update,
      tone: 'info',
      line: `10db merged ${base} into the pull request to start its checks`,
      body: `The head of the pull request${batch.prUrl === null ? '' : ` (${batch.prUrl})`} had no run of the checks ${base} requires, minutes after it was pushed, so it would have waited for them for ever. 10db merged ${base} into its branch, checked the result as it checks work before it ships, and pushed it, so GitHub starts its workflows on the new head.${settled}\n\nIf the checks still do not start, 10db says so on this task.`,
    };
  },
  /** 10db merged the base into a pull request whose failing checks were the base's, once the base passed them. */
  baseRecovered: (
    batch: BatchDto,
    resolved: readonly { readonly path: string; readonly how: 'kept_both' | 'regenerated' }[],
  ): Notice => {
    const base = batch.baseBranch;
    const settled =
      resolved.length === 0
        ? ''
        : `\n\nThe merge settled these conflicts itself:\n${listPaths(resolved.map((r) => r.path))}`;
    // The wait this merge ends is still on the batch, with the jobs it matched on the base.
    const matched = batch.notices.flatMap((notice) =>
      waitingOnBaseHead(notice.key) === null ? [] : (waitingOnBaseRecord(notice)?.matched ?? []),
    );
    const failed =
      matched.length === 0 ? `checks ${base} failed too` : `${namedJobs(matched)} as ${base} did`;
    return {
      key: NOTICE_KEY.update,
      tone: 'info',
      line: `10db merged ${base} into the pull request, which failed ${failed}`,
      body: `The pull request${batch.prUrl === null ? '' : ` (${batch.prUrl})`} failed required checks that ${base} failed as well, so 10db started no fix. ${base} passes them again, so 10db merged ${base} into its branch, checked the result as it checks work before it ships, and pushed it: its checks now run on a head that holds the fix.${settled}`,
    };
  },
  /** `resolved` are the conflicts 10db settled in the merge, by path and how. */
  merged: (
    batch: BatchDto,
    resolved: readonly { readonly path: string; readonly how: 'kept_both' | 'regenerated' }[],
  ): Notice => {
    const base = batch.baseBranch;
    const files =
      resolved.length === 0
        ? `Git merged ${base} without a conflict left to settle.`
        : `10db settled these conflicts itself:\n${listPaths(resolved.map((r) => `${r.path} (${r.how === 'regenerated' ? 'regenerated from its sources' : "both sides' added lines kept"})`))}`;
    return {
      key: NOTICE_KEY.update,
      tone: 'info',
      line:
        resolved.length === 0
          ? `10db merged ${base} into the pull request`
          : `10db merged ${base} into the pull request, resolving ${shortPaths(resolved.map((r) => r.path))}`,
      body: `The pull request${batch.prUrl === null ? '' : ` (${batch.prUrl})`} conflicted with ${base}. 10db merged ${base} into its branch, checked the result as it checks work before it ships, and pushed it onto the pull request.\n\n${files}\n\nThe merge commit lists them. The pull request merges once GitHub has checked the new head.`,
    };
  },
};

/** gh's own words, cut so the notice keeps room for the link and the rest of what it says. */
const GH_WORDS_MAX = 4000;

function ghWords(error: unknown): string {
  const words = detailOf(error);
  return words.length <= GH_WORDS_MAX ? words : `${words.slice(0, GH_WORDS_MAX - 1)}…`;
}

/**
 * What delivery shows on a shipped batch's tasks when GitHub's auto-merge left a clean pull request
 * open and 10db merged it. The refused notice keeps the head 10db tried, so it asks GitHub once per head.
 */
export const stalledAutoMergeNotices = {
  merged: (prUrl: string, waitedMinutes: number): Notice => ({
    key: NOTICE_KEY.autoMergeStalled,
    tone: 'info',
    line: 'Merged by 10db: GitHub’s auto-merge had not',
    body: `Auto-merge was on, every required check had passed and GitHub reported the pull request clean, but it was still open ${String(waitedMinutes)} minutes after its last check finished. 10db squash-merged it: ${prUrl}`,
  }),
  refused: (prUrl: string, head: string, error: unknown): Notice => ({
    key: NOTICE_KEY.autoMergeStalled,
    tone: 'warning',
    line: 'Pull request waits for you to merge it: auto-merge had not, and GitHub refused 10db’s merge',
    body: `Auto-merge was on and every required check had passed, but the pull request stayed open, so 10db tried to merge it and GitHub refused:\n\n${ghWords(error)}\n\nThe pull request is open and waits for you to merge it: ${prUrl}`,
    record: head,
  }),
};

/** What delivery shows on a shipped batch's tasks when the landing line gives up on its pull request. */
export const landingLineNotices = {
  /** GitHub refused to update the branch; the line moves on to the next pull request. */
  refused: (base: string, head: string, reason: string): Notice => ({
    key: NOTICE_KEY.landingLine,
    tone: 'warning',
    line: `GitHub would not update this pull request onto ${base}`,
    body: `${base} requires branches to be up to date, so 10db asked GitHub to merge ${base} into this pull request's branch. GitHub refused:\n\n${reason.slice(0, 1000)}\n\n10db left it and went on to the next pull request. Use Update branch on the pull request, or push a commit, to move it.`,
    record: head,
  }),
  /** The local branch holds commits GitHub's head lacks (or couldn't be checked), so the line left it. */
  branchNotFree: (base: string, head: string, why: string): Notice => ({
    key: NOTICE_KEY.landingLineBranch,
    tone: 'warning',
    line: `10db left this pull request out of the line onto ${base}`,
    body: `${base} requires branches to be up to date, but 10db did not ask GitHub to update this pull request: ${why}. Updating it would put a merge on top of work GitHub hasn't seen. 10db went on to the next pull request. Push or drop the local commits and it takes its turn again.`,
    record: head,
  }),
  /** The update was accepted twice and the head never moved. */
  didNotTake: (base: string, head: string): Notice => ({
    key: NOTICE_KEY.landingLine,
    tone: 'warning',
    line: `This pull request did not update onto ${base}`,
    body: `${base} requires branches to be up to date. 10db asked GitHub twice to merge ${base} into this pull request's branch and its head did not change, so it went on to the next pull request. Use Update branch on the pull request, or push a commit, to move it.`,
    record: head,
  }),
};

/** What delivery shows on a shipped batch's tasks when its pull request can't merge by itself. */
export const mergeNotices = {
  /** The repository's own setting is off; every later pull request of the project waits the same way. */
  notAllowed: (repo: string, prUrl: string): Notice => ({
    key: NOTICE_KEY.merge,
    tone: 'warning',
    line: `Pull request waits for you to merge it: ${repo} doesn't allow auto-merge`,
    body: `GitHub's "Allow auto-merge" setting is off for ${repo}, so a pull request can't merge itself when its checks pass. The pull request is open and waits for you to merge it: ${prUrl}\n\nTurn on Allow auto-merge in ${repo}'s settings on GitHub (Settings, General, Pull Requests) and 10db will have later pull requests merge by themselves.`,
  }),
  /**
   * GitHub has nothing to wait for on the pull request and the base has no required checks, so only
   * the pre-check ever checked the work: 10db leaves the pull request open for the builder.
   */
  preCheckOnly: (batch: BatchDto, prUrl: string): Notice => ({
    key: NOTICE_KEY.merge,
    tone: 'warning',
    line: `Pull request waits for you to merge it: ${batch.baseBranch} has no required checks and only the pre-check ran`,
    body: `"${batch.title}" was checked on the Mac by the project's pre-check, which stands in for the gate only where ${batch.baseBranch} has required checks on GitHub. It has none, so nothing but the pre-check would have checked this work, and 10db did not merge it.\n\nThe pull request is open and waits for you to merge it: ${prUrl}\n\nReview and merge it yourself, add required checks to ${batch.baseBranch}, or clear the project's pre-check in Settings › General to run the full gate again.`,
  }),
  /** GitHub turned this one pull request down, or gh could not ask. */
  refused: (prUrl: string, error: unknown): Notice => ({
    key: NOTICE_KEY.merge,
    tone: 'warning',
    line: 'Pull request waits for you to merge it: not set to merge by itself',
    body: `${ghWords(error)}\n\nThe pull request is open and waits for you to merge it: ${prUrl}`,
  }),
  /**
   * The pull request had nothing to wait for (its base branch has no required checks), so 10db
   * merged it at once; GitHub refused that merge.
   */
  mergeRefused: (batch: BatchDto, prUrl: string, error: unknown): Notice => ({
    key: NOTICE_KEY.merge,
    tone: 'warning',
    line: 'Pull request waits for you to merge it: GitHub refused to merge it',
    body: `${batch.baseBranch} has no required checks, so 10db tried to merge the pull request at once, and GitHub refused:\n\n${ghWords(error)}\n\nThe pull request is open and waits for you to merge it: ${prUrl}`,
  }),
};
