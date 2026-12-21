import {
  BatchFailure,
  BuilderOwns,
  CARD_RESOLVES_WHEN,
  CardDecider,
  CopyWait,
  DecisionRule,
  Urgency,
  WorkstreamState,
  type BatchDto,
  type BatchId,
  type ProjectDto,
  type ProjectId,
  type CardBrief,
} from '@10db/contracts';
import {
  findOpenByFoldKey,
  getAppSetting,
  getBatch,
  getProject,
  isRuleAsking,
  setAppSetting,
  type Json,
  type DbReader,
} from '@10db/db';
import { areaMatches } from '../guard';
import type { StateStore } from '../events';
import type { GateResult } from '../verify';
import {
  BY_ANSWER,
  blockDetail,
  CardTier,
  decidedByBuilder,
  decidedByRule,
  type InboxService,
} from '../inbox';
import {
  askBrief,
  COULDNT_SHIP,
  shipCard,
  targetWords,
  worktreeOffer,
  type Card,
  type ShipFailure,
} from './cards';
import { raise, type DeliveryContext } from './context';
import type { FolderEdits } from './folder-edits';
import { resolveMigrationCards } from './stale-cards';

// The cards of shipping a separate copy into the project's folder, each keyed by its batch and kind: a rerun
// raises it once, and shipping withdraws a wait's card when it goes on (spec §5).

const WITHDRAWN = 'the separate copy landing goes on (copy-landing)';

const waitKey = (batchId: BatchId, wait: CopyWait): string => `copy-wait:${batchId}:${wait}`;
const migrationsKey = (batchId: BatchId): string => `copy-migrations:${batchId}`;

function lines(paths: readonly string[]): string {
  const shown = paths.slice(0, 10).map((p) => `- ${p}`);
  const more = paths.length - shown.length;
  return [...shown, ...(more > 0 ? [`- and ${String(more)} more`] : [])].join('\n');
}

const RUN_STATE_WORDS = {
  [WorkstreamState.Cancelled]: 'cancelled',
  [WorkstreamState.Failed]: 'failed',
} as const;

/** What the card says of who wrote the files: a run that is over named, or no claim of whose they are. */
function editsText(detail: readonly string[], edits: FolderEdits | undefined): string {
  const runs = edits?.runs ?? [];
  if (runs.length === 0)
    return `These files have uncommitted changes that shipping would overwrite:\n${lines(detail)}`;
  const byRun = runs.map(
    (run) =>
      `Written by a 10db run that is now ${RUN_STATE_WORDS[run.state]}: "${run.taskTitle}" (run ${run.workstreamId}, task ${run.taskId}):\n${lines(run.paths)}`,
  );
  const others =
    edits === undefined || edits.others.length === 0
      ? []
      : [`Other uncommitted changes, which 10db can't tell the author of:\n${lines(edits.others)}`];
  return [
    'These files have uncommitted changes that shipping would overwrite.',
    ...byRun,
    ...others,
  ].join('\n\n');
}

/** What a wait's card opens with; the base-moving wait is a status and has none. */
function waitBrief(wait: CopyWait, detail: readonly string[]): CardBrief {
  switch (wait) {
    case CopyWait.FolderOffBase:
      return askBrief(
        "The project's folder is on another branch, so 10db can't ship this work into it yet.",
        'The folder is yours, so 10db never switches it for you.',
        'Shipping waits, and goes on by itself once the folder is back on the right branch.',
      );
    case CopyWait.EditsInTheWay:
      return askBrief(
        `${String(detail.length)} ${detail.length === 1 ? 'file' : 'files'} in your folder ${detail.length === 1 ? 'has' : 'have'} uncommitted changes that shipping this work would overwrite.`,
        "Those files may be yours, so 10db won't touch them unless you say so.",
        'Shipping waits, and goes on by itself once the files are committed, stashed or discarded.',
      );
    case CopyWait.IndexLocked:
      return askBrief(
        "Another git command has held the project's index lock for over 10 minutes.",
        "10db can't tell whether that command is still running, so only you can clear the lock.",
        'Shipping waits, and goes on by itself once the lock is gone.',
      );
    case CopyWait.BaseMoving:
      return askBrief(
        'The branch this work merges into keeps moving.',
        'It settles by itself.',
        'Shipping goes on once the branch is still for 10 minutes.',
      );
  }
}

function waitCard(
  batch: BatchDto,
  wait: CopyWait,
  detail: readonly string[],
  edits?: FolderEdits,
): Card {
  const common = {
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: { by: 'withdrawn', when: WITHDRAWN } as const,
    decision: decidedByBuilder(BuilderOwns.YourHands),
    brief: waitBrief(wait, detail),
    detail: { batchId: batch.id },
    foldKey: waitKey(batch.id, wait),
    refresh: true,
  };
  switch (wait) {
    case CopyWait.FolderOffBase:
      return {
        ...common,
        title: "Shipping waits: the project's folder is on another branch",
        body: `Your folder is on ${detail[0] ?? 'another branch'}, not ${batch.baseBranch}. 10db ships this work only onto ${batch.baseBranch}. Switch your folder back to it and shipping goes on by itself.`,
      };
    case CopyWait.EditsInTheWay:
      return {
        ...common,
        title: 'Shipping waits: files in your folder have uncommitted changes',
        body: `${editsText(detail, edits)}\n\nCommit, stash or discard them and shipping goes on by itself. Or set them aside here: 10db copies exactly the files listed to ~/.10db/kept/, checks each copy, then puts each back as ${batch.baseBranch} has it (a new file is removed). It touches no other file.`,
        ...worktreeOffer(
          { kind: 'folder-edits', batchId: batch.id, paths: [...detail] },
          {
            batchId: batch.id,
            // Save and Clear touches exactly these files, so they are read whole above the answers.
            ...blockDetail(detail.map((text) => ({ text, note: null }))),
          },
        ),
      };
    case CopyWait.IndexLocked:
      return {
        ...common,
        title: "Shipping waits: another git command holds the folder's lock",
        body: "Another git command has held your folder's index lock for over 10 minutes. If none is running, remove .git/index.lock; shipping goes on by itself.",
      };
    case CopyWait.BaseMoving: {
      // A wait that clears itself asks nothing, so it carries no brief.
      const { brief: _brief, ...rest } = common;
      return {
        ...rest,
        tier: CardTier.Status,
        decision: decidedByRule(),
        title: 'Shipping waits: the branch it merges into keeps moving',
        body: `${batch.baseBranch} keeps moving; shipping waits for it to be still for 10 minutes.`,
      };
    }
  }
}

/**
 * The wait's card, once: the key folds a repeat into the open one. `edits` says who wrote the files of an
 * edits-in-the-way wait, when known.
 */
export function raiseWaitCard(
  inbox: InboxService,
  batch: BatchDto,
  wait: CopyWait,
  detail: readonly string[],
  edits?: FolderEdits,
): void {
  raise(inbox, batch.projectId, waitCard(batch, wait, detail, edits));
}

/** Whether the batch has an open wait card: its landing's wait is already named for the builder. */
export function hasOpenWaitCard(db: DbReader, projectId: ProjectId, batchId: BatchId): boolean {
  return Object.values(CopyWait).some(
    (wait) => findOpenByFoldKey(db, projectId, waitKey(batchId, wait)) !== undefined,
  );
}

/** Withdraws the batch's open wait cards, except the one of `keep`. */
export function withdrawWaitCards(
  deps: { readonly state: StateStore; readonly inbox: InboxService },
  projectId: ProjectId,
  batchId: BatchId,
  keep: CopyWait | null = null,
): void {
  for (const wait of Object.values(CopyWait)) {
    if (wait === keep) continue;
    const card = findOpenByFoldKey(deps.state.db, projectId, waitKey(batchId, wait));
    if (card !== undefined) deps.inbox.resolve(card.id, 'Shipping goes on');
  }
}

/** One card: shipping brought migrations into the project. Its key is the batch, so a rerun raises it once. */
export function raiseMigrationsCard(
  inbox: InboxService,
  batch: BatchDto,
  paths: readonly string[],
): void {
  raise(inbox, batch.projectId, {
    // Only a rule set to ask leaves the migrations to the builder.
    sentUp: DecisionRule.MigrateAfterLanding,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.YourHands),
    brief: askBrief(
      `Shipping this work brought ${String(paths.length)} ${paths.length === 1 ? 'migration' : 'migrations'} into ${targetWords(batch.baseBranch)}.`,
      'Your rules ask before migrating, so only you can apply them to your dev database.',
      'Stays here until your migrate command has run, or you apply them by hand.',
    ),
    title: 'Shipped work added migrations to apply',
    body: `Apply them to your dev database before you use the app:\n${lines(paths)}`,
    detail: { ...migrateRanCloses(batch.projectId), batchId: batch.id },
    foldKey: migrationsKey(batch.id),
  });
}

/** The detail that has 10db close a card once the project's Migrate Command has run cleanly. */
function migrateRanCloses(projectId: ProjectId): Record<string, Json> {
  return { [CARD_RESOLVES_WHEN]: { event: 'migrate_ran', projectId } };
}

/** The output lines a failed migrate's card and a migrate's notice keep. */
const TAIL_LINES = 20;
const tailOf = (output: string): string => output.trim().split('\n').slice(-TAIL_LINES).join('\n');

/** The app setting that says the project was asked, once, how it migrates. */
const migrateAskedKey = (projectId: ProjectId): string => `migrate-command-asked:${projectId}`;

/** One card for the project's life: it has no migrate command, so 10db left the migrations to the builder. */
function raiseMigrateCommandCard(
  ctx: Pick<DeliveryContext, 'inbox' | 'state'>,
  batch: BatchDto,
  project: ProjectDto,
  paths: readonly string[],
): void {
  const key = migrateAskedKey(project.id);
  if (getAppSetting(ctx.state.db, key) !== undefined) return;
  raise(ctx.inbox, project.id, {
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.YourHands),
    brief: askBrief(
      `Shipping brought ${String(paths.length)} ${paths.length === 1 ? 'migration' : 'migrations'}, and the project has no migrate command.`,
      'Only you know how your dev database migrates.',
      'Stays here until you set Migrate Command in Settings or apply the migrations by hand. 10db asks this once.',
    ),
    title: 'Tell 10db how to migrate your dev database',
    body: `Shipping this work brought migrations into ${batch.baseBranch}:\n${lines(paths)}\n\nSet Migrate Command in Settings (such as pnpm db:migrate) and 10db applies new migrations to your dev database after each ship, or apply these by hand. 10db asks this once for the project.`,
    detail: { ...migrateRanCloses(project.id), batchId: batch.id },
    foldKey: `migrate-command:${project.id}`,
  });
  ctx.state.write((w) => {
    setAppSetting(w, key, true);
  });
}

/** One card for the batch: the declared migrate command did not finish cleanly. */
function raiseMigrateFailedCard(
  inbox: InboxService,
  batch: BatchDto,
  command: string,
  saw: string,
  logPath: string,
): void {
  raise(inbox, batch.projectId, {
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.YourHands),
    brief: askBrief(
      'Your migrate command did not finish cleanly after shipping, so your dev database may be partly migrated.',
      'Only you can check your dev database and apply the migrations by hand.',
      'Stays here until a later migrate command runs cleanly.',
    ),
    title: 'Your migrate command failed after shipping',
    body: `10db ran "${command}" in your folder after shipping, and ${saw}. Your dev database may be partly migrated; fix it and apply the migrations by hand.\n\nLog: ${logPath}`,
    detail: { ...migrateRanCloses(batch.projectId), batchId: batch.id },
    foldKey: migrationsKey(batch.id),
  });
}

/**
 * After a landing of T..C (the journal's `baseTip` and `candidate`) into the base that touched a
 * `migrations` hazard path, the project's declared migrate command runs on its dev database and the
 * run is an Activity row. With the rule set to ask, or with no command declared, a card goes to the
 * builder instead. Called live by the landing and again by recovery for a copy found at `landed`: the
 * command is expected to apply only what is pending, so a re-run is safe, and each card's key folds a
 * repeat into the open one.
 */
export async function migrateAfterLanding(
  ctx: Pick<DeliveryContext, 'git' | 'inbox' | 'logger' | 'state' | 'devMigrate'>,
  batch: BatchDto,
  landedProject: ProjectDto,
  expected: string,
  candidate: string,
  signal: AbortSignal,
): Promise<void> {
  const errText = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);
  let migrations: readonly string[];
  // The project as it is now: a Migrate Command set while the landing ran counts.
  const project = getProject(ctx.state.db, landedProject.id);
  try {
    const files = await ctx.git.filesChangedBetween(project.repoPath, expected, candidate);
    const globs = project.hazards.filter((h) => h.name === 'migrations').flatMap((h) => h.globs);
    migrations = files.filter((f) => globs.some((g) => areaMatches(f, g)));
  } catch (error) {
    ctx.logger.warn({ batchId: batch.id, err: errText(error) }, 'landed migrations not read');
    return;
  }
  if (migrations.length === 0) return;
  const now = getBatch(ctx.state.db, batch.id);
  if (isRuleAsking(ctx.state.db, project.id, DecisionRule.MigrateAfterLanding)) {
    raiseMigrationsCard(ctx.inbox, now, migrations);
    return;
  }
  const command = project.migrateCommand;
  if (command === null) {
    raiseMigrateCommandCard(ctx, now, project, migrations);
    return;
  }
  let result: GateResult;
  try {
    result = await ctx.devMigrate.run({ project, batchId: batch.id, command, signal });
  } catch (error) {
    raiseMigrateFailedCard(
      ctx.inbox,
      now,
      command,
      `it could not run: ${errText(error)}`,
      'none written',
    );
    return;
  }
  // Stopped by shutdown: recovery finds the copy still at `landed` and runs it again.
  if (result.aborted) return;
  const tail = tailOf(result.tail);
  const output = tail === '' ? '' : `:\n\n${tail}`;
  if (result.timedOut || result.exitCode !== 0) {
    const saw = result.timedOut
      ? `it was still running when its time ran out and was stopped${output}`
      : `it exited ${String(result.exitCode)}${output}`;
    raiseMigrateFailedCard(ctx.inbox, now, command, saw, result.logPath);
    return;
  }
  // The command applies everything pending, so every card waiting on it is settled, an earlier landing's too.
  resolveMigrationCards(ctx.state.db, ctx.inbox, project.id, command);
  ctx.inbox.notice({
    tier: CardTier.Notice,
    projectId: project.id,
    taskId: null,
    key: `migrate-after-landing:${batch.id}`,
    tone: 'info',
    line: 'Your dev database was migrated after shipping',
    body: `10db ran "${command}" in your folder for:\n${lines(migrations)}${tail === '' ? '' : `\n\nIt printed:\n${tail}`}\n\nLog: ${result.logPath}`,
    decision: {
      by: CardDecider.Rule,
      rule: DecisionRule.MigrateAfterLanding,
      confidence: null,
      undo: {
        state: 'final',
        reason:
          "A migration that ran can't be taken back by 10db; it ran on your dev database only.",
      },
    },
  });
}

function failure(
  batch: BatchDto,
  code: BatchFailure,
  text: { readonly title: string; readonly happened: string; readonly body: string },
  retryFirst: string,
  actions: readonly string[] = ['retry', 'abandon'],
): ShipFailure {
  return {
    failure: code,
    card: shipCard(batch, {
      title: `${COULDNT_SHIP}: ${text.title}`,
      happened: text.happened,
      body: text.body,
      detail: { batchId: batch.id, actions: [...actions], retryFirst },
    }),
  };
}

export const copyLandingCards = {
  lockfileInCopy: (batch: BatchDto, paths: readonly string[]): ShipFailure =>
    failure(
      batch,
      BatchFailure.LockfileInCopy,
      {
        title: "a separate copy doesn't ship dependency changes",
        happened:
          "The task's copy changed the project's dependency files, which 10db doesn't carry into your folder.",
        body: `The copy changed files of the project's dependencies, which shipping doesn't carry into your folder:\n${lines(paths)}\n\nMove the task out of a separate copy, or take those changes out of it, then try again.`,
      },
      'Move the task out of a separate copy, or take those changes out of it.',
    ),
  gateChangedCopy: (batch: BatchDto, paths: readonly string[], head: string | null): ShipFailure =>
    failure(
      batch,
      BatchFailure.GateChangedCopy,
      {
        title: "the checks changed the task's copy",
        happened:
          "The checks passed, but the copy is not what they checked, so 10db won't ship it.",
        body: `The checks passed, but the copy is not what they checked: ${head === null ? 'its head moved' : 'its files changed'}.${paths.length > 0 ? `\n${lines(paths)}` : ''}\n\nChecks that write into the copy's tracked files can't be trusted to ship them. Fix what the checks write, then try again.`,
      },
      'Fix what the checks write into the copy.',
    ),
  gitFilters: (batch: BatchDto, paths: readonly string[]): ShipFailure =>
    failure(
      batch,
      BatchFailure.GitFilters,
      {
        title: "git filters 10db won't run",
        happened:
          'Shipping would write files that need git filters, which 10db never runs in your folder.',
        body: `Shipping would write paths whose git filters 10db never runs in your folder:\n${lines(paths)}\n\nTake those paths out of the change, then try again.`,
      },
      'Take those paths out of the change.',
    ),
  /** The journal is kept at promoting: Try Again (stored Retry) classifies the folder again, and Drop This Work is refused. */
  interruptedLanding: (batch: BatchDto, paths: readonly string[], refs: string): ShipFailure =>
    failure(
      batch,
      BatchFailure.InterruptedLanding,
      {
        title: 'shipping was interrupted in your folder',
        happened:
          "10db was writing this work into your folder when something stopped it, and it can't finish or undo that by itself.",
        body: `10db was writing ${batch.baseBranch} into your folder when something stopped it, and your folder is not in a state 10db can finish or undo by itself. Nothing in it was touched afterward; the copy still has the work.\n${paths.length > 0 ? `\nPaths:\n${lines(paths)}\n` : ''}\nRefs: ${refs}\n\nPut your folder in a clean state on ${batch.baseBranch} (or finish the move yourself), then press Try Again.`,
      },
      'Put your folder in a clean state, or finish the move yourself.',
      ['retry'],
    ),
};
