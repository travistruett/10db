import {
  BatchFailure,
  BatchState,
  BuilderOwns,
  CARD_NO_PUSH,
  CardDecider,
  type CardBrief,
  type CardDecision,
  type DecisionRule,
  OPEN_INTEGRATIONS_DETAIL,
  type BatchDto,
  type BatchId,
  type CiStopped,
  type FailingCheckDto,
  type InboxOption,
  type ProjectDto,
  type ProjectId,
  type RequiredCheckJobDto,
  type TaskDto,
  type TaskId,
  Urgency,
  WorkstreamId,
} from '@10db/contracts';
import type { Json } from '@10db/db';
import { z } from 'zod';
import {
  checkoutSwitchCommand,
  GitNetworkError,
  shellWord,
  worktreeRemovalCommand,
  type CheckoutPlace,
} from '../git';
import {
  BaseCheckState,
  checksOfRuns,
  GhError,
  PrState,
  SIGN_IN_IN_SETTINGS,
  type BaseChecks,
} from '../github';
import type { GateResult } from '../verify';
import { batchCardFields } from './batch-card';
import { StartRefusalCause, startRefusedKey } from './start-refusal-key';
import { maxCiFixes } from './ci-failure-action';
import type { BlockedTask, UnmergedDependency } from './deps';
import { gateTailLines, type GateStepFailure } from './gate-failures';
import { OutOfMovesReason } from './gate-failure-action';
import type { GateFix } from './gate-fix';
import {
  BY_ANSWER,
  blockDetail,
  CardTier,
  decidedByBuilder,
  decidedByRule,
  fitSentence,
  fitTitle,
  lastParts,
  OutOfMovesKind,
  STATUS_ESCALATES_AFTER_MS,
  type StatusEscalation,
  outOfMovesFields,
  type CardClosesWhen,
  type NoticeInput,
  type StoredTier,
} from '../inbox';
import { INSTALL_SUMMARY, type DependencyRefresh } from './worktree-dependencies';

/** The lines of command output a card quotes; the log it names holds the rest. */
const CARD_OUTPUT_LINES = 5;

/** The last `count` non-empty lines of `text`, trailing spaces dropped. */
function lastLines(text: string, count: number): string {
  return text
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '')
    .slice(-count)
    .join('\n');
}

/** A builder card's brief for a card that says one thing: what happened, why it is the builder's, what leaving it does. */
export function askBrief(
  happened: string,
  yours: string,
  ifLeft: string,
  did: readonly string[] = [],
): CardBrief {
  return { happened: fitSentence(happened), yours, did: [...did], ifLeft };
}

/** How the branch work merges into reads in a sentence: "main" for the project's main, else a plain pointer to it. */
export const targetWords = (branch: string): string =>
  branch === 'main' || branch === 'master' ? 'main' : 'its target branch';

/** A notice a delivery step posts; the project is the caller's, passed beside it. */
export type DeliveryNotice = Omit<NoticeInput, 'projectId'>;

/** A flag card's text. Every delivery card says what to fix (batch delivery spec §1). */
export interface Card {
  readonly title: string;
  readonly body: string;
  /** An open card with the same key is reused instead of raising another. */
  readonly foldKey?: string;
  /** A repeat that folds replaces the open card's title, body, options and detail with this one's. */
  readonly refresh?: boolean;
  /** The rule that would have decided this itself had it not been set to ask; see `FlagInput.sentUp`. */
  readonly sentUp?: DecisionRule;
  readonly detail?: Record<string, Json>;
  /** The answers the card offers; none for a card the builder only dismisses. */
  readonly options?: readonly InboxOption[];
  /** What the card asks of the builder. */
  readonly tier: StoredTier;
  /** How soon the builder should look: work stopped is high, a choice is normal, an undo offer is low. */
  readonly urgency: Urgency;
  /** How the open card closes. */
  readonly closesWhen: CardClosesWhen;
  /** Who decides the card; a builder card names which of the seven things only the builder owns. */
  readonly decision: CardDecision;
  /** What a status card turns into if its cause stands; see `FlagInput.escalation`. */
  readonly escalation?: StatusEscalation;
  /** What a builder card opens with; see `FlagInput.brief`. */
  readonly brief?: CardBrief;
  /** A failure that waits for 10db before it is the builder's; see `FlagInput.waits`. */
  readonly waits?: true;
}

/** A refusal's words, before the step that raises it says how it closes (`forTasks`). */
export type CardText = Pick<Card, 'title' | 'body' | 'foldKey' | 'detail'> & {
  /** The one sentence under the title; it never holds a task's title, which the card's row names. */
  readonly happened: string;
  /** Why the start was refused; the card's fold key holds it, so rewording the card never stacks a second. */
  readonly cause: StartRefusalCause;
  /** Set when time or 10db can clear the cause (a busy folder, a network read, an interrupted start). */
  readonly clearsItself?: true;
  /**
   * Set with `clearsItself` when the cause closes the card as soon as it is gone and nothing the
   * builder could answer speeds that up (a prerequisite that has not started): the status never
   * becomes the builder's ask, however long it stands.
   */
  readonly neverAsks?: true;
  /**
   * Set when the cause is in the named tasks alone (their dependencies, the branch they land in), so
   * another task of the project would start; `forTasks` keeps it in `START_REFUSED_OF_THESE_TASKS`.
   */
  readonly ofTheseTasks?: true;
  /**
   * Why the start was refused, as a clause for a notice ("the folder has uncommitted changes"); when absent it is
   * read from the title after its "not started: " lead.
   */
  readonly reason?: string;
  /** What the builder does before Try Again can work, as sentences in the order it happens; it leads that answer's line. */
  readonly first?: string;
};

/** The answers of a card that offers to delete a task's local branch. */
export const BranchChoice = { Delete: 'Delete Branch', Keep: 'Keep' } as const;
export type BranchChoice = (typeof BranchChoice)[keyof typeof BranchChoice];

/** The `detail` key of a card that offers to delete a batch's local branch; it holds the batch id. */
export const BRANCH_CARD_DETAIL = 'branchCard';

/** What a card carries to offer deleting `batch`'s local branch. */
function branchOffer(batch: BatchDto): Pick<Card, 'options' | 'detail'> {
  return {
    options: [
      {
        label: BranchChoice.Delete,
        description:
          "Deletes the branch from your repository, and 10db's next cleanup deletes it from GitHub. Its commits are gone from both.",
        undo: 'no',
      },
      {
        label: BranchChoice.Keep,
        description: 'Leaves the branch in your repository and on GitHub.',
        undo: 'yes',
      },
    ],
    detail: {
      batchId: batch.id,
      [BRANCH_CARD_DETAIL]: { batchId: batch.id },
      // Delete Branch deletes it, so its name is read whole above the answers.
      ...(batch.branch === null ? {} : blockDetail([{ text: batch.branch, note: null }])),
    },
  };
}

/** The `detail` key of a worktree or checkout card that offers an answer the daemon acts on. */
export const WORKTREE_CARD_DETAIL = 'worktreeCard';

/** The answers of a worktree card (`createWorktreeCardAnswers`). */
export const WorktreeChoice = {
  /** Make a failed batch's worktree whole again and reopen the batch. */
  Retry: 'Retry',
  Abandon: 'Abandon batch',
  /** Remove a kept worktree and what it holds. */
  Remove: 'Remove worktree',
  /** Remove a separate copy without running the teardown that keeps failing. */
  RemoveAnyway: 'Remove anyway',
  /** Delete a directory git doesn't list as a worktree. */
  Delete: 'Delete directory',
  /** Remove the worktrees in the builder's hand-made folder whose pull request merged. */
  RemoveMerged: 'Remove Merged Worktrees',
  /** Save the files a landing waits on under the kept folder, then put them back as the branch has them. */
  SaveAndClear: 'Save and Clear',
  Keep: 'Keep',
} as const;
export type WorktreeChoice = (typeof WorktreeChoice)[keyof typeof WorktreeChoice];

/** The answers of a card about a checkout left on a batch's branch. */
export const CheckoutChoice = {
  /** Try the switch back again, to where the checkout was when the batch started. */
  SwitchBack: 'Switch back',
  /** Switch to the batch's base branch instead of the place that is gone. */
  SwitchBase: 'Switch to the base branch',
  Leave: 'Leave it',
} as const;
export type CheckoutChoice = (typeof CheckoutChoice)[keyof typeof CheckoutChoice];

/** What a worktree or checkout card offers, which `createWorktreeCardAnswers` carries out. */
export type WorktreeOffer =
  /** A failed batch whose worktree can't be made whole: retry it, or give the batch up. */
  | { readonly kind: 'batch'; readonly batchId: BatchId }
  /** An open batch whose worktree is gone, which only abandoning settles. */
  | { readonly kind: 'abandon'; readonly batchId: BatchId }
  /** A finished batch's worktree 10db kept. */
  | { readonly kind: 'kept'; readonly batchId: BatchId }
  /** A worktree no batch uses any more. */
  | { readonly kind: 'orphan'; readonly path: string }
  /** A directory under the worktree root that git doesn't list as a worktree. */
  | { readonly kind: 'stray'; readonly path: string }
  /** The worktrees in the project's hand-made folder whose pull request merged. */
  | { readonly kind: 'merged-hand-made' }
  /** The project's hand-made worktree folder, which Spotlight indexes. */
  | { readonly kind: 'spotlight'; readonly path: string }
  /** The files in Your folder a waiting landing would overwrite; the answer acts on these and no others. */
  | { readonly kind: 'folder-edits'; readonly batchId: BatchId; readonly paths: string[] }
  /** A finished separate copy whose teardown failed: run its retirement again, or without the teardown. */
  | { readonly kind: 'teardown'; readonly batchId: BatchId }
  /** A checkout that is off the branch of an open or failed batch: switch it to the batch's branch. */
  | { readonly kind: 'branch'; readonly batchId: BatchId }
  /** A checkout left on a finished batch's branch; `place` is where it goes back to. */
  | {
      readonly kind: 'checkout';
      readonly batchId: BatchId;
      readonly place: { readonly branch: string | null; readonly sha: string };
      /** The base branch to switch to when the place is gone. */
      readonly base?: string;
    };

/** The detail of a card the Inbox lists but never pushes a notification for. */
const NO_PUSH: Record<string, Json> = { [CARD_NO_PUSH]: true };

/** The options and detail a card carries to offer `offer`; `detail` adds to the card's own. */
export function worktreeOffer(
  offer: WorktreeOffer,
  detail: Record<string, Json> = {},
  /** What the builder does before the answer can work, as sentences in the order it happens; it leads that answer's line. */
  first?: string,
): Required<Pick<Card, 'options' | 'detail'>> {
  const lead = first === undefined ? '' : `${first} `;
  const keep = (what: string): InboxOption => ({
    label: WorktreeChoice.Keep,
    description: `Leaves ${what} ${what.startsWith('the folders') ? 'where they are' : 'where it is'}.`,
  });
  const abandon: InboxOption = {
    label: WorktreeChoice.Abandon,
    description: 'Gives up the work: its tasks stop, and 10db then offers to delete the branch.',
  };
  const options = ((): InboxOption[] => {
    switch (offer.kind) {
      case 'batch':
        return [
          {
            label: WorktreeChoice.Retry,
            description: `${lead}Then 10db makes the task's copy again from its branch and reopens the work.`,
          },
          abandon,
        ];
      case 'abandon':
        return [abandon];
      case 'teardown':
        return [
          {
            label: WorktreeChoice.Retry,
            description: "Runs the copy's teardown command again, then removes the copy.",
          },
          {
            label: WorktreeChoice.RemoveAnyway,
            description:
              'Removes the copy without its teardown command; whatever the command would have dropped stays.',
            undo: 'no',
          },
        ];
      case 'kept':
      case 'orphan':
        return [
          {
            label: WorktreeChoice.Remove,
            description:
              'Deletes the task copy and everything in it, uncommitted work included. Copy what you need first.',
          },
          keep('the copy'),
        ];
      case 'stray':
        return [
          {
            label: WorktreeChoice.Delete,
            description: 'Deletes the folder and everything in it. Look inside first.',
          },
          keep('the directory'),
        ];
      case 'merged-hand-made':
        return [
          {
            label: WorktreeChoice.RemoveMerged,
            description:
              'Removes each listed folder with its node_modules and build output. The branches stay.',
          },
          keep('the folders'),
        ];
      case 'spotlight':
        return [
          {
            label: WorktreeChoice.Keep,
            description: 'Leaves the folder as it is; Spotlight keeps indexing it.',
          },
        ];
      case 'folder-edits':
        return [
          {
            label: WorktreeChoice.SaveAndClear,
            description:
              'Copies the listed files to ~/.10db/kept/, checks each copy, then puts each back as the branch has it (a new file is removed). No other file is touched, and the work goes on by itself.',
          },
        ];
      case 'branch':
        return [
          {
            label: CheckoutChoice.SwitchBack,
            description: `${lead}Then 10db switches the project's folder to this work's branch and the work goes on.`,
          },
        ];
      case 'checkout':
        return [
          offer.base === undefined
            ? {
                label: CheckoutChoice.SwitchBack,
                description: `${lead}Then 10db switches the project's folder back to where it was.`,
              }
            : {
                label: CheckoutChoice.SwitchBase,
                description: `Switches the project's folder to ${offer.base}, the branch this work merges into.`,
              },
          {
            label: CheckoutChoice.Leave,
            description: "Leaves the project's folder on this work's branch.",
          },
        ];
    }
  })();
  return { options, detail: { ...detail, [WORKTREE_CARD_DETAIL]: { ...offer } } };
}

const commitsOf = (count: number): string => `${String(count)} commit${count === 1 ? '' : 's'}`;

export const MAX_LISTED_PATHS = 20;

export function listPaths(paths: readonly string[]): string {
  const shown = paths.slice(0, MAX_LISTED_PATHS).map((p) => `- ${p}`);
  const extra = paths.length - MAX_LISTED_PATHS;
  return [...shown, ...(extra > 0 ? [`- and ${String(extra)} more`] : [])].join('\n');
}

/**
 * What a removal answer deletes, whole above the answers: the folder, then the files that would be lost
 * (capped as `listPaths` caps them) and the git-ignored files its removal takes too.
 */
function lossBlock(
  path: string,
  files: readonly string[] = [],
  ignored: readonly string[] = [],
): Record<string, Json> {
  const capped = (
    paths: readonly string[],
    note: string | null,
  ): { text: string; note: string | null }[] => [
    ...paths.slice(0, MAX_LISTED_PATHS).map((text) => ({ text, note })),
    ...(paths.length > MAX_LISTED_PATHS
      ? [{ text: `and ${String(paths.length - MAX_LISTED_PATHS)} more`, note }]
      : []),
  ];
  return blockDetail([
    { text: path, note: 'The folder.' },
    ...capped(files, 'Changed, and lost with it.'),
    ...capped(ignored, 'Git-ignored, and lost with it.'),
  ]);
}

/** A commit a card names: its id and subject. */
export interface CardCommit {
  readonly sha: string;
  readonly subject: string;
}

const SHORT_SHA = 7;

/** A commit as a card names it: `abc1234 subject`. */
export const shortCommit = (commit: CardCommit): string =>
  `${commit.sha.slice(0, SHORT_SHA)} ${commit.subject}`;

const MAX_NAMED_REFS = 3;

/**
 * The refs that hold a commit, as a line names them: the ones that are not 10db's own branches
 * first, since those are where the work lives, at most `MAX_NAMED_REFS` of them.
 */
export function refsNamed(refs: readonly string[]): string {
  const ownBranch = (ref: string): boolean => /^(heads|origin)\/10db\//.test(ref);
  const ordered = [...refs.filter((r) => !ownBranch(r)), ...refs.filter(ownBranch)];
  const extra = ordered.length - MAX_NAMED_REFS;
  return `${ordered.slice(0, MAX_NAMED_REFS).join(', ')}${extra > 0 ? ` and ${String(extra)} more` : ''}`;
}

/** The commits as a list, newest last as git gave them, capped like a list of paths. */
const listCommits = (commits: readonly CardCommit[]): string => listPaths(commits.map(shortCommit));

/** The fold keys of the cards that name a kept worktree. */
export const keptWorktreeKey = {
  batchChanges: (batchId: BatchId): string => `worktree-kept:${batchId}`,
  batchIgnored: (batchId: BatchId): string => `worktree-ignored:${batchId}`,
  orphanChanges: (path: string): string => `worktree-orphan:${path}`,
  orphanIgnored: (path: string): string => `worktree-orphan-ignored:${path}`,
  stray: (path: string): string => `worktree-stray:${path}`,
  removeFailed: (path: string): string => `worktree-remove-failed:${path}`,
};

/** The git-ignored files beside a kept worktree's changes, which its removal command deletes too. */
function alsoIgnored(ignored: readonly string[]): string {
  return ignored.length === 0
    ? ''
    : `\n\nIt also holds these git-ignored files, which the command removes too:\n${listPaths(ignored)}`;
}

/** The part of an error a builder can act on. */
export function detailOf(error: unknown): string {
  if (error instanceof GitNetworkError) return error.detail || error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

/** The detail of a card that tells the builder to sign in to GitHub: the desktop offers Open Integrations. */
const OPEN_GITHUB_CARD: Record<string, Json> = { [OPEN_INTEGRATIONS_DETAIL]: 'github' };

/** The card for gh missing or signed out, with the start refusal's cause for each; null for any other failure. */
function ghCard(
  prefix: string,
  error: unknown,
  then: string,
): {
  readonly text: Pick<Card, 'title' | 'body' | 'detail'> & { readonly happened: string };
  readonly cause: StartRefusalCause;
} | null {
  if (!(error instanceof GhError)) return null;
  switch (error.kind) {
    case 'not_installed':
      return {
        cause: StartRefusalCause.GhNotInstalled,
        text: {
          title: `${prefix}: the GitHub tool isn't installed`,
          happened:
            "10db opens pull requests with the gh tool, and it isn't installed on this Mac.",
          body: `Install the GitHub CLI (brew install gh). ${SIGN_IN_IN_SETTINGS} Then ${then}.`,
          detail: OPEN_GITHUB_CARD,
        },
      };
    case 'signed_out':
      return {
        cause: StartRefusalCause.GhSignedOut,
        text: {
          title: `${prefix}: GitHub isn't signed in`,
          happened: '10db opens pull requests with the gh tool, and it is signed out on this Mac.',
          body: `${SIGN_IN_IN_SETTINGS} Then ${then}.`,
          detail: OPEN_GITHUB_CARD,
        },
      };
    case 'timeout':
    case 'aborted':
    case 'unreachable':
    case 'failed':
      return null;
  }
}

/** What the builder does about one dependency whose code is not on the base branch. */
function unmergedNextStep(f: UnmergedDependency): string {
  const pr = f.pullRequest;
  if (pr === null)
    return `Merge ${f.dep.title}'s work into the base branch, then start ${f.task.title} again.`;
  // `MERGED` never reaches here: a merged pull request's code is on the base.
  return pr.state === PrState.Closed
    ? `Reopen and merge ${pr.url}, then start ${f.task.title} again.`
    : `Start ${f.task.title} again once ${pr.url} merges.`;
}

/**
 * A refusal in a sentence for a notice that says why a start did not go on: the error itself for an
 * unexpected one, else the title without its "Task not started" lead.
 */
export function refusalReason(
  card: Pick<Card, 'title' | 'body'> & {
    readonly cause?: StartRefusalCause;
    readonly reason?: string;
  },
): string {
  if (card.cause === StartRefusalCause.Error && card.title.endsWith('something went wrong'))
    return card.body.split('\n')[0] ?? card.title;
  const reason = card.reason ?? card.title.replace(/^[^:]*not started: /, '');
  return `${reason.charAt(0).toUpperCase()}${reason.slice(1)}`;
}

export const startCards = {
  lanesRunning: (project: ProjectDto, lanes: number): CardText => ({
    cause: StartRefusalCause.LanesRunning,
    title: "Task not started: work is still running in the project's folder",
    happened: `10db switches branches only when nothing runs there, and ${String(lanes)} ${lanes === 1 ? 'task is' : 'tasks are'} running there now.`,
    body: `10db switches branches only when no task is running in Your folder (${project.repoPath}); tasks in separate copies don't block it. ${String(lanes)} ${lanes === 1 ? 'task is' : 'tasks are'} running in Your folder now. Let ${lanes === 1 ? 'it' : 'them'} finish, or cancel ${lanes === 1 ? 'it' : 'them'} in the Factory view, then start again.`,
    clearsItself: true,
  }),
  dirtyCheckout: (project: ProjectDto, paths: readonly string[]): CardText => ({
    cause: StartRefusalCause.DirtyFolder,
    title: "Couldn't start: the folder has uncommitted changes",
    reason: 'the project folder has uncommitted changes',
    happened: `10db needs a clean folder to switch branches, and ${paths.length === 1 ? 'one file is' : `${String(paths.length)} files are`} in the way.`,
    first: `Commit or set aside ${filesWords(paths)} in ${project.repoPath}.`,
    body: `10db switches your checkout to a new branch to start, so it needs nothing uncommitted. These files have changes that are in the way:\n${listPaths(paths)}\n\nCommit, stash or discard them in ${project.repoPath}, then start again.`,
  }),
  usesFilters: (
    project: ProjectDto,
    filters: readonly { readonly path: string; readonly filter: string }[],
  ): CardText => ({
    cause: StartRefusalCause.GitFilters,
    title: 'Task not started: this repository uses git filters',
    happened:
      "10db commits files exactly as they are, so it can't deliver a repository that asks for a filter such as Git LFS.",
    body: `${project.repoPath} uses git filters. 10db commits and pushes files exactly as they are and never runs a filter, so it can't deliver a repository whose attributes ask for one (Git LFS is the usual one):\n${listPaths(filters.map((f) => `${f.path} (${f.filter})`))}\n\nUse local delivery for this project, or ship its changes yourself.`,
  }),
  noOrigin: (project: ProjectDto): CardText => ({
    cause: StartRefusalCause.NoOrigin,
    title: 'Task not started: the project has no origin remote',
    happened: 'Pull request delivery pushes to origin, and this repository has none.',
    body: `${project.repoPath} has no remote named origin. Pull request delivery pushes to origin. Add it with git remote add origin <GitHub URL>, then start again.`,
  }),
  fetchFailed: (base: string, error: unknown): CardText => ({
    cause: StartRefusalCause.FetchFailed,
    title: "Task not started: 10db couldn't reach origin",
    happened: `Fetching ${base} from origin failed, so there is nothing current to start from; the error is below.`,
    body: `${detailOf(error)}\n\nCheck that ${base} exists on origin and that git reaches origin from your login shell (its credential helper or SSH agent), then start again.`,
    clearsItself: true,
  }),
  branchMissing: (branch: string): CardText => ({
    cause: StartRefusalCause.BranchMissing,
    title: "Task not started: its target branch isn't on origin",
    happened: `A task set to merge into ${branch} is built from it, so it has to exist on origin first.`,
    body: `A task set to merge into ${branch} is built from it, and its pull request targets it, so ${branch} has to exist on origin first. Create it on origin (git push origin <commit>:refs/heads/${branch}), or change where the task lands, then start again.`,
    ofTheseTasks: true,
  }),
  ghUnavailable: (error: unknown): CardText => {
    const gh = ghCard('Task not started', error, 'start again');
    return gh !== null
      ? { ...gh.text, cause: gh.cause }
      : {
          cause: StartRefusalCause.GhFailed,
          title: "Task not started: GitHub's tool failed",
          happened:
            '10db opens pull requests with the gh tool, and its sign-in check failed; the error is below.',
          body: `${detailOf(error)}\n\nRun gh auth status in a terminal to see why, then start again.`,
        };
  },
  repoUnknown: (project: ProjectDto): CardText => ({
    cause: StartRefusalCause.OriginNotGithub,
    title: "Task not started: origin isn't on github.com",
    happened:
      "Pull request delivery opens pull requests on github.com, and this project's origin points elsewhere.",
    body: `Origin in ${project.repoPath} is not a github.com repository. Pull request delivery opens pull requests on github.com, for the repository origin pushes to, as 10db recorded it with the project. Point origin at github.com (https://github.com/owner/name.git or git@github.com:owner/name.git), answer the card that asks you to trust the new origin, then start again.`,
  }),
  unfinishedDependencies: (blocked: readonly BlockedTask[]): CardText => ({
    cause: StartRefusalCause.UnfinishedDependencies,
    title: 'Tasks not started: they wait on unfinished tasks',
    happened: `${blocked.length === 1 ? 'A task needs' : `${String(blocked.length)} tasks need`} others that aren't finished; start them together, or finish those first.`,
    body: `${blocked.map((b) => `- ${b.task.title} needs ${b.deps.map((d) => d.title).join(', ')}`).join('\n')}\n\nStart them together, or finish those tasks first.`,
    clearsItself: true,
    neverAsks: true,
    ofTheseTasks: true,
  }),
  /** `where` and `depWhere` are the placements in words ("Your folder", "a separate copy"). */
  crossPlacementDependency: (
    task: TaskDto,
    where: string,
    dep: TaskDto,
    depWhere: string,
  ): CardText => ({
    cause: StartRefusalCause.DependencyElsewhere,
    title: 'Task not started: linked tasks run in different places',
    happened: `One task runs in ${where} and the one it needs in ${depWhere}; both must run in the same place.`,
    body: `${task.title} runs in ${where} but needs ${dep.title}, which runs in ${depWhere}. Tasks that depend on each other must run in the same place: change where one of them runs, then start them again.`,
    ofTheseTasks: true,
  }),
  unmergedDependencies: (found: readonly UnmergedDependency[]): CardText => ({
    cause: StartRefusalCause.UnmergedDependencies,
    title: "Tasks not started: the code they need isn't on the main branch yet",
    happened: `${found.length === 1 ? 'A task needs' : `${String(found.length)} tasks need`} work whose pull request hasn't merged; the details say which.`,
    body: `${found.map((f) => `- ${f.task.title} needs ${f.dep.title}: ${f.reason}`).join('\n')}\n\n${found.map(unmergedNextStep).join('\n')}`,
    ofTheseTasks: true,
  }),
  /** A pulled copy that could no longer be one when its turn came: nothing runs until the builder starts it. */
  leftInFolder: (reason: string): CardText => ({
    cause: StartRefusalCause.LeftInFolder,
    title: 'Auto-start stopped: this task can no longer run in a separate copy',
    happened:
      "It was queued for a separate copy that can't be made now, so starting it runs it in the project's folder.",
    body: `It can no longer be a separate copy: ${reason}\n\nStart runs it in Your folder. Or fix the cause and set it back to a separate copy.`,
    ofTheseTasks: true,
  }),
  notStarted: (error: unknown): CardText => ({
    cause: StartRefusalCause.Error,
    title: 'Task not started: something went wrong',
    happened:
      "10db hit an error while setting up the task's branch, and nothing was pushed; the error is below.",
    body: `${detailOf(error)}\n\nNothing was pushed. Fix the cause, then start again.`,
  }),
  notJoined: (batch: BatchDto, error: unknown): CardText => ({
    cause: StartRefusalCause.NotJoined,
    title: "Task not started: it couldn't join the open work",
    happened: "10db couldn't add it to work that is already open; the reason is below.",
    body: `${detailOf(error)}\n\nStart the task again once "${batch.title}" is open for more tasks, or after it ships.`,
    detail: { batchId: batch.id },
  }),
  joinInterrupted: (batch: BatchDto): CardText => ({
    cause: StartRefusalCause.JoinInterrupted,
    title: 'Tasks not started: 10db stopped first',
    happened: '10db shut down before these tasks were added.',
    body: '10db shut down before these tasks were added. Start them again.',
    detail: { batchId: batch.id },
  }),
  cutInterrupted: (batch: BatchDto): CardText => ({
    cause: StartRefusalCause.CutInterrupted,
    title: 'Tasks not started: 10db stopped while setting up their copy',
    happened: '10db shut down while it was cutting their branch; nothing was pushed.',
    body: 'Nothing was pushed, and its tasks did not start. Start them again.',
    detail: { batchId: batch.id },
  }),
};

/** What delivery tells the builder about a batch's worktree. */
export const worktreeCards = {
  pathExists: (batch: BatchDto, path: string): CardText => ({
    cause: StartRefusalCause.PathExists,
    title: 'Task not started: its working folder already exists',
    happened: `10db found a folder at ${lastParts(path)} where it wanted to make the task's copy.`,
    body: `10db makes the worktree for "${batch.title}" at a path nothing holds yet, and never writes into a directory it didn't make. Move or remove ${path}, then start again.`,
  }),
  seedFailed: (batch: BatchDto, error: unknown): CardText => ({
    cause: StartRefusalCause.SeedFailed,
    title: "Task not started: 10db couldn't set up its copy",
    happened:
      "10db couldn't copy the project's ignored folders into the task's new copy; the error is below.",
    body: `10db couldn't set up the copy for "${batch.title}".\n\n${detailOf(error)}\n\n10db copies the checkout's ignored directories named in the project's worktree seed (node_modules unless you changed it) into each new worktree, and one entry could not be read or written. The worktree and its branch were removed. Fix the entry's permissions, or take its directory out of the seed, then start again.`,
  }),
  installFailed: (
    batch: BatchDto,
    failure: Extract<DependencyRefresh, { readonly kind: 'failed' }>,
  ): CardText => ({
    cause: StartRefusalCause.InstallFailed,
    title: 'Task not started: installing its packages failed',
    happened: `The install in the task's new copy ${failure.timedOut ? 'timed out' : 'failed'}; the log is below.`,
    body: `10db couldn't install the dependencies for "${batch.title}". ${failure.timedOut ? 'The install timed out.' : `The install exited with ${String(failure.exitCode)}.`} Its output ended:\n\n${lastLines(failure.tail, CARD_OUTPUT_LINES)}\n\n10db runs ${INSTALL_SUMMARY} in the gate's sandbox, which reaches only the hosts the project allows: for a blocked connection (a 403 or a tunnel error), allow the package registry's host in the project's network settings. Full log: ${failure.logPath}. The worktree was removed. Fix the cause, then try again.`,
  }),
  missing: (batch: BatchDto, path: string, outcome: 'waits' | 'failed'): Card => {
    const branch = batch.branch ?? '(not cut)';
    const detail = { batchId: batch.id };
    switch (outcome) {
      case 'waits':
        return {
          tier: CardTier.Ask,
          urgency: Urgency.High,
          closesWhen: BY_ANSWER,
          decision: decidedByBuilder(BuilderOwns.OutOfMoves),
          brief: askBrief(
            `10db can't find the folder ${lastParts(path)} that this work runs in, so it can't start.`,
            "Giving up work is your call, so 10db doesn't drop it for you.",
            'The work keeps waiting. Restarting 10db marks it failed, and Try Again can then make its folder again.',
          ),
          title: 'The folder this work runs in is missing',
          body: `The task's copy at ${path} is missing, so nothing in this work starts. Press Drop This Work, or restart 10db, which marks the work failed so Try Again can make the copy again from ${branch}.`,
          foldKey: `worktree-missing:${batch.id}`,
          ...worktreeOffer({ kind: 'abandon', batchId: batch.id }, detail),
        };
      case 'failed':
        return {
          tier: CardTier.Ask,
          urgency: Urgency.High,
          closesWhen: BY_ANSWER,
          decision: decidedByBuilder(BuilderOwns.OutOfMoves),
          brief: askBrief(
            `10db restarted and found no folder at ${lastParts(path)}, so this work stopped.`,
            'Whether to make the folder again or give the work up is your call.',
            'The work stays stopped.',
          ),
          title: 'The folder this work ran in is gone',
          body: `10db restarted and found no task copy at ${path}, so nothing here runs. Try Again makes it again from ${branch}; Drop This Work drops the work.`,
          ...worktreeOffer({ kind: 'batch', batchId: batch.id }, detail),
        };
    }
  },
  /** `main` is the project's main folder, where the removal command runs. */
  keptDirty: (
    batch: BatchDto,
    main: string,
    path: string,
    paths: readonly string[],
    ignored: readonly string[],
  ): Card => ({
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: { by: 'withdrawn', when: "the batch's worktree is removed (worktree-cleanup)" },
    decision: decidedByBuilder(BuilderOwns.OneWayDoor),
    brief: askBrief(
      `${String(paths.length)} ${paths.length === 1 ? 'file' : 'files'} in the given-up task's copy ${paths.length === 1 ? 'has' : 'have'} changes that were never committed.`,
      "Deleting uncommitted work can't be undone, so only you can say it isn't needed.",
      'The copy stays where it is, and so does its branch.',
      ['Kept the copy instead of deleting it.'],
    ),
    title: "A given-up task's copy holds uncommitted changes",
    body: `10db never throws away uncommitted work, so it kept the task's copy at ${path} with these changes:\n${listPaths(paths)}${alsoIgnored(ignored)}\n\nCopy what you need, then remove the copy here, or remove it yourself with ${worktreeRemovalCommand(main, path)}.`,
    foldKey: keptWorktreeKey.batchChanges(batch.id),
    ...worktreeOffer(
      { kind: 'kept', batchId: batch.id },
      { batchId: batch.id, ...lossBlock(path, paths, ignored) },
    ),
  }),
  /**
   * `paths` is null when 10db won't read the copy's git dir, so it may hold anything. `main` is the
   * project's main folder, where the removal command runs.
   */
  keptIgnored: (
    batch: BatchDto,
    main: string,
    path: string,
    paths: readonly string[] | null,
  ): Card => ({
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: { by: 'withdrawn', when: "the batch's worktree is removed (worktree-cleanup)" },
    decision: decidedByBuilder(BuilderOwns.OneWayDoor),
    brief: askBrief(
      paths === null
        ? "The work is finished, but 10db couldn't read its folder, so it may hold files you need."
        : `The work is finished, but its folder holds ${String(paths.length)} git-ignored ${paths.length === 1 ? 'file' : 'files'} 10db did not put there.`,
      "Deleting files that aren't in git can't be undone, so only you can say they aren't needed.",
      'The copy stays where it is, and so does its branch.',
      ['Kept the copy instead of deleting it.'],
    ),
    title:
      paths === null
        ? "A finished task's copy can't be read, so 10db kept it"
        : 'A finished task copy holds ignored files of yours',
    body: `${
      paths === null
        ? `The work is finished, but 10db couldn't read its copy at ${path}, so it may hold files you need, and kept it.`
        : `The work is finished, but its copy at ${path} holds git-ignored files 10db didn't put there, such as a hand-made .env, so 10db kept it:\n${listPaths(paths)}`
    }\n\nCopy what you need, then remove the copy here, or remove it yourself with ${worktreeRemovalCommand(main, path)}.${
      batch.branch === null
        ? ''
        : ` Its branch ${batch.branch} is checked out there, so 10db leaves the branch too until the copy is gone.`
    }`,
    foldKey: keptWorktreeKey.batchIgnored(batch.id),
    ...worktreeOffer(
      { kind: 'kept', batchId: batch.id },
      { batchId: batch.id, ...lossBlock(path, [], paths ?? []) },
    ),
  }),
  /**
   * `paths` is null when git couldn't read the copy, which counts as changed. `main` is the
   * project's main folder, where the removal command runs.
   */
  orphanKept: (
    main: string,
    path: string,
    paths: readonly string[] | null,
    ignored: readonly string[],
  ): Card => ({
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: { by: 'withdrawn', when: 'the orphan worktree is removed (worktree-sweep)' },
    decision: decidedByBuilder(BuilderOwns.OneWayDoor),
    brief: askBrief(
      paths === null
        ? `Nothing uses the task copy ${lastParts(path)} any more, but 10db couldn't read it.`
        : `Nothing uses the task copy ${lastParts(path)} any more, but ${String(paths.length)} ${paths.length === 1 ? 'file' : 'files'} in it ${paths.length === 1 ? 'has' : 'have'} uncommitted changes.`,
      "Deleting uncommitted work can't be undone, so only you can say it isn't needed.",
      'The copy stays where it is.',
      ['Kept the copy instead of deleting it.'],
    ),
    title:
      paths === null
        ? "A task copy nothing uses can't be read"
        : 'A task copy nothing uses holds uncommitted changes',
    body: `Nothing uses the task copy at ${path} any more, but ${
      paths === null
        ? "10db couldn't read it, so it may hold uncommitted work"
        : `it holds uncommitted changes:\n${listPaths(paths)}${alsoIgnored(ignored)}`
    }\n\n10db never throws away uncommitted work. Copy what you need, then remove the copy here, or remove it yourself with ${worktreeRemovalCommand(main, path)}.`,
    foldKey: keptWorktreeKey.orphanChanges(path),
    ...worktreeOffer(
      { kind: 'orphan', path },
      { ...NO_PUSH, ...lossBlock(path, paths ?? [], ignored) },
    ),
  }),
  /** `main` is the project's main folder, where the removal command runs. */
  orphanIgnored: (main: string, path: string, paths: readonly string[]): Card => ({
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: { by: 'withdrawn', when: 'the orphan worktree is removed (worktree-sweep)' },
    decision: decidedByBuilder(BuilderOwns.OneWayDoor),
    brief: askBrief(
      `Nothing uses the task copy ${lastParts(path)} any more, but it holds ${String(paths.length)} git-ignored ${paths.length === 1 ? 'file' : 'files'} 10db did not put there.`,
      "Deleting files that aren't in git can't be undone, so only you can say they aren't needed.",
      'The copy stays where it is.',
      ['Kept the copy instead of deleting it.'],
    ),
    title: 'A task copy nothing uses holds ignored files of yours',
    body: `Nothing uses the task copy at ${path} any more, but it holds git-ignored files 10db didn't put there, such as a hand-made .env:\n${listPaths(paths)}\n\nCopy what you need, then remove the copy here, or remove it yourself with ${worktreeRemovalCommand(main, path)}.`,
    foldKey: keptWorktreeKey.orphanIgnored(path),
    ...worktreeOffer({ kind: 'orphan', path }, { ...NO_PUSH, ...lossBlock(path, [], paths) }),
  }),
  leftBehind: (batch: BatchDto, path: string): Card => ({
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.OneWayDoor),
    brief: askBrief(
      `${lastParts(path)} sits where 10db keeps task copies, but git doesn't list it as one, so 10db left it alone.`,
      "10db never deletes a folder it didn't make, so only you can say whether it goes.",
      'The folder stays where it is.',
    ),
    title: "10db left a folder it doesn't recognise in place",
    body: `The folder ${path} sits in the folder 10db keeps this work's copy in, but git doesn't list it as a task copy, so 10db didn't remove it and no longer treats it as that work's. Look inside first. Deleting it removes everything in it; Keep leaves it for you.`,
    foldKey: keptWorktreeKey.stray(path),
    ...worktreeOffer({ kind: 'stray', path }, { batchId: batch.id, ...lossBlock(path) }),
  }),
  /** 10db could not carry out a removal the builder asked for: the same offer again. */
  removeFailed: (
    offer: Extract<WorktreeOffer, { kind: 'kept' | 'orphan' | 'stray' }>,
    path: string,
    error: unknown,
  ): Card => ({
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.OneWayDoor),
    brief: askBrief(
      `10db could not remove ${lastParts(path)}, so it is still there; the error is below.`,
      "Removing it can't be undone, so trying again or leaving it is your call.",
      'The folder stays where it is.',
    ),
    title: 'A folder you asked 10db to remove is still there',
    body: `${detailOf(error)}\n\nNothing was removed that the error doesn't name. Answer again once that is fixed, or keep ${path}.`,
    foldKey: keptWorktreeKey.removeFailed(path),
    refresh: true,
    ...worktreeOffer(offer, {
      ...('batchId' in offer ? { batchId: offer.batchId } : {}),
      ...lossBlock(path),
    }),
  }),
  /** A removal answer on an orphan's card found the path no longer an orphan, so 10db left it. */
  orphanNotRemoved: (path: string, why: string): DeliveryNotice => ({
    tier: CardTier.Notice,
    taskId: null,
    key: keptWorktreeKey.removeFailed(path),
    tone: 'warning',
    line: `10db removed nothing at ${lastParts(path)}`,
    body: `You asked 10db to remove ${path}, but it checked again and ${why}, so it is no longer a task copy nothing uses. Nothing was removed.`,
  }),
  inTheWay: (batch: BatchDto, path: string, reason: string): Card => ({
    tier: CardTier.Ask,
    urgency: Urgency.High,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.OutOfMoves),
    brief: askBrief(
      `10db won't delete what is at ${lastParts(path)}, which it needs to make the task's copy again.`,
      "10db never deletes what it didn't make, so only you can clear the way or give the work up.",
      'The work stays stopped.',
    ),
    title: "10db can't make the task's copy again: a folder is in the way",
    body: `10db makes the task's copy whole on ${batch.branch ?? '(not cut)'} before trying again, and won't remove what is at ${path}: ${reason}. Look inside; if nothing there is needed, delete it, then press Try Again (Drop This Work drops the work).`,
    foldKey: `worktree-in-the-way:${batch.id}`,
    ...worktreeOffer(
      { kind: 'batch', batchId: batch.id },
      { batchId: batch.id },
      'First look inside the folder and delete it if nothing there is needed.',
    ),
  }),
  notReopened: (batch: BatchDto, error: unknown): Card => ({
    tier: CardTier.Ask,
    urgency: Urgency.High,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.OutOfMoves),
    brief: askBrief(
      "10db couldn't make the task's copy whole again before reopening the work; the error is below.",
      'Only you can fix what stopped it, or give the work up.',
      'The work stays stopped.',
    ),
    title: "The work didn't reopen: its folder couldn't be made again",
    body: `${detailOf(error)}\n\n10db makes the task's copy whole on ${batch.branch ?? '(not cut)'} before the work reopens, and couldn't. Fix the cause, then press Try Again (Drop This Work drops the work).`,
    ...worktreeOffer(
      { kind: 'batch', batchId: batch.id },
      { batchId: batch.id },
      'First fix the cause named in Details.',
    ),
  }),
  notWhole: (
    batch: BatchDto,
    path: string,
    found: string | null,
    paths: readonly string[],
  ): Card => {
    const branch = batch.branch ?? '(not cut)';
    return {
      tier: CardTier.Ask,
      urgency: Urgency.High,
      closesWhen: BY_ANSWER,
      decision: decidedByBuilder(BuilderOwns.YourHands),
      brief: askBrief(
        `The task's copy is off its branch and has ${String(paths.length)} uncommitted ${paths.length === 1 ? 'file' : 'files'}, so 10db won't touch it.`,
        "10db won't throw away changes, so only you can commit or discard them, or give the work up.",
        'The work stays stopped.',
      ),
      title: "10db didn't try again: the task's copy has uncommitted changes",
      body: `The task's copy at ${path} is on ${found ?? 'a detached HEAD'}. 10db makes it whole on ${branch} before trying again and won't throw away changes. Commit or discard these in ${path}, or run git switch ${shellWord(branch)} there, then press Try Again (Drop This Work drops the work):\n${listPaths(paths)}`,
      ...worktreeOffer(
        { kind: 'batch', batchId: batch.id },
        { batchId: batch.id },
        'First commit or discard the changes, or switch the copy back to its branch.',
      ),
    };
  },
};

/**
 * The fold keys of the cards an earlier build raised for a batch's conflict with its base and for files
 * in its way. Now a notice on the batch's tasks shows both (`notices.ts`); the keys stay so that the
 * removal of the batch's worktree can still close a card such a build left open.
 */
export const baseConflictKey = (batchId: BatchId): string => `base-conflict:${batchId}`;
export const baseKeptKey = (batchId: BatchId): string => `base-kept:${batchId}`;

/**
 * The fold keys of the cards an earlier build raised for a pull request that waits to be merged by hand:
 * the project's repository doesn't allow auto-merge, and GitHub refused it for one batch. The batch's
 * `pull-request-merge` notice says both now; a ship that writes or clears it closes such a card.
 */
export const autoMergeOffKey = (projectId: ProjectId): string => `auto-merge-off:${projectId}`;
export const autoMergeRefusedKey = (batchId: BatchId): string => `auto-merge-refused:${batchId}`;

/** The fold key of a batch's lost-unreadable card, which a gate that finds the migrations carried withdraws. */
export const baseRegenerateKey = (batchId: BatchId): string => `base-regenerate:${batchId}`;

/** The answer of a card about a lost-migrations notice whose list could not be read. */
export const LostChoice = { Clear: 'Clear the notice' } as const;
export type LostChoice = (typeof LostChoice)[keyof typeof LostChoice];

/** The `detail` key of such a card; it holds the batch id (`createLostMigrationsAnswers`). */
export const LOST_MIGRATIONS_DETAIL = 'lostMigrations';

/**
 * What a card carries to let the builder end a lost-migrations notice with no readable list. The
 * list is the only thing a gate checks the journal against, so with it gone nothing but the builder
 * can say the migrations are back: the answer is the builder's word that they are.
 */
export function lostMigrationsOffer(batch: BatchDto): Pick<Card, 'options' | 'detail'> {
  return {
    options: [
      {
        label: LostChoice.Clear,
        description:
          "Removes the notice, so the checks and shipping no longer stop on it. First check that this work's journal holds every migration the merge lost.",
      },
    ],
    detail: { batchId: batch.id, [LOST_MIGRATIONS_DETAIL]: { batchId: batch.id } },
  };
}

/** What the builder checks before answering `LostChoice.Clear`, in words. */
export const CHECK_THE_JOURNAL =
  "To check: list the migrations this work added (`git diff --name-only <base>...<branch>` on the package's drizzle directory, and the commits the notice names), and confirm each one's name is in the journal at the branch's HEAD, under a number after the base's, with its SQL intact. A migration still missing is re-created on the branch (generate --name <name>, or --custom --name <name> with the SQL copied back byte for byte) before the notice is cleared.";

/** What delivery asks of the builder about a worktree batch's lost migrations. */
export const baseCards = {
  /**
   * The batch's lost-migrations notice has no readable list, so no gate can tell whether the journal
   * holds the migrations. It stands alone, and offers the one answer that ends it.
   */
  lostUnreadable: (batch: BatchDto, worktree: string): Card => ({
    tier: CardTier.Ask,
    urgency: Urgency.High,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.OneWayDoor),
    brief: askBrief(
      "A merge into this work's branch lost some of its migrations, and the list of which ones can no longer be read.",
      'Only you can check the journal by hand: 10db never reads an unreadable list as all carried.',
      'The checks and shipping stay stopped on this work until you clear the notice or give the work up.',
    ),
    title: "Migrations a merge lost can't be listed, so shipping stops",
    body: `A merge of ${batch.baseBranch} lost migrations of this work's, and the list of them could not be read from its lost-migrations notice. 10db cannot tell whether the journal holds them, so no check passes and nothing ships while the notice stands, and 10db never reads an unreadable list as all carried.\n\n${CHECK_THE_JOURNAL}\n\nThe task's copy is ${worktree}. Once the journal holds them all, clear the notice here: the next checks then run, and trying a failed ship again can pass. Giving up the work also ends it.`,
    foldKey: baseRegenerateKey(batch.id),
    refresh: true,
    ...lostMigrationsOffer(batch),
  }),
};

/** The answers of a refused start's card, which the daemon acts on (`createStartCardAnswers`). */
export const StartChoice = { Retry: 'Retry start', Cancel: 'Cancel task' } as const;
export type StartChoice = (typeof StartChoice)[keyof typeof StartChoice];

/** The `detail` key of a refused start's card: what Retry start asks the starter to do again. */
export const START_REFUSED_DETAIL = 'startRefused';

/**
 * The `detail` key, true, of a refused start's card whose cause is in its tasks alone
 * (`CardText.ofTheseTasks`): another task of the project would start.
 */
export const START_REFUSED_OF_THESE_TASKS = 'refusedOfTheseTasks';

/** What a start was asked to do, kept on the card so Retry start can repeat it. */
export interface StartRequest {
  readonly title: string;
  /** The batch the tasks were to join, when they were not starting a batch of their own. */
  readonly batchId?: BatchId;
}

/** A batch title (at most 200 characters) for a repeated start of `tasks`: the first one's, and how many more. */
export function startTitle(tasks: readonly TaskDto[]): string {
  const [first, ...rest] = tasks;
  const more = rest.length > 0 ? ` and ${String(rest.length)} more` : '';
  return `${(first?.title ?? 'Tasks').slice(0, 200 - more.length)}${more}`;
}

/**
 * A refused start's card names its tasks (and the batch it tried to join), so a client can tell a
 * refused start from a join that is still on its way: a joined task gets a workstream instead.
 * The same refusal of the same tasks folds into the card still open, so starting again after a
 * failure does not stack identical cards. It offers two answers the daemon acts on: start the same
 * tasks again once what the card says is fixed, or cancel them. A `request` without a title is
 * repeated under one made from its tasks (`startTitle`). `request` is null for the tasks of a CI
 * fix batch, which a start can't repeat (the pull request's CI-stop card has the Retry): the card
 * then offers Cancel task alone.
 */
export function forTasks(
  card: CardText,
  taskIds: Iterable<TaskId>,
  request: Partial<StartRequest> | null = {},
): Card {
  const ids = [...taskIds];
  const these = ids.length > 1 ? 'these tasks' : 'this task';
  const {
    clearsItself,
    neverAsks,
    ofTheseTasks,
    cause,
    happened,
    first,
    reason: _reason,
    ...text
  } = card;
  const refused: Card = {
    ...text,
    foldKey: card.foldKey ?? startRefusedKey(ids, cause),
    refresh: true,
    brief: {
      happened: fitSentence(happened),
      yours:
        clearsItself === true
          ? 'This usually clears by itself, so 10db looks again and asks only if it does not.'
          : 'Only you can fix this on your machine, so 10db waits for you rather than guess.',
      did: [],
      ifLeft: `${ids.length > 1 ? 'The tasks stay' : 'The task stays'} unstarted until you start ${ids.length > 1 ? 'them' : 'it'} again.`,
    },
    detail: {
      ...card.detail,
      taskIds: ids,
      ...(ofTheseTasks ? { [START_REFUSED_OF_THESE_TASKS]: true } : {}),
      [START_REFUSED_DETAIL]: {
        ...(request?.title ? { title: request.title } : {}),
        ...(request?.batchId ? { batchId: request.batchId } : {}),
      },
    },
    options: [
      ...(request
        ? [
            {
              label: StartChoice.Retry,
              description:
                first === undefined
                  ? `Starts ${these} again once that is fixed.`
                  : `${first} Then ${ids.length > 1 ? 'the tasks start' : 'the task starts'}.`,
            },
          ]
        : []),
      { label: StartChoice.Cancel, description: `Takes ${these} off the project's list.` },
    ],
    tier: CardTier.Ask,
    urgency: Urgency.High,
    closesWhen:
      ids.length > 0 ? { by: 'event', when: { event: 'tasks_started', taskIds: ids } } : BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.YourHands),
  };
  // The builder pressed Start, so a refusal only they can fix reaches them at once; one that time or
  // 10db can clear is a status first.
  return clearsItself === true ? deferredAsk(refused, neverAsks !== true) : refused;
}

/**
 * A card the builder only needs to answer if its cause stands: a status in Activity now, and, when
 * `escalates`, the same card as the builder's ask, with its answers, once it has stood for
 * `STATUS_ESCALATES_AFTER_MS`. A card that is not a builder's, or has no answers to offer, is returned as
 * it was.
 */
function deferredAsk(card: Card, escalates: boolean): Card {
  if (card.decision.decider !== CardDecider.Builder || !card.options?.length) return card;
  const { options, ...rest } = card;
  return {
    ...rest,
    tier: CardTier.Status,
    decision: decidedByRule(),
    ...(escalates
      ? { escalation: { afterMs: STATUS_ESCALATES_AFTER_MS, owns: card.decision.owns, options } }
      : {}),
  };
}

/** Where a wrong-branch card comes from, which decides what it tells the builder to do. */
export type WrongBranchOutcome = 'waits' | 'failed' | 'not_joined' | 'not_shipped';

/** The spec's wrong-branch card: "checkout is on X, the batch branch is Y". */
export function wrongBranchCard(
  batch: BatchDto,
  current: string | null,
  repoPath: string,
  outcome: WrongBranchOutcome,
  /** Why the last Switch Back left the checkout where it was, when one did. */
  why?: string,
): Card {
  const on = current ?? 'a detached HEAD';
  const branch = batch.branch ?? '(not cut)';
  const where = `The project's folder is on ${on}, and the work's branch is ${branch}.`;
  const detail = { batchId: batch.id };
  const ready: CardClosesWhen = {
    by: 'event',
    when: { event: 'branch_ready', batchId: batch.id },
  };
  const reason = why === undefined ? '' : `\n\nSwitch Back did not switch it: ${why}`;
  switch (outcome) {
    case 'waits':
      // The scheduler raises this every time the work waits; one open card per branch is enough.
      return {
        tier: CardTier.Ask,
        urgency: Urgency.High,
        closesWhen: ready,
        decision: decidedByBuilder(BuilderOwns.YourHands),
        brief: askBrief(
          "The project's folder is on another branch, so no task of this work starts.",
          'The folder is yours, so 10db never switches it while you might be using it unless you say so.',
          "The work keeps waiting until the project's folder is back on its branch.",
        ),
        title: "Work is waiting: the project's folder is on another branch",
        body: `${where} Nothing here starts until the project's folder is back on its branch. Switch it back with the button, or run git switch ${shellWord(branch)} in ${repoPath}, or give up the work in a task's drawer on the Board.${reason}`,
        foldKey: `batch-branch:${batch.id}:${on}`,
        ...worktreeOffer({ kind: 'branch', batchId: batch.id }, detail),
      };
    case 'failed':
      return {
        tier: CardTier.Ask,
        urgency: Urgency.High,
        closesWhen: ready,
        decision: decidedByBuilder(BuilderOwns.YourHands),
        brief: askBrief(
          "10db restarted with the project's folder on another branch, so this work stopped.",
          'The folder is yours, so 10db never switches it while you might be using it unless you say so.',
          "The work stays stopped until the project's folder is back on its branch.",
        ),
        title: "Work stopped: the project's folder is on another branch",
        body: `${where} 10db restarted with the project's folder off the work's branch, so nothing here runs. Switch it back with the button, or run git switch ${shellWord(branch)} in ${repoPath}; 10db then goes on by itself. If it does not, press Try Again in a task's drawer on the Board; or give up the work there.${reason}`,
        foldKey: `batch-branch-failed:${batch.id}:${on}`,
        ...worktreeOffer({ kind: 'branch', batchId: batch.id }, detail),
      };
    case 'not_shipped':
      return {
        tier: CardTier.Ask,
        urgency: Urgency.High,
        closesWhen: { by: 'event', when: { event: 'batch_shipped', batchId: batch.id } },
        decision: decidedByBuilder(BuilderOwns.YourHands),
        brief: askBrief(
          "10db ships only from the work's branch, and the project's folder is on another one. Nothing was pushed.",
          'The folder is yours, so 10db never switches it while you might be using it.',
          "Nothing is shipped until the project's folder is back on the work's branch.",
        ),
        title: `${COULDNT_SHIP}: the project's folder is on another branch`,
        // A pass's batch is its pass's to retry, so nothing about it goes on by itself.
        body: `${where} 10db ships only from the work's branch, and pushed nothing. Run git switch ${shellWord(branch)} in ${repoPath}${batch.passId == null ? "; 10db then goes on by itself. If it does not, press Try Again in a task's drawer on the Board." : ", then press Try Again in a task's drawer on the Board."}`,
        foldKey: shipFailureFoldKey(batch.id),
        // Retry ship and Abandon, as every other ship failure offers.
        detail: answers(batch),
      };
    case 'not_joined':
      return {
        tier: CardTier.Ask,
        urgency: Urgency.High,
        // forTasks sets the closer
        closesWhen: BY_ANSWER,
        decision: decidedByBuilder(BuilderOwns.YourHands),
        brief: askBrief(
          "The project's folder is on another branch, so the task didn't start.",
          'The folder is yours, so 10db never switches it while you might be using it.',
          'The task stays unstarted until you start it again.',
        ),
        title: "Task not started: the project's folder is on another branch",
        body: `${where} Start the task again once the project's folder is on ${branch} (git switch ${shellWord(branch)} in ${repoPath}).`,
        detail,
      };
  }
}

export const COULDNT_SHIP = "Couldn't ship";

/** The branch a batch merges into, as a sentence names it: "main" for the usual one, else the branch's name. */
const mainWords = (batch: BatchDto): string =>
  batch.baseBranch === 'main' || batch.baseBranch === 'master' ? 'main' : batch.baseBranch;

/** "0.3 s" or "45 s" under a minute, "30 min" from one, so a short timeout never reads "0 min". */
export function duration(ms: number): string {
  if (ms >= 60_000) return `${String(Math.round(ms / 60_000))} min`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
}
/** What ran before the push, as a failed ship's card names it. */
export type ShipCheckName = 'gate' | 'pre-check';

/**
 * The fold key of the card an earlier build raised for a pull request left open because only the
 * pre-check checked it. A `pull-request-merge` notice says it now; a ship that writes the notice closes
 * such a card.
 */
export const preCheckOnlyKey = (batchId: BatchId): string => `pre-check-only:${batchId}`;

const RETRY = "Press Try Again in a task's drawer on the Board to ship again; nothing was merged.";

/** Checks that read a pull request's title, commits or labels and run no tests. */
const NO_TEST_CHECK = /^(?:pr[-_ ]?title|semantic[-_ ]?pr|commitlint|labeler|license|cla)\b/i;

/** How much of a gate's output its card reads lines from. */
const GATE_TAIL_CHARS = 6000;

/** What failed, as a sentence opens: "3 tests fail in test and lint", or the checks by name when no test is named. */
function checksFailSentence(steps: readonly GateStepFailure[]): string {
  const tests = steps.reduce((sum, s) => sum + s.tests.length, 0);
  const names = steps.map((s) => s.name);
  const last = names.pop();
  const where =
    last === undefined
      ? ''
      : ` in ${names.length === 0 ? last : `${names.join(', ')} and ${last}`}`;
  if (tests === 0) return `the checks failed${where}`;
  return `${String(tests)} test${tests === 1 ? ' fails' : 's fail'}${where}`;
}

/** What still fails after the fixes, said as one sentence that names what is known: tests, else checks. */
function stillFailSentence(steps: readonly GateStepFailure[]): string {
  const tests = steps.reduce((sum, s) => sum + s.tests.length, 0);
  const names = steps.map((s) => s.name);
  const last = names.pop();
  const list =
    last === undefined ? '' : names.length === 0 ? last : `${names.join(', ')} and ${last}`;
  const checks = `${list} check${steps.length === 1 ? '' : 's'}`;
  if (tests > 0)
    return `${String(tests)} test${tests === 1 ? ' still fails' : 's still fail'} in the ${checks}.`;
  return last === undefined
    ? 'The checks still fail.'
    : `The ${checks} still fail${steps.length === 1 ? 's' : ''}.`;
}

/** How many failing tests a gate card lists. */
const MAX_LISTED_TESTS = 5;

export const RERAN =
  "Every failing test was in a file this work didn't change and had passed in its tasks' own gates, so 10db ran the gate again by itself";

/** " in test, lint", naming the failing steps after a gate card's title; empty when the gate named none. */
export function inSteps(steps: readonly GateStepFailure[]): string {
  return steps.length === 0 ? '' : ` in ${steps.map((s) => s.name).join(', ')}`;
}

/** Up to five failing tests across the steps, as list lines, then how many more there are. */
export function testLines(steps: readonly GateStepFailure[]): string {
  const tests = steps.flatMap((s) => s.tests);
  const shown = tests
    .slice(0, MAX_LISTED_TESTS)
    .map(
      (t) =>
        `- ${t.name === null ? `${t.file} (the file failed to run)` : `${t.file} > ${t.name}`}`,
    );
  const extra = tests.length - MAX_LISTED_TESTS;
  return [...shown, ...(extra > 0 ? [`- and ${String(extra)} more`] : [])].join('\n');
}

/** Each failing step with its rerun command, its failing tests and its full log. */
function stepsText(steps: readonly GateStepFailure[]): string {
  const failed = `Failed steps:\n${steps.map((s) => `- ${s.name}${s.command === null ? '' : `: ${s.command}`}`).join('\n')}`;
  const tests = steps.some((s) => s.tests.length > 0)
    ? `\n\nFailing tests:\n${testLines(steps)}`
    : '';
  const logs = steps.flatMap((s) =>
    s.logPath === null ? [] : [`Full ${s.name} log: ${s.logPath}`],
  );
  return `${failed}${tests}${logs.length > 0 ? `\n\n${logs.join('\n')}` : ''}`;
}

/**
 * What a not-shipped card carries so the Inbox shows Retry and Abandon of its batch as buttons over the
 * ship and abandon routes (`detail.actions`). Every ship failure is one the builder answers with one of
 * the two, so none is a card to dismiss.
 */
function answers(batch: BatchDto, retryFirst?: string): Record<string, Json> {
  return {
    batchId: batch.id,
    actions: ['retry', 'abandon'],
    // What the builder does before Try Again can pass, in the order it happens; the card says it by the button.
    ...(retryFirst === undefined ? {} : { retryFirst }),
  };
}

const THEN_SHIPS = 'Then 10db checks it and ships it again.';
const filesWords = (paths: readonly string[]): string =>
  paths.length === 1
    ? `the file ${paths[0] ?? ''}`
    : `the ${String(paths.length)} files, starting with ${paths[0] ?? ''}`;

/** The batch's answers and the first failing step's log, which the desktop offers to open. */
function stepsDetail(batch: BatchDto, steps: readonly GateStepFailure[]): Record<string, Json> {
  const logPath = steps.find((s) => s.logPath !== null)?.logPath;
  return { ...answers(batch), ...(logPath ? { logPath } : {}) };
}

/** A shipping failure: the code the batch records and the card the builder reads. */
export interface ShipFailure {
  readonly failure: BatchFailure;
  readonly card: Card;
}

/**
 * The fold key of a batch's ship-failure cards: one open at a time, so a failure that repeats updates the
 * card in place, and abandoning the batch withdraws it.
 */
export const shipFailureFoldKey = (batchId: BatchId): string => `ship-failed:${batchId}`;

/**
 * A ship failure's card: it stays until the batch ships, which closes it (or the batch is abandoned,
 * which withdraws it), and it is high because the batch is stopped until the builder acts.
 */
export function shipCard(
  batch: BatchDto,
  text: Pick<Card, 'title' | 'body' | 'detail' | 'options'> &
    // The one sentence under the title, without the work's title (the row names the work), or a whole brief.
    ({ readonly happened: string } | { readonly brief: CardBrief }),
): Card {
  const { title, body, detail, options } = text;
  return {
    title,
    body,
    ...(detail === undefined ? {} : { detail }),
    ...(options === undefined ? {} : { options }),
    brief:
      'brief' in text
        ? text.brief
        : {
            happened: fitSentence(text.happened),
            yours:
              "10db won't push, try again or drop this work by itself, so what happens to it next is your call.",
            did: [],
            ifLeft: 'Stays here. Nothing is merged until you answer.',
          },
    foldKey: shipFailureFoldKey(batch.id),
    tier: CardTier.Ask,
    urgency: Urgency.High,
    closesWhen: { by: 'event', when: { event: 'batch_shipped', batchId: batch.id } },
    decision: decidedByBuilder(BuilderOwns.OutOfMoves),
    waits: true,
  };
}

/** What the dirty-checkout card says of the set-aside that left the copy dirty. */
function setAsideWords(setAside?: {
  readonly reverted: boolean;
  readonly copied?: string;
}): string {
  if (setAside === undefined) return '';
  const { reverted, copied } = setAside;
  const copies = copied === undefined ? '' : ` Its copies are in ${copied}, each one checked.`;
  if (reverted)
    return `\n\n10db put the uncommitted files it found back as the branch has them, and these changed again after that.${copies}`;
  return copied === undefined
    ? ''
    : `\n\n10db copied them to ${copied} and checked each copy, but could not put them all back as the branch has them, so it put none back.`;
}

export const shipCards = {
  /**
   * `checkout` names a worktree the changes are in; the shared checkout is not named. `setAside` says
   * what an attempt to set the files aside did, when one was made.
   */
  dirtyCheckout: (
    batch: BatchDto,
    paths: readonly string[],
    checkout?: string,
    setAside?: { readonly reverted: boolean; readonly copied?: string },
  ): ShipFailure => ({
    failure: BatchFailure.DirtyCheckout,
    card: shipCard(batch, {
      title: `${COULDNT_SHIP}: files in the project's folder have uncommitted changes`,
      happened: `10db ships only a clean branch, and ${paths.length === 1 ? 'one file has' : `${String(paths.length)} files have`} changes in the way.`,
      body: `10db ships only a clean branch. Commit these with a fix task on this work, or discard them${checkout === undefined ? '' : ` in ${checkout}`}, then try again:\n${listPaths(paths)}${setAsideWords(setAside)}\n\n${RETRY}`,
      detail: answers(batch, `Commit or set aside ${filesWords(paths)}. ${THEN_SHIPS}`),
    }),
  }),
  /**
   * 10db stopped working the batch's failing gate (`reason`): its fix tasks are used up, the same tests
   * failed again after a fix, or the gate failed twice outside the batch. The card asks Spend More
   * Attempts (up to `more` fix tasks), Change the Task or Drop It, and offers no Retry or Abandon.
   * The desktop shows those answers as Try More Fixes, Fix With a Note and Drop This Work.
   */
  outOfMoves: (
    batch: BatchDto,
    reason: OutOfMovesReason,
    steps: readonly GateStepFailure[],
    fix: GateFix,
    note: string | null,
    check: ShipCheckName,
    more: number,
  ): ShipFailure => {
    const why = ((): string => {
      switch (reason) {
        case OutOfMovesReason.Budget:
          return `${String(fix.count)} fix task${fix.count === 1 ? '' : 's'} did not make ${check === 'gate' ? 'the checks' : `the ${check}`} pass.`;
        case OutOfMovesReason.SameFailure:
          return 'The same tests failed again after the fix.';
        case OutOfMovesReason.OutsideTwice:
          return `The ${check} fails in files this work did not change, and 10db ran it twice. Try More Fixes starts a fix task anyway.`;
      }
    })();
    const logPath = steps.find((s) => s.logPath !== null)?.logPath;
    const fields = outOfMovesFields({
      kind: OutOfMovesKind.Gate,
      more,
      batchId: batch.id,
      workstreamId: null,
      outside: reason === OutOfMovesReason.OutsideTwice,
      happened: ((): string => {
        const lead = `Before shipping, ${checksFailSentence(steps)}`;
        switch (reason) {
          case OutOfMovesReason.Budget:
            return stillFailSentence(steps);
          case OutOfMovesReason.SameFailure:
            return `${lead}, and the same tests failed again after a fix.`;
          case OutOfMovesReason.OutsideTwice:
            return `${lead}, in files this work didn't change, twice.`;
        }
      })(),
    });
    return {
      failure: BatchFailure.GateFailed,
      card: shipCard(batch, {
        brief: fields.brief,
        title: ((): string => {
          switch (reason) {
            case OutOfMovesReason.Budget:
              return `Checks still fail after ${fixesOf(fix.count)}. Keep trying?`;
            case OutOfMovesReason.SameFailure:
              return 'The same tests fail after a fix. Keep trying?';
            case OutOfMovesReason.OutsideTwice:
              return "Checks fail in code this work didn't change. Try a fix?";
          }
        })(),
        body: [
          why,
          ...(note === null ? [] : [note]),
          ...(steps.length > 0 ? [stepsText(steps)] : []),
        ].join('\n\n'),
        options: fields.options,
        // No `actions`: the card's answers are its options, not the batch's Retry and Abandon.
        detail: { ...fields.detail, batchId: batch.id, ...(logPath ? { logPath } : {}) },
      }),
    };
  },
  /**
   * The gate's card where 10db files no fix (a Workbench pass's batch, which only its close ships), or
   * where the fix task could not be filed. `note` says why the gate ran without the batch's base as origin has it, when it did.
   * `steps` are the failing steps the gate named, each with its failing tests and log; with none, the
   * card quotes the gate's last output. `reran` says 10db already ran this gate a second time by itself.
   */
  gateFailed: (
    batch: BatchDto,
    gate: GateResult,
    note: string | null = null,
    steps: readonly GateStepFailure[] = [],
    reran = false,
    check: ShipCheckName = 'gate',
  ): ShipFailure => {
    const what =
      steps.length > 0
        ? stepsText(steps)
        : `The ${check} failed (exit ${String(gate.exitCode)}) and 10db couldn't read which tests.\n\nLast output:\n${lastLines(gateTailLines(gate.tail.slice(-GATE_TAIL_CHARS)), CARD_OUTPUT_LINES)}\n\nFull log: ${gate.logPath}`;
    return {
      failure: BatchFailure.GateFailed,
      card: shipCard(batch, {
        title: `${COULDNT_SHIP}: checks failed. Try again?`,
        happened: `${checksFailSentence(steps)}, and no fix task could be filed.`,
        body: `${note === null ? '' : `${note}\n\n`}${reran ? `${RERAN}, and it failed again.\n\n` : ''}${what}\n\nStart a fix task on this work (it reopens it), or ${RETRY.charAt(0).toLowerCase()}${RETRY.slice(1)}`,
        detail: stepsDetail(batch, steps),
      }),
    };
  },
  /**
   * The branch still holds git's conflict markers from 10db's merge of the base, in `paths`: the
   * shipping gate has no session to resolve them, so it didn't run. The batch records `GateFailed`,
   * the nearest code it has: the check couldn't pass, and a retry runs it once the markers are gone.
   */
  baseMarkers: (batch: BatchDto, paths: readonly string[]): ShipFailure => ({
    failure: BatchFailure.GateFailed,
    card: shipCard(batch, {
      title: `${COULDNT_SHIP}: merge conflicts are still in the branch`,
      happened: `10db merged ${mainWords(batch)} into this work and git left conflicts in ${paths.length === 1 ? 'one file' : `${String(paths.length)} files`}; no checks ran.`,
      body: `10db merged origin/${batch.baseBranch} into the branch for a task's gate and left git's conflict markers for a session to resolve. They are still in:\n${listPaths(paths)}\n\nNo gate ran and nothing was pushed. Start a fix task on this work to resolve them (it reopens it), or resolve them by hand in its worktree and commit, then press Try Again in a task's drawer on the Board to ship again.`,
      detail: answers(
        batch,
        `First resolve the conflict markers in ${filesWords(paths)}. ${THEN_SHIPS}`,
      ),
    }),
  }),
  gateTimedOut: (
    batch: BatchDto,
    timeoutMs: number,
    logPath: string,
    note: string | null = null,
    check: ShipCheckName = 'gate',
  ): ShipFailure => ({
    failure: BatchFailure.GateTimedOut,
    card: shipCard(batch, {
      title: `${COULDNT_SHIP}: the checks ran too long`,
      happened: `The checks ran past ${duration(timeoutMs)} and were stopped; nothing was pushed.`,
      body: `${note === null ? '' : `${note}\n\n`}10db stopped the ${check} and pushed nothing. Log: ${logPath}\n\n${RETRY}`,
      detail: answers(batch),
    }),
  }),
  /**
   * The base merge before the shipping gate left git's conflict markers in `paths`, and the batch's
   * last task could not be sent back to resolve them (`why`): nothing was pushed and no gate ran.
   */
  baseConflict: (batch: BatchDto, paths: readonly string[], why: string): ShipFailure => ({
    failure: BatchFailure.BaseConflict,
    card: shipCard(batch, {
      title: `${COULDNT_SHIP}: this work conflicts with the branch it merges into`,
      happened: `10db merged ${mainWords(batch)} into it and git left conflicts in ${paths.length === 1 ? 'one file' : `${String(paths.length)} files`} that no task could resolve.`,
      body: `10db merged origin/${batch.baseBranch} into the branch and git left conflict markers in:\n${listPaths(paths)}\n\nNo session could resolve them, because ${why}. No gate ran and nothing was pushed. Resolve the markers in its worktree, commit, then try again.\n\n${RETRY}`,
      detail: { batchId: batch.id },
    }),
  }),
  /**
   * `note` names the migrations a merge of the base lost and says how to re-create them. An
   * `unreadable` notice has no list a journal could satisfy, so a Retry would stop here again until
   * the builder clears the notice after checking the journal (`LostChoice.Clear`); Abandon also ends it.
   */
  migrationsLost: (
    batch: BatchDto,
    { note, unreadable }: { readonly note: string; readonly unreadable?: true },
  ): ShipFailure => ({
    failure: BatchFailure.BaseConflict,
    card: shipCard(batch, {
      title: `${COULDNT_SHIP}: a database migration was lost`,
      happened:
        unreadable === true
          ? `Merging ${mainWords(batch)} lost migrations 10db can no longer list; check them, then clear the notice.`
          : `Merging ${mainWords(batch)} into this work dropped one of its migrations; re-create it before shipping.`,
      body:
        unreadable === true
          ? `${note}\n\nNo gate ran and nothing was pushed. Trying again would stop here again until the notice is cleared.\n\n${CHECK_THE_JOURNAL}\n\nOnce the journal holds them all, answer "${LostChoice.Clear}" on this card and ${RETRY.charAt(0).toLowerCase()}${RETRY.slice(1)} Drop This Work drops the work instead.`
          : `${note}\n\nNo gate ran and nothing was pushed. Re-create the migration on its branch and commit it.\n\n${RETRY}`,
      detail:
        unreadable === true
          ? {
              ...lostMigrationsOffer(batch).detail,
              // The migrations the notice names are what Clear the Notice clears, so they are read whole.
              ...blockDetail(
                note
                  .split('\n')
                  .filter((line) => line.trim() !== '')
                  .map((text) => ({ text, note: null })),
              ),
              ...answers(batch),
            }
          : answers(batch),
      ...(unreadable === true ? { options: lostMigrationsOffer(batch).options } : {}),
    }),
  }),
  /**
   * The copy's packages still did not resolve what its lockfile names after 10db installed again
   * (`note` says which), so the shipping gate did not run: its tools could not have started, and a
   * failure would have said nothing of the batch's code. Retry installs again before the gate.
   */
  installBroken: (batch: BatchDto, note: string, noPnpm = false, noNode = false): ShipFailure => ({
    failure: BatchFailure.InstallBroken,
    card: shipCard(batch, {
      title: `${COULDNT_SHIP}: the packages in its copy are broken`,
      happened: "The copy's packages still failed to install after one more try, so no checks ran.",
      // With no trustworthy pnpm, or without the node the project pins, a Retry meets the same
      // refusal: it removes and installs nothing.
      // The daemon captures the login PATH once, at startup, so a PATH change needs a restart.
      body: `${note}\n\nNo gate ran and nothing was pushed. This is the copy's packages, not this work's code. ${noNode ? 'Install the node this project pins first (the note above names it), then press Try Again: until then it meets the same refusal and nothing changes.' : noPnpm ? "Fix pnpm on the login shell's PATH first (a real program outside the project's checkouts, not a script or a version manager's shim): until then Try Again meets the same refusal and nothing changes. If you change PATH, restart 10db so it reads the new one, then press Try Again; a program replaced in a directory already on PATH needs only Try Again." : "Try Again removes the copy's node_modules and installs again from the lockfile before the gate runs."}\n\n${RETRY}`,
      detail: answers(batch),
    }),
  }),
  pushRejected: (batch: BatchDto, detail: string): ShipFailure => ({
    failure: BatchFailure.PushRejected,
    card: shipCard(batch, {
      title: `${COULDNT_SHIP}: origin has newer commits on this branch`,
      happened: "Origin has commits this branch doesn't. Bring them in, then try again.",
      body: `${detail}\n\norigin's ${batch.branch ?? 'branch'} has commits this checkout doesn't, and 10db never force-pushes. Reconcile the branch by hand, then retry.`,
      detail: answers(batch, `Bring origin's commits into this branch first. ${THEN_SHIPS}`),
    }),
  }),
  /**
   * The remote refused the push for a repository rule or a hook (GH013, a protected branch, a
   * pre-receive hook). Nothing is known of the branch having diverged, so the card quotes the
   * remote's own words and asks for no reconcile.
   */
  pushDeclined: (batch: BatchDto, detail: string): ShipFailure => ({
    failure: BatchFailure.Network,
    card: shipCard(batch, {
      title: `${COULDNT_SHIP}: a rule on origin refused the push`,
      happened:
        'A repository rule or hook on origin declined the push; what it said is below. Nothing was pushed.',
      body: `origin said:\n${detail}\n\nA repository rule or hook on origin declined the push, whatever the branch holds. 10db pushed nothing and never force-pushes. Change the rule or hook (or its bypass list) for ${batch.branch ?? 'this branch'}, then retry.\n\n${RETRY}`,
      detail: answers(
        batch,
        `First change the rule or hook on origin that refused it. ${THEN_SHIPS}`,
      ),
    }),
  }),
  /**
   * GitHub's server failed the push (an HTTP 5xx, or a remote rejection with its own error as the
   * reason) and 10db pushed `retries` more times by itself. This says nothing of the branch having
   * diverged: it never learned of a divergence.
   */
  pushServerError: (batch: BatchDto, detail: string, retries: number): ShipFailure => ({
    failure: BatchFailure.Network,
    card: shipCard(batch, {
      title: `${COULDNT_SHIP}: GitHub failed the push`,
      happened: `GitHub failed the push, and ${String(retries)} more tries failed too. Nothing was merged.`,
      body: `GitHub said:\n${detail}\n\nThis is an error on GitHub's side, not a sign the branch diverged. 10db pushed again ${String(retries)} times, a few seconds apart, and it failed each time. Nothing was merged.\n\n${RETRY}`,
      detail: answers(batch),
    }),
  }),
  pushTimedOut: (batch: BatchDto, timeoutMs: number): ShipFailure => ({
    failure: BatchFailure.Network,
    card: shipCard(batch, {
      title: `${COULDNT_SHIP}: the push took too long`,
      happened: `The push was still running after ${duration(timeoutMs)}, so 10db stopped it. Nothing was merged.`,
      body: `git push was still running after ${duration(timeoutMs)}, so 10db stopped it and every process it started. Check that git reaches origin from your login shell (its SSH agent or credential helper).\n\n${RETRY}`,
      detail: answers(batch),
    }),
  }),
  /** gh missing or signed out; anything else gh or the network did is `network`. */
  network: (batch: BatchDto, step: string, error: unknown): ShipFailure => {
    const gh = ghCard(COULDNT_SHIP, error, 'retry');
    return gh
      ? {
          failure: BatchFailure.GhUnavailable,
          card: shipCard(batch, {
            ...gh.text,
            detail: { ...gh.text.detail, ...answers(batch) },
          }),
        }
      : {
          failure: BatchFailure.Network,
          card: shipCard(batch, {
            title: `${COULDNT_SHIP}: a step stopped with an error`,
            happened: `${step} failed before the pull request was open, so nothing was merged; what it said is below.`,
            body: `${detailOf(error)}\n\n${RETRY}`,
            detail: answers(batch),
          }),
        };
  },
};

/**
 * GitHub's answer to turning on auto-merge for a pull request that has nothing left to wait for:
 * either "is in clean status" (checks all pass), or "Protected branch rules not configured for
 * this branch" (the base branch has no protection rules, as `next` has none).
 */
export function nothingToWaitFor(error: unknown): boolean {
  return /clean status|protected branch rules not configured/i.test(detailOf(error));
}

/** The place 10db switches a checkout back to, in words. */
function placeName(place: CheckoutPlace): string {
  return place.branch ?? `commit ${place.sha.slice(0, 12)}`;
}

function ended(batch: BatchDto): string {
  switch (batch.state) {
    case BatchState.Shipped:
      return 'shipped';
    case BatchState.Closed:
      return 'closed with nothing to push';
    case BatchState.Abandoned:
      return 'was given up';
    // Only a finished batch's checkout is switched back.
    case BatchState.Cutting:
    case BatchState.Open:
    case BatchState.Shipping:
    case BatchState.Failed:
      return 'ended';
  }
}

/**
 * Why 10db left a shared batch's checkout on the batch's branch when the batch ended, instead of
 * switching it back to where the cut found it. One per batch.
 */
function leftCard(
  batch: BatchDto,
  place: CheckoutPlace,
  card: {
    readonly title: string;
    /** One sentence that adds to the title and holds no branch name. */
    readonly happened: string;
    readonly body: string;
    /** What the builder does before the switch can work. */
    readonly first: string;
  },
  /** Offers the batch's base branch instead of the place, which is gone. */
  base?: string,
): Card {
  return {
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.YourHands),
    brief: askBrief(
      card.happened,
      "The project's folder is yours, so 10db never switches it while anything of yours is in the way.",
      "The project's folder stays on this work's branch.",
    ),
    title: fitTitle(card.title),
    body: card.body,
    foldKey: `checkout-return:${batch.id}`,
    ...worktreeOffer(
      {
        kind: 'checkout',
        batchId: batch.id,
        place: { branch: place.branch, sha: place.sha },
        ...(base === undefined ? {} : { base }),
      },
      { batchId: batch.id },
      card.first,
    ),
  };
}

/** The project as these cards name it. */
type Checkout = Pick<ProjectDto, 'name' | 'repoPath'>;

const SWITCHES_BACK = "10db couldn't switch the project's folder back:";

export const checkoutCards = {
  dirty: (
    batch: BatchDto,
    project: Checkout,
    place: CheckoutPlace,
    paths: readonly string[],
  ): Card =>
    leftCard(batch, place, {
      title: "The project's folder wasn't switched back: it has changes",
      happened: `${SWITCHES_BACK} ${String(paths.length)} ${paths.length === 1 ? 'file' : 'files'} in it ${paths.length === 1 ? 'has' : 'have'} uncommitted changes.`,
      body: `The work ${ended(batch)}. 10db switches the project's folder back to ${placeName(place)} when work ends, but only when nothing in it is uncommitted, and these files have changes:\n${listPaths(paths)}\n\nCommit, stash or discard them, then switch back here, or switch back yourself with ${checkoutSwitchCommand(project.repoPath, place)}.`,
      first: 'First commit, set aside or discard the changes.',
    }),
  ignored: (
    batch: BatchDto,
    project: Checkout,
    place: CheckoutPlace,
    paths: readonly string[],
  ): Card =>
    leftCard(batch, place, {
      title: "The project's folder wasn't switched back: ignored files in the way",
      happened: `${SWITCHES_BACK} ${String(paths.length)} git-ignored ${paths.length === 1 ? 'file' : 'files'} there would be overwritten or deleted.`,
      body: `The work ${ended(batch)}. Switching the project's folder back to ${placeName(place)} would overwrite or delete these git-ignored files, which git treats as disposable:\n${listPaths(paths)}\n\nMove what you need out of the way, then switch back here, or switch back yourself with ${checkoutSwitchCommand(project.repoPath, place)}.`,
      first: 'First move the listed files out of the way.',
    }),
  checkedOut: (batch: BatchDto, place: CheckoutPlace, path: string): Card =>
    leftCard(batch, place, {
      title: "The project's folder wasn't switched back: its branch is in use",
      happened: `${SWITCHES_BACK} the branch it was on is open in another folder.`,
      body: `The work ${ended(batch)}. 10db switches the project's folder back to ${placeName(place)} when work ends, but ${placeName(place)} is checked out at ${path}, and git checks a branch out in one folder at a time. Switch that folder to another branch or remove it, then switch back here.`,
      first: 'First switch the other folder to another branch, or remove it.',
    }),
  gone: (batch: BatchDto, project: Checkout, place: CheckoutPlace): Card =>
    leftCard(
      batch,
      place,
      {
        title: "The project's folder wasn't switched back: its branch is gone",
        happened: `${SWITCHES_BACK} the branch it was on no longer exists.`,
        body: `The work ${ended(batch)}. 10db switches the project's folder back to where it was when the work started, ${placeName(place)}, which is gone now. Switch to ${batch.baseBranch}, the branch this work merges into, here, or switch ${project.repoPath} to the branch you want yourself with git switch.`,
        first: 'Nothing to do first.',
      },
      batch.baseBranch,
    ),
  lanesRunning: (batch: BatchDto, project: Checkout, place: CheckoutPlace, lanes: number): Card =>
    leftCard(batch, place, {
      title: "The project's folder wasn't switched back: a task is running in it",
      happened: `${SWITCHES_BACK} ${String(lanes)} ${lanes === 1 ? 'task is' : 'tasks are'} still running there.`,
      body: `The work ${ended(batch)}. 10db switches branches only when no task is running in the project's folder (${project.repoPath}); tasks in separate copies don't block it. ${String(lanes)} ${lanes === 1 ? 'task is' : 'tasks are'} running in it now. Once ${lanes === 1 ? 'it finishes' : 'they finish'}, switch back here, or switch back yourself with ${checkoutSwitchCommand(project.repoPath, place)}.`,
      first: `First wait for ${lanes === 1 ? 'the task' : 'the tasks'} to finish.`,
    }),
  failed: (batch: BatchDto, project: Checkout, place: CheckoutPlace, error: unknown): Card =>
    leftCard(batch, place, {
      title: "The project's folder wasn't switched back: the switch failed",
      happened: `${SWITCHES_BACK} git refused the switch; what it said is in Details.`,
      body: `The work ${ended(batch)}. ${detailOf(error)}\n\nOnce that is fixed, switch back here, or switch back yourself with ${checkoutSwitchCommand(project.repoPath, place)}.`,
      first: 'First fix what git names in Details.',
    }),
};

/** One CI fix other pull requests wait on, as its card names it. */
export interface SharedFixOnCard {
  /** The pull request carrying the fix. */
  readonly fix: string;
  readonly checks: Set<string>;
  /** The waiting pull requests, each with whether it merges by itself. */
  readonly waiting: Map<string, boolean>;
}

/** The fold keys of a shipped pull request's cards. */
export const prCardKey = {
  checks: (batchId: BatchId): string => `pr-checks:${batchId}`,
  closed: (batchId: BatchId): string => `pr-closed:${batchId}`,
  /** Fixing the pull request's failing required checks stopped: the root batch's id. */
  ciStopped: (batchId: BatchId): string => `ci-stopped:${batchId}`,
  /** 10db could not bring the base into the conflicting pull request: the root batch's id. */
  catchUp: (batchId: BatchId): string => `pr-catch-up:${batchId}`,
  /** A required job never got a runner, and 10db's reruns for the head ran out: the root batch's id. */
  noRunner: (batchId: BatchId): string => `pr-no-runner:${batchId}`,
  /** GitHub refuses to start jobs over billing: one per GitHub owner. */
  refusedJobs: (owner: string): string => `refused-jobs:${owner}`,
  /** A check that failed and then passed on the same commit: one per check name. */
  flakyCheck: (name: string): string => `flaky-check:${name}`,
  /** A branch's own failing checks block pull requests: one per repository and branch. */
  baseRed: (repo: string, branch: string): string => `base-red:${repo}:${branch}`,
  /** Pull requests into a branch wait on a CI fix another carries: one per repository and branch. */
  sharedFix: (repo: string, branch: string): string => `shared-fix:${repo}:${branch}`,
  /** One per daemon: gh being unavailable is the same problem for every pull request. */
  ghUnavailable: 'pr-watch-gh',
} as const;

/** The batch's pull request; the cards carry it as `detail.link` so the desktop can open it. */
function prDetail(batch: BatchDto, link: string): Record<string, Json> {
  return { batchId: batch.id, prUrl: batch.prUrl, link };
}

/** The `detail` key marking the gh card, whose Check again reads the followed pull requests now. */
export const GH_CHECK_DETAIL = 'ghCheck';

/** The answer of the gh card: the watch reads every followed pull request again at once. */
export const GH_CHECK_CHOICE = 'Check again';

/** The `detail` key of the refused-jobs card; it holds the GitHub owner the card is about. */
export const REFUSED_JOBS_DETAIL = 'refusedJobsOwner';

/** The answer of the refused-jobs card: every refused run of the owner is asked for again. */
export const REFUSED_JOBS_CHOICE = 'Try Now';

/** The `detail` key of a stop card that offers Retry; it holds the root batch's id. */
export const CI_RERUN_DETAIL = 'ciRerun';

/** The answer of a stop card that reruns the failed jobs on GitHub. */
export const CI_RERUN_CHOICE = 'Retry';

/** What the fold key of every base-red card starts with. */
export const BASE_RED_KEY_PREFIX = 'local-base-red:';

/** The fold key of the one card runs held on a red base branch share: one per project and branch. */
export const baseRedKey = (projectId: ProjectId, branch: string): string =>
  `${BASE_RED_KEY_PREFIX}${projectId}:${branch}`;

/** The `detail` key of a base-red card; it holds the project and branch its answer files a fix task for. */
const BASE_RED_DETAIL = 'baseRed';

const BaseRedDetail = z.object({
  projectId: z.string(),
  branch: z.string().min(1),
  keys: z.array(z.string()),
});

/** The branch and keys a base-red card was raised for, read from its stored detail; null for any other card. */
export function baseRedDetailOf(
  detail: Readonly<Record<string, unknown>> | null,
): z.infer<typeof BaseRedDetail> | null {
  const parsed = BaseRedDetail.safeParse(detail?.[BASE_RED_DETAIL]);
  return parsed.success ? parsed.data : null;
}

/** The answer of a base-red card that files a task to fix the base branch. */
export const BASE_RED_FIX_CHOICE = 'File Fix Task';

/** The most failure keys a base-red card names. */
export const BASE_RED_CARD_KEYS = 10;

/**
 * Runs whose gate failed only on failures their base branch already has wait on it: one card per
 * project and branch, however many wait. It is the builder's to act on (a base that never moves holds the
 * runs until they do), and 10db withdraws it when no run waits on it or gates in its turn.
 */
export function localBaseRedCard(input: {
  readonly projectId: ProjectId;
  readonly branch: string;
  readonly commit: string;
  readonly keys: readonly string[];
  readonly logLink: string | null;
  readonly waiting: number;
}): Card {
  const keys = input.keys.slice(0, BASE_RED_CARD_KEYS);
  const more = input.keys.length - keys.length;
  const runs = `${String(input.waiting)} ${input.waiting === 1 ? 'task waits' : 'tasks wait'}`;
  return {
    tier: CardTier.Ask,
    urgency: Urgency.High,
    closesWhen: {
      by: 'withdrawn',
      when: 'no task waits on this branch or gates in its turn (base-red-hold)',
    },
    decision: decidedByBuilder(BuilderOwns.ProductAndTaste),
    brief: {
      happened: `${runs}: their checks fail only on failures already in the branch they merge into.`,
      yours:
        "How to fix that branch is your call, so 10db starts no fix for the waiting tasks: the failure isn't in their changes.",
      did: [
        'Held each waiting task without counting a fix attempt.',
        "Watches the branch and runs one waiting task's checks again each time it changes.",
      ],
      ifLeft:
        'The tasks wait until the branch changes; one that never does holds them until you act.',
    },
    title: 'Waiting tasks fail only on checks the branch already fails',
    body: [
      `${input.branch} at ${input.commit.slice(0, 12)} fails ${keys.join(', ')}${more > 0 ? ` and ${String(more)} more` : ''}, and the checks of each waiting task fail only on those failures.`,
      `10db starts no fix for those tasks: the failure is not in their changes. When ${input.branch} changes, one waiting task at a time runs its checks again, and the rest follow once it passes. A branch that never changes holds them until you act: File Fix Task adds a task to fix ${input.branch}.`,
      ...(input.logLink === null ? [] : [input.logLink]),
    ].join('\n\n'),
    foldKey: baseRedKey(input.projectId, input.branch),
    options: [
      {
        label: BASE_RED_FIX_CHOICE,
        description: `Adds a task that fixes the failures on ${input.branch}. The waiting tasks run their checks again once it changes.`,
      },
    ],
    detail: {
      [BASE_RED_DETAIL]: { projectId: input.projectId, branch: input.branch, keys },
      ...(input.logLink === null ? {} : { link: input.logLink }),
    },
  };
}

const fixesOf = (n: number): string => `${String(n)} ${n === 1 ? 'fix' : 'fixes'}`;

/**
 * What a stop card says of why 10db stopped fixing; `note` is the cut's reason for `no_cut`, and
 * `base` the base branch's name once 10db had merged it into the branch for the checks to run again.
 */
const CI_STOP_REASON: Record<
  CiStopped,
  (fixes: number, note: string | null, base: string | null) => string
> = {
  limit: (fixes) =>
    `10db tried ${fixesOf(fixes)} on this pull request. Automatic fixes are paused while the checks still fail.`,
  no_change: (fixes, _note, base) =>
    base === null
      ? `The last fix changed nothing, so the cause may not be in the code (a flaky check, or the base branch). 10db ran ${fixesOf(fixes)} and starts no more.`
      : `The last fix changed nothing, so 10db merged ${base} into the branch for the checks to run again, and they still fail: the cause is not an old copy of ${base}. 10db ran ${fixesOf(fixes)} and starts no more.`,
  no_log: (fixes) =>
    `10db could not read a log for the failing check (it is not a GitHub Actions job, or GitHub no longer keeps its log), so it started ${fixes === 0 ? 'no fix' : 'no more fixes'}.`,
  no_cut: (fixes, note) =>
    `10db could not set up a fix session on the pull request's branch${note === null ? '' : `: ${note}`}. It ran ${fixesOf(fixes)} and starts no more.`,
};

/** Why 10db stopped fixing a pull request's CI, in one sentence that holds nothing unbounded. */
function stopSentence(reason: CiStopped, fixes: number): string {
  switch (reason) {
    case 'limit':
      return `10db tried ${fixesOf(fixes)} and the required checks on the pull request still fail.`;
    case 'no_change':
      return 'The last fix changed nothing, so 10db stopped fixing the required checks.';
    case 'no_log':
      return "10db couldn't read a log for the failing check, so it started no more fixes.";
    case 'no_cut':
      return "10db couldn't set up a fix on the pull request's branch, so it stopped.";
  }
}

/** What stopped 10db from bringing a conflicting pull request's base into it. */
export type CatchUpStop =
  /** Both sides changed these files in ways 10db can't combine. */
  | { readonly kind: 'conflict'; readonly paths: readonly string[]; readonly reasons?: string }
  /** The base merged, and the check before shipping failed on the result (nothing was pushed). */
  | {
      readonly kind: 'gate';
      readonly name: ShipCheckName;
      readonly logPath: string | null;
      /** The files 10db settled itself in the merge (both sides' lines kept, or regenerated). */
      readonly settled?: readonly string[];
    }
  /** Something else kept the base out, or the update could not finish: `why` says what. */
  | { readonly kind: 'other'; readonly why: string }
  /**
   * 10db's own copy for an earlier fix still has the branch, so nothing was merged: `paths` conflict,
   * and `why` says why the copy is still there.
   */
  | { readonly kind: 'held'; readonly paths: readonly string[]; readonly why: string }
  /** The session 10db started to resolve the conflict did not: `why` says how it ended. */
  | { readonly kind: 'resolve'; readonly paths: readonly string[]; readonly why: string };

/** The answer a catch-up card that waited too long offers: the builder resolved it, so read the pull request now. */
const catchUpEscalation: StatusEscalation = {
  afterMs: STATUS_ESCALATES_AFTER_MS,
  owns: BuilderOwns.OutOfMoves,
  options: [
    {
      label: GH_CHECK_CHOICE,
      description: 'Read the pull request now, once you have resolved the conflict',
    },
  ],
  detail: { [GH_CHECK_DETAIL]: true },
};

/**
 * How long an outage of GitHub or of the network stands as a status before it asks the builder: gh
 * retries every round, so a short one clears itself and only a long one is worth their look.
 */
export const GH_OUTAGE_ESCALATES_AFTER_MS = 24 * 60 * 60_000;

/** The answer a gh card that waited too long offers. */
const ghEscalation: StatusEscalation = {
  afterMs: GH_OUTAGE_ESCALATES_AFTER_MS,
  owns: BuilderOwns.YourHands,
  options: [
    {
      label: GH_CHECK_CHOICE,
      description: 'Read every followed pull request now, once gh works',
    },
  ],
  detail: { [GH_CHECK_DETAIL]: true },
};

/** GitHub's words when a limit is spent: a 403 that is no refusal of the account. */
const GH_RATE_LIMITED = /rate limit|abuse/i;

/**
 * Whether gh fails because only the builder can fix it: signed out, not installed, or refused (a 403
 * that is not a spent rate limit). A network error, a timeout or a 5xx clears itself, and 10db retries.
 */
export function ghNeedsBuilder(error: unknown): boolean {
  if (!(error instanceof GhError)) return false;
  switch (error.kind) {
    case 'signed_out':
    case 'not_installed':
      return true;
    case 'failed':
      return /HTTP 40[13]\b/.test(error.message) && !GH_RATE_LIMITED.test(error.message);
    case 'timeout':
    case 'aborted':
    case 'unreachable':
      return false;
  }
}

/** The gh card as the builder's ask: raised at once, withdrawn when gh works again. */
function ghAsk(title: string, body: string): Card {
  return {
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: { by: 'withdrawn', when: 'gh works again (pr-watch)' },
    decision: decidedByBuilder(BuilderOwns.YourHands),
    brief: {
      happened:
        'gh cannot read your pull requests: it is signed out, missing or refused by GitHub.',
      yours: 'Only you can sign gh in or install it; 10db cannot do that for you.',
      did: [
        'Marked the status of shipped pull requests as unknown.',
        'Keeps checking every round and closes this card by itself when gh works.',
      ],
      ifLeft:
        "The status of shipped pull requests stays unknown here, so a merged or failing one isn't noticed.",
    },
    foldKey: prCardKey.ghUnavailable,
    refresh: true,
    title,
    body: `${body} Until then the status of shipped pull requests stays unknown here. Nothing else is affected, and 10db keeps checking until gh works.`,
    options: ghEscalation.options,
    detail: { ...OPEN_GITHUB_CARD, ...ghEscalation.detail },
  };
}

/** What the pull request watch tells the builder about a shipped pull request. */
export const prCards = {
  /**
   * 10db tried to bring the base into the pull request that conflicts with it, and couldn't. One
   * card, which names the files; it closes by itself when GitHub says the pull request merges.
   */
  catchUpStopped: (batch: BatchDto, stop: CatchUpStop): Card => {
    const prUrl = batch.prUrl ?? '(no pull request)';
    const base = batch.baseBranch;
    const resolveOnGitHub = `Resolve it on GitHub (Update branch, then Resolve conflicts), or merge ${base} into ${batch.branch ?? 'the branch'} yourself and push it. 10db merges the pull request once GitHub says it can be merged.`;
    switch (stop.kind) {
      case 'conflict':
        return {
          tier: CardTier.Status,
          urgency: Urgency.High,
          closesWhen: {
            by: 'withdrawn',
            when: 'GitHub reads the pull request as mergeable (pr-watch, ship)',
          },
          decision: decidedByRule(),
          title: `A pull request conflicts with ${targetWords(base)}`,
          body: `${prUrl}\n\n${base} changed these files in ways that conflict with this work's own changes, and 10db couldn't settle them itself:\n${listPaths(stop.paths)}${stop.reasons ? `\n\n${stop.reasons}` : ''}\n\n${resolveOnGitHub}`,
          foldKey: prCardKey.catchUp(batch.id),
          refresh: true,
          escalation: catchUpEscalation,
          detail: prDetail(batch, prUrl),
        };
      case 'resolve':
        return {
          tier: CardTier.Status,
          urgency: Urgency.High,
          closesWhen: {
            by: 'withdrawn',
            when: 'GitHub reads the pull request as mergeable (pr-watch, ship)',
          },
          decision: decidedByRule(),
          title: `A pull request conflicts with ${targetWords(base)}`,
          body: `${prUrl}\n\n${base} changed these files in ways that conflict with this work's own changes:\n${listPaths(stop.paths)}\n\nWhat 10db tried: it started a session to merge origin/${base} into ${batch.branch ?? 'the branch'}, resolve the conflicts keeping what both sides intended, run the related typecheck and tests, and push the result. It did not finish: ${stop.why}\n\n${resolveOnGitHub}`,
          foldKey: prCardKey.catchUp(batch.id),
          refresh: true,
          escalation: catchUpEscalation,
          detail: prDetail(batch, prUrl),
        };
      case 'held':
        return {
          tier: CardTier.Status,
          urgency: Urgency.High,
          closesWhen: {
            by: 'withdrawn',
            when: 'GitHub reads the pull request as mergeable (pr-watch, ship)',
          },
          decision: decidedByRule(),
          title: `A pull request conflicts with ${targetWords(base)}`,
          body: `${prUrl}\n\n${stop.paths.length === 0 ? '' : `${base} changed these files in ways that conflict with this work's own changes:\n${listPaths(stop.paths)}\n\n`}${stop.why}\n\n${resolveOnGitHub}`,
          foldKey: prCardKey.catchUp(batch.id),
          refresh: true,
          escalation: catchUpEscalation,
          detail: prDetail(batch, prUrl),
        };
      case 'gate':
        return {
          tier: CardTier.Status,
          urgency: Urgency.High,
          closesWhen: {
            by: 'withdrawn',
            when: 'GitHub reads the pull request as mergeable (pr-watch, ship)',
          },
          decision: decidedByRule(),
          title: `A pull request wasn't updated: ${stop.name === 'gate' ? 'checks' : 'the pre-check'} failed after the merge`,
          body: `${prUrl}\n\nThe pull request conflicted with ${base}. 10db merged ${base} into its branch, and ${stop.name === 'gate' ? 'the checks' : `the ${stop.name}`} failed on the result, so it pushed nothing.${stop.logPath === null ? '' : ` The log: ${stop.logPath}`}${stop.settled && stop.settled.length > 0 ? `\n\n10db settled these files itself in the merge, so look there first:\n${listPaths(stop.settled)}` : ''}\n\n${resolveOnGitHub}`,
          foldKey: prCardKey.catchUp(batch.id),
          refresh: true,
          escalation: catchUpEscalation,
          detail: prDetail(batch, prUrl),
        };
      case 'other':
        return {
          tier: CardTier.Status,
          urgency: Urgency.High,
          closesWhen: {
            by: 'withdrawn',
            when: 'GitHub reads the pull request as mergeable (pr-watch, ship)',
          },
          decision: decidedByRule(),
          title: `10db couldn't bring ${targetWords(base)} into a conflicting pull request`,
          body: `${prUrl}\n\n${stop.why}\n\n${resolveOnGitHub}`,
          foldKey: prCardKey.catchUp(batch.id),
          refresh: true,
          escalation: catchUpEscalation,
          detail: prDetail(batch, prUrl),
        };
    }
  },

  /**
   * Fixing stopped and the task is Blocked. Names each failing check with its link, and offers to
   * rerun the failed jobs of each failing Actions run on GitHub. `fixes` is how many ran; `note` is
   * the cut's reason when a fix cut was refused.
   */
  ciStopped: (
    root: BatchDto,
    reason: CiStopped,
    failing: readonly RequiredCheckJobDto[],
    fixes: number,
    note: string | null = null,
    baseBrought = false,
  ): Card => {
    const prUrl = root.prUrl ?? '(no pull request)';
    const link = failing[0]?.link ?? prUrl;
    const rerun = failing.some((job) => job.runId !== null);
    return {
      tier: CardTier.Ask,
      urgency: Urgency.High,
      closesWhen: {
        by: 'withdrawn',
        when: "the pull request's CI passes or it ends (clearCiStop)",
      },
      decision: decidedByBuilder(BuilderOwns.OutOfMoves),
      brief: askBrief(
        stopSentence(reason, fixes),
        'Whether to rerun the checks, push a fix or close the pull request is your call; 10db has stopped fixing it.',
        'The task stays Blocked on the Board until the required checks pass or the pull request merges or closes.',
      ),
      title: 'CI still fails and 10db stopped fixing it',
      body: [
        link,
        `Failing:\n${failing.map((c) => `- ${c.name}${c.link ? `: ${c.link}` : ' (no link)'}`).join('\n')}`,
        CI_STOP_REASON[reason](fixes, note, baseBrought ? root.baseBranch : null),
        `Pull request: ${prUrl}`,
        `${rerun ? 'Try Again reruns the failed jobs on GitHub. ' : ''}Or push a commit to ${root.branch ?? 'the branch'}. The task is Blocked on the Board until the required checks pass or start again, or the pull request merges or closes; 10db then closes this card.`,
      ].join('\n\n'),
      foldKey: prCardKey.ciStopped(root.id),
      ...(rerun
        ? {
            options: [
              {
                label: CI_RERUN_CHOICE,
                description:
                  'Reruns the failed jobs on GitHub. The task stays Blocked until they pass.',
              },
            ],
          }
        : {}),
      detail: { ...prDetail(root, link), [CI_RERUN_DETAIL]: { batchId: root.id } },
    };
  },
  /**
   * Fixing stopped at the limit or on an unchanged head, and the checks still failed half an hour on:
   * the out-of-moves card. It asks Spend More Attempts, Change the Task or Drop It (close the pull
   * request), and names each failing check with its link. `fixes` is how many ran.
   */
  ciOutOfMoves: (
    root: BatchDto,
    reason: CiStopped,
    failing: readonly RequiredCheckJobDto[],
    fixes: number,
    baseBrought = false,
  ): Card => {
    const prUrl = root.prUrl ?? '(no pull request)';
    const link = failing[0]?.link ?? prUrl;
    const why = CI_STOP_REASON[reason](fixes, null, baseBrought ? root.baseBranch : null);
    // A required job may only summarize a workflow. Show its failed siblings, but never
    // count them as required or let the report change which checks the watcher repairs.
    const runs = new Set(failing.flatMap((job) => (job.runId === null ? [] : [job.runId])));
    const siblings = checksOfRuns(root.pr?.failingChecks ?? [], prUrl, runs).filter(
      (check) => !failing.some((job) => job.name === check.name),
    );
    const title = `Checks still fail after ${fixesOf(fixes)}`;
    const fields = outOfMovesFields({
      kind: OutOfMovesKind.Ci,
      more: maxCiFixes,
      batchId: root.id,
      workstreamId: null,
    });
    return {
      tier: CardTier.Ask,
      urgency: Urgency.High,
      closesWhen: {
        by: 'withdrawn',
        when: "the pull request's CI passes or it ends (clearCiStop)",
      },
      decision: decidedByBuilder(BuilderOwns.OutOfMoves),
      brief: {
        ...fields.brief,
        happened: stopSentence(reason, fixes),
        did: [
          `10db tried ${fixesOf(fixes)}${baseBrought ? ' and merged the target branch in for a fresh run' : ''}.`,
        ],
        yours:
          'Whether 10db tries again, with a note or without, or the pull request closes is your call.',
        ifLeft:
          'The pull request stays open. This card clears if the checks pass or the pull request closes.',
      },
      title,
      body: [
        ...siblings.map((c) => `- ${c.name} failed in the same workflow · ${c.url ?? prUrl}`),
        ...failing.map((c) => `- Required check ${c.name} failed · ${c.link ?? prUrl}`),
        why,
        `Pull request · ${prUrl}`,
      ].join('\n\n'),
      foldKey: prCardKey.ciStopped(root.id),
      options: fields.options,
      detail: { ...prDetail(root, link), ...fields.detail },
    };
  },
  /**
   * Dropping the work asked GitHub to close the pull request, and it refused. The out-of-moves card
   * comes back beside this notice and holds the answers, so this only says why.
   */
  closeFailed: (root: BatchDto, error: unknown): DeliveryNotice => ({
    tier: CardTier.Notice,
    taskId: null,
    key: `${prCardKey.ciStopped(root.id)}:close`,
    tone: 'warning',
    line: "GitHub didn't close the pull request",
    body: `GitHub did not close it: ${detailOf(error)}\n\nPull request: ${root.prUrl ?? '(none)'}\n\nClose it on GitHub, or drop the work again from the card that came back.`,
  }),
  /**
   * GitHub keeps cancelling a required job because no hosted runner picks it up, and 10db's reruns for
   * this head are used up. `names` are the jobs, `attempts` the reruns made. One card per head.
   */
  noRunner: (root: BatchDto, names: readonly string[], attempts: number): Card => {
    const prUrl = root.prUrl ?? '(no pull request)';
    const list = names.join(', ') || 'a required job';
    return {
      tier: CardTier.Ask,
      urgency: Urgency.High,
      closesWhen: { by: 'withdrawn', when: 'a new head, a merge or a close (pr-watch)' },
      decision: decidedByBuilder(BuilderOwns.OutOfMoves),
      brief: askBrief(
        `GitHub cancelled a required job for lack of a runner, and 10db's ${String(attempts)} reruns are used up.`,
        'The cause is on GitHub, not in the code, so only you can rerun the job there or push a fresh commit.',
        'The task stays Blocked on the Board until the job runs, the pull request gets a new commit, or it ends.',
      ),
      title: 'A required job on GitHub got no runner',
      body: [
        `Pull request: ${prUrl}`,
        `GitHub cancelled the required job ${list} because no hosted runner picked it up (a runner shortage, such as capacity limits on macOS arm64 runners), not because a test failed. 10db has made ${String(attempts)} reruns for this commit and the job never got a runner, so it reruns no more. No CI fix session is started: there is nothing in the code to fix.`,
        `Rerun the job from the pull request's checks page (Re-run jobs) once runners are free, or push a commit to ${root.branch ?? 'the branch'}, which gives 10db a fresh count. 10db withdraws this card when the pull request gets a new commit, merges or closes.`,
      ].join('\n\n'),
      foldKey: prCardKey.noRunner(root.id),
      detail: prDetail(root, prUrl),
    };
  },
  /**
   * GitHub would not start jobs of `owner`'s pull requests over billing. `waiting` are their URLs,
   * `stuck` those whose run GitHub would not rerun for 10db.
   */
  refusedJobs: (owner: string, waiting: readonly string[], stuck: readonly string[]): Card => {
    const list = (urls: readonly string[]): string => urls.map((url) => `- ${url}`).join('\n');
    return {
      tier: CardTier.Ask,
      urgency: Urgency.High,
      closesWhen: { by: 'withdrawn', when: 'the refused jobs start (pr-watch)' },
      decision: decidedByBuilder(BuilderOwns.Money),
      brief: askBrief(
        "GitHub won't start checks until you fix a failed payment or a spending limit in its billing settings.",
        'Only you can change what GitHub may charge you.',
        'The pull requests wait. 10db asks again every 30 minutes and closes this card once the checks start.',
      ),
      title: fitTitle(`GitHub isn't running checks for ${owner}`),
      body: [
        `A payment to GitHub failed, or the spending limit for ${owner} is reached, so GitHub did not start the checks. Nothing is wrong with the code, and 10db starts no fix. Check Billing & plans in GitHub's settings.`,
        '10db runs the checks again every 30 minutes and closes this card once they start.',
        `Waiting:\n${list(waiting)}`,
        ...(stuck.length === 0
          ? []
          : [`GitHub won't let 10db rerun these. Press Re-run jobs on each:\n${list(stuck)}`]),
      ].join('\n\n'),
      foldKey: prCardKey.refusedJobs(owner),
      options: [
        {
          label: REFUSED_JOBS_CHOICE,
          description: 'Billing is fixed: run the checks again now, not within 30 minutes',
        },
      ],
      detail: { [REFUSED_JOBS_DETAIL]: owner },
    };
  },
  /**
   * A check passed on a rerun of the commit it failed on: nothing in the pull request to fix, so a
   * notice, not a card. Activity folds the repeats of one check within ten minutes into one row.
   */
  flakyCheck: (
    name: string,
    seen: { readonly head: string; readonly prUrl: string | null },
  ): DeliveryNotice => {
    const noTests = NO_TEST_CHECK.test(name);
    const where = `${seen.head} of ${seen.prUrl ?? 'its pull request'}`;
    return {
      tier: CardTier.Notice,
      taskId: null,
      key: prCardKey.flakyCheck(name),
      tone: 'info',
      line: noTests
        ? `${name} failed on the pull request's title or settings, then passed`
        : `Flaky check: ${name} failed, then passed on a rerun`,
      body: noTests
        ? `The required check ${name} runs no tests. It failed and then passed on a rerun of the same commit, ${where}, so the pull request's title or metadata was likely changed in between; there is no test to fix.`
        : `The required check ${name} failed and then passed on a rerun of the same commit, ${where}. A check that passes on a rerun hides a test that needs a code fix (never a retry in the test); find which test it is in the failed run's log.`,
    };
  },
  /**
   * The base branch is not green on checks that pull requests fail too: one card however many wait on
   * it. It says red only when a check failed there.
   */
  baseRed: (input: {
    readonly repo: string;
    readonly branch: string;
    readonly checks: BaseChecks;
    /** The waiting pull requests. */
    readonly waiting: readonly string[];
  }): Card => {
    const { repo, branch, checks } = input;
    const named = (state: BaseCheckState): string =>
      [...checks]
        .filter(([, found]) => found === state)
        .map(([name]) => name)
        .join(', ');
    const failing = named(BaseCheckState.Failing);
    const cancelled = named(BaseCheckState.Cancelled);
    const running = named(BaseCheckState.Checking);
    const waits = `${String(input.waiting.length)} pull request${input.waiting.length === 1 ? ' waits' : 's wait'} on it`;
    const where = branch === 'main' || branch === 'master' ? 'main' : 'their target branch';
    return {
      tier: CardTier.Status,
      urgency: Urgency.High,
      closesWhen: { by: 'withdrawn', when: 'the base passes these checks again (pr-watch)' },
      decision: decidedByRule(),
      title: fitTitle(
        failing !== ''
          ? `Checks fail on ${where}: ${waits}`
          : cancelled !== ''
            ? `Checks on ${where} were cancelled: ${waits}`
            : `Checking ${where}: ${waits}`,
      ),
      body: [
        [
          failing === '' ? '' : `${repo}'s ${branch} fails ${failing}.`,
          cancelled === ''
            ? ''
            : `On ${repo}'s ${branch}, ${cancelled} did not finish: the run was cancelled and no newer run replaced it.`,
          running === '' ? '' : `${repo}'s ${branch} is still running ${running}.`,
          'Pull requests fail the same checks.',
        ]
          .filter((line) => line !== '')
          .join(' '),
        `Waiting:\n${input.waiting.map((url) => `- ${url}`).join('\n')}`,
        [
          '10db starts no CI fix for those pull requests yet.',
          failing === ''
            ? ''
            : `If ${branch} still fails after an hour, 10db starts one fix task for ${branch}.`,
          cancelled === '' ? '' : `Run the cancelled checks on ${branch} again, or push to it.`,
          `When ${branch} passes the checks, 10db merges it into each pull request it ships itself and pushes, so their checks run again on a new head (the others have their failed jobs run again).`,
          cancelled === '' && running === ''
            ? ''
            : "A check still only cancelled or running there after an hour counts as the pull request's own, and 10db starts a fix on it.",
        ]
          .filter((line) => line !== '')
          .join(' '),
      ].join('\n\n'),
      foldKey: prCardKey.baseRed(repo, branch),
      detail: { repo, branch },
    };
  },
  /** The same check fails for one cause on several pull requests: which wait, and on which fix. */
  sharedFix: (input: {
    readonly repo: string;
    readonly branch: string;
    readonly fixes: readonly SharedFixOnCard[];
  }): Card & { readonly foldKey: string } => {
    const waiting = new Map(input.fixes.flatMap((fix) => [...fix.waiting]));
    const yours = [...waiting].filter(([, shipsItself]) => !shipsItself).map(([url]) => url);
    return {
      tier: CardTier.Status,
      urgency: Urgency.Normal,
      closesWhen: { by: 'withdrawn', when: 'no pull request waits on the fix (pr-watch)' },
      decision: decidedByRule(),
      title: `${String(waiting.size)} pull request${waiting.size === 1 ? ' waits' : 's wait'} on one shared CI fix`,
      body: [
        `In ${input.repo}, pull requests into ${input.branch} fail the same check for the same cause, so 10db fixes it once.`,
        ...input.fixes.map(
          (fix) =>
            `${[...fix.checks].join(', ')} is fixed on ${fix.fix}. Waiting for it:\n${[...fix.waiting.keys()].map((url) => `- ${url}`).join('\n')}`,
        ),
        `When the fix merges, 10db merges ${input.branch} into each waiting pull request it ships itself. If the fixing pull request closes, stops or has not merged within three hours, a waiting one fixes the failure itself.`,
        ...(yours.length === 0
          ? []
          : [
              `You merge ${yours.join(', ')}, so 10db does not push ${input.branch} to ${yours.length === 1 ? 'it' : 'them'}: use Update branch on GitHub once the fix has merged.`,
            ]),
      ].join('\n\n'),
      foldKey: prCardKey.sharedFix(input.repo, input.branch),
      detail: { repo: input.repo, branch: input.branch },
    };
  },
  /**
   * GitHub refused the rerun the stop card's Retry asked for. The stop card comes back beside this
   * notice and holds the answers, so this only says why.
   */
  rerunFailed: (root: BatchDto, error: unknown): DeliveryNotice => ({
    tier: CardTier.Notice,
    taskId: null,
    key: `${prCardKey.ciStopped(root.id)}:rerun`,
    tone: 'warning',
    line: "GitHub didn't rerun the failed CI jobs",
    body: `GitHub did not rerun the failed jobs: ${detailOf(error)}\n\nPull request: ${root.prUrl ?? '(none)'}\n\nRerun them from the pull request's checks page, or push a commit to ${root.branch ?? 'the branch'}.`,
  }),
  /** `failing` is never empty; the first check's link leads the body and is the card's link. */
  checksFailed: (batch: BatchDto, failing: readonly FailingCheckDto[]): Card => {
    const prUrl = batch.prUrl ?? '(no pull request)';
    const first = failing[0];
    const link = first?.url ?? prUrl;
    return {
      tier: CardTier.Status,
      urgency: Urgency.Normal,
      closesWhen: {
        by: 'withdrawn',
        when: 'the checks pass or the pull request merges (pr-watch)',
      },
      decision: decidedByRule(),
      title: `A pull request's checks failed: ${String(failing.length)} ${failing.length === 1 ? 'check' : 'checks'}`,
      body: [
        link,
        `Failing:\n${failing.map((c) => `- ${c.name}${c.url ? `: ${c.url}` : ' (no link)'}`).join('\n')}`,
        `Pull request: ${prUrl}`,
        `Open the link to see why it failed, then fix it on the branch ${batch.branch ?? '(none)'} and push. 10db withdraws this card when the checks pass or the pull request merges.`,
      ].join('\n\n'),
      foldKey: prCardKey.checks(batch.id),
      detail: prDetail(batch, link),
    };
  },
  /**
   * Offers to delete the branch, which stays until the builder answers, in the repository and on
   * origin: the body says the pull request can be reopened on GitHub, which needs the branch there.
   */
  closed: (batch: BatchDto): Card => {
    const prUrl = batch.prUrl ?? '(no pull request)';
    const offer = batch.branch === null ? {} : branchOffer(batch);
    const keeps =
      batch.branch === null
        ? ''
        : ` 10db keeps the branch ${batch.branch}, in your repository and on GitHub, until you answer: Delete Branch removes it from your repository, and 10db's next cleanup deletes it from GitHub; Keep leaves both.`;
    return {
      tier: CardTier.Ask,
      urgency: Urgency.Normal,
      closesWhen: BY_ANSWER,
      decision: decidedByBuilder(BuilderOwns.OneWayDoor),
      brief: askBrief(
        `The pull request was closed on GitHub without merging, so the work's tasks are Blocked on the Board.`,
        batch.branch === null
          ? 'Whether the work is still wanted is your call.'
          : "Deleting the branch can't be undone and the pull request can't be reopened without it, so only you can say it isn't wanted.",
        batch.branch === null
          ? 'The tasks stay Blocked.'
          : 'The branch stays in your repository and on GitHub, and the tasks stay Blocked.',
      ),
      title:
        batch.branch === null
          ? 'A pull request was closed without merging'
          : 'Delete the branch of a pull request closed unmerged?',
      body: `${prUrl}\n\nThe work's tasks are in Blocked on the Board, because their code is not on ${batch.baseBranch}.${keeps}\n\nAnswering this card leaves the tasks in Blocked. On the Board, reopen a task to run it again, or close it with Close Task if you don't want the work or it landed another way. To land the existing work instead, reopen the pull request on GitHub and merge it there; 10db doesn't follow a reopened pull request, so close the tasks once it merges.`,
      foldKey: prCardKey.closed(batch.id),
      ...offer,
      detail: { ...prDetail(batch, prUrl), ...offer.detail },
    };
  },
  /**
   * `batch` is the first one whose status turned unknown. The card has no `detail.link`: the desktop
   * would offer to open that one pull request, and no page there says why gh fails.
   */
  ghUnavailable: (batch: BatchDto, error: unknown): Card => ({
    ...prCards.ghUnavailableText(error),
    detail: {
      ...prCards.ghUnavailableText(error).detail,
      batchId: batch.id,
      prUrl: batch.prUrl,
      [GH_CHECK_DETAIL]: true,
    },
  }),
  /**
   * The gh card without its detail: what an open one is rewritten with when gh fails another way. Only
   * the builder can fix gh when it is signed out, refused or missing, so those ask at once; a network
   * error or a GitHub 5xx is a status that 10db keeps retrying (`ghNeedsBuilder`).
   */
  ghUnavailableText: (error: unknown): Card => {
    const until =
      'Until then the status of shipped pull requests stays unknown here. Nothing else is affected, and 10db keeps checking until gh works. If it is still down in a day this card asks you to check again.';
    const foldKey = prCardKey.ghUnavailable;
    const kind = error instanceof GhError ? error.kind : null;
    if (kind === 'signed_out')
      return ghAsk(
        'Pull request status unknown: gh is signed out',
        `10db reads your pull requests' checks and merge state with gh. ${SIGN_IN_IN_SETTINGS}`,
      );
    if (kind === 'not_installed')
      return ghAsk(
        'Pull request status unknown: gh is not installed',
        `10db reads your pull requests' checks and merge state with gh. Install the GitHub CLI (brew install gh). ${SIGN_IN_IN_SETTINGS}`,
      );
    if (ghNeedsBuilder(error))
      return ghAsk(
        'Pull request status unknown: GitHub refused gh',
        `10db reads your pull requests' checks and merge state with gh, and GitHub refused it: ${detailOf(error)}\n\n${SIGN_IN_IN_SETTINGS} Check that the account gh uses can read the repository.`,
      );
    return {
      tier: CardTier.Status,
      urgency: Urgency.Normal,
      closesWhen: { by: 'withdrawn', when: 'gh works again (pr-watch)' },
      decision: decidedByRule(),
      foldKey,
      escalation: ghEscalation,
      title: 'Pull request status unknown: gh could not reach GitHub',
      body: `gh couldn't reach GitHub: ${detailOf(error)}\n\nCheck your connection and run gh auth status in a terminal to see why. ${until}`,
    };
  },
};

/** The answers of the card that lists the `10db/` branches no task names. */
export const StrayBranchChoice = { Delete: 'Delete Them', Keep: 'Keep' } as const;
export type StrayBranchChoice = (typeof StrayBranchChoice)[keyof typeof StrayBranchChoice];

/** The `detail` key of that card: the branches it lists, which are the only ones Delete Them removes. */
export const STRAY_BRANCHES_DETAIL = 'strayBranches';

/** The fold keys of the cards about a task's local branch. */
export const branchCardKey = {
  offer: (batchId: BatchId): string => `branch-offer:${batchId}`,
  deleted: (batchId: BatchId): string => `branch-deleted:${batchId}`,
  strayDeleted: (branch: string, tip: string): string => `branch-stray-deleted:${branch}@${tip}`,
  /** One per project: the branches no batch names. */
  withoutBatch: 'branches-without-batch',
} as const;

/** What 10db tells the builder about the local branches of finished tasks. */
export const branchCards = {
  /**
   * 10db deleted an abandoned task's branch: it held no commits beyond its base, or its tip was first
   * kept at the ref `kept`; `heldBy` names the other branches or origin refs that also hold it.
   * `withWorktree` when the batch's separate copy was removed with it. The branch it says to restore
   * is outside `10db/`, where no sweep deletes it again.
   */
  abandonedBranchDeleted: (
    batch: BatchDto,
    withWorktree: boolean,
    tip: { readonly heldBy: readonly string[]; readonly kept: string | null },
  ): DeliveryNotice => {
    const branch = batch.branch ?? '(none)';
    const deleted = `deleted it${withWorktree ? " along with the task's copy" : ''}`;
    const also = tip.heldBy.length > 0 ? ` Its commits are also on ${refsNamed(tip.heldBy)}.` : '';
    return {
      tier: CardTier.Notice,
      taskId: null,
      key: branchCardKey.deleted(batch.id),
      tone: 'info',
      line: `"${batch.title}" given up: ${batch.branch ?? 'its branch'} deleted`,
      body:
        tip.kept !== null
          ? `10db kept the tip of ${branch} at ${tip.kept}, then ${deleted}.${also} To bring it back, run git branch kept/${branch} ${tip.kept}.`
          : `The branch ${branch} held no commits beyond ${batch.baseBranch}, so 10db ${deleted}. Nothing was lost.`,
    };
  },
  /**
   * 10db deleted a merged task's branch that held commits the pull request did not carry, once its
   * tip was kept at the ref `kept`.
   */
  mergedBranchDeleted: (batch: BatchDto, kept: string): DeliveryNotice => {
    const branch = batch.branch ?? '(none)';
    return {
      tier: CardTier.Notice,
      taskId: null,
      key: branchCardKey.deleted(batch.id),
      tone: 'info',
      line: `"${batch.title}" merged: ${branch} deleted`,
      body: `${branch} held commits the merged pull request did not carry, so 10db kept its tip at ${kept}, then deleted it. To bring it back, run git branch kept/${branch} ${kept}.`,
    };
  },
  /**
   * 10db deleted a `10db/` branch no task names because its tip commit is on `heldBy`: another
   * branch or origin.
   */
  strayBranchDeleted: (branch: string, tip: string, heldBy: readonly string[]): DeliveryNotice => ({
    tier: CardTier.Notice,
    taskId: null,
    key: branchCardKey.strayDeleted(branch, tip),
    tone: 'info',
    line: `${branch} deleted: its tip ${tip.slice(0, SHORT_SHA)} is on ${refsNamed(heldBy)}`,
    body: `${branch} had no task, and its tip ${tip.slice(0, SHORT_SHA)} (so every commit on it) is also on ${refsNamed(heldBy)}, so 10db deleted it. Nothing was lost.`,
  }),
  /** A Delete Branch answer git can't carry out while the branch is checked out. */
  checkedOut: (batch: BatchDto, path: string): Card => ({
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.OneWayDoor),
    brief: {
      happened: 'The branch was not deleted, because git has it checked out in another folder.',
      yours:
        'Only you can switch that folder to another branch, and deleting the branch cannot be undone.',
      did: ['Tried to delete the branch, and git refused.'],
      ifLeft: 'Stays here. The branch stays too, and nothing is deleted.',
    },
    title: "A branch wasn't deleted: git has it checked out",
    body: `${batch.branch ?? 'The branch'} is checked out in ${path}, and git won't delete a branch that is in use. Switch ${path} to another branch, then answer again.`,
    foldKey: branchCardKey.offer(batch.id),
    ...branchOffer(batch),
  }),
  /**
   * `held` is never empty: each entry is a branch with the commits found on no other branch and not
   * on origin, which the sweep keeps asking about (a branch with none is deleted, not listed).
   * 10db never deletes these by itself: nothing records that it made them. Delete Them deletes
   * exactly the listed ones, after the builder's answer; `checkedOut` names listed branches an
   * earlier answer could not delete because git has them checked out.
   */
  withoutBatch: (
    held: readonly { readonly branch: string; readonly commits: readonly CardCommit[] }[],
    checkedOut: readonly { readonly branch: string; readonly path: string }[] = [],
  ): Card => ({
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: { by: 'withdrawn', when: 'no branch under 10db/ lacks a task (branch-sweep)' },
    decision: decidedByBuilder(BuilderOwns.OneWayDoor),
    brief: {
      happened: `${String(held.length)} local branch${held.length === 1 ? '' : 'es'} under 10db/ ${held.length === 1 ? 'has' : 'have'} no task and hold${held.length === 1 ? 's' : ''} commits found nowhere else.`,
      yours:
        'Nothing records that 10db made these branches and deleting them cannot be undone, so only you can say whether the work is wanted.',
      did: ['Checked every other branch and origin: none of them has these commits.'],
      ifLeft: 'Stays here. The branches stay too, and nothing is deleted.',
    },
    title: `Delete ${String(held.length)} local branch${held.length === 1 ? '' : 'es'} no task owns?`,
    body: `10db has no task for these local branches, and each holds commits found on no other branch and not on origin, so it can't tell whether they are yours and leaves them alone:\n${held
      .map(
        ({ branch, commits }) =>
          `- ${branch} (${commitsOf(commits.length)})\n${listCommits(commits)
            .split('\n')
            .map((line) => `  ${line}`)
            .join('\n')}`,
      )
      .join(
        '\n',
      )}\n\nDelete Them removes exactly these branches from your repository, so those commits are gone. Keep leaves them.${
      checkedOut.length === 0
        ? ''
        : `\n\nThese were not deleted, because git has them checked out:\n${checkedOut.map((c) => `- ${c.branch} (in ${c.path})`).join('\n')}`
    }`,
    foldKey: branchCardKey.withoutBatch,
    refresh: true,
    options: [
      {
        label: StrayBranchChoice.Delete,
        description: `Deletes the ${String(held.length)} listed branch${held.length === 1 ? '' : 'es'} from your repository. Their commits are gone.`,
        undo: 'no',
      },
      {
        label: StrayBranchChoice.Keep,
        description: 'Leaves the branches in your repository.',
        undo: 'yes',
      },
    ],
    detail: {
      [STRAY_BRANCHES_DETAIL]: held.map((entry) => entry.branch),
      // Delete Them deletes exactly these, so each is read whole above the answers.
      ...blockDetail(
        held.map(({ branch, commits }) => ({ text: branch, note: commitsOf(commits.length) })),
      ),
    },
  }),
};

/**
 * The tasks a stopped Ship without it meant to leave out, the failed run it was answered on, and the
 * revert commit an earlier answer left on the branch, if one did. `titles` is what this answer tried
 * and `covers` the runs that revert undid: a task named in `titles` may still have its commits on the
 * branch, so only `covers` says whose commits are gone.
 */
export interface LeftOutAttempt {
  readonly workstreamId: WorkstreamId;
  readonly titles: readonly string[];
  readonly revert?: string | null;
  readonly covers?: readonly WorkstreamId[];
}

/**
 * The `detail` key of a revert-kept card that waits for a ship to end and offers no answer: the
 * attempt it was raised for, so the card can offer Ship without it if the ship fails.
 */
export const LEFT_OUT_KEPT_DETAIL = 'leftOutKept';

/** What `LEFT_OUT_KEPT_DETAIL` holds. */
export const LeftOutKept = z.object({
  workstreamId: WorkstreamId,
  titles: z.array(z.string()),
  revert: z.string().min(1),
  // A card raised before this field existed still parses.
  covers: z.array(WorkstreamId).default([]),
  why: z.string(),
});
export type LeftOutKept = z.infer<typeof LeftOutKept>;

/**
 * The detail key of a left-out card that holds the batch for the builder: a revert that conflicted, would bring
 * markers back, met uncommitted changes, or stopped after it was made. No automatic leave-out is tried again
 * while one is open.
 */
export const LEFT_OUT_HELD_DETAIL = 'leftOutHeld';

/** The fold key of a batch's left-out cards: one open at a time. */
export const leftOutFoldKey = (batchId: BatchId): string => `left-out:${batchId}`;

/**
 * What every card of a stopped revert shares: it folds per batch, goes when the batch ships, and
 * offers the failed task's own choices, so Ship without it can be answered again here. The first
 * answer closed the failed card, and Ship anyway from the drawer reverts nothing. A revert already on
 * the branch stays in the card's detail, because each stopped answer folds over the card before it.
 */
function leftOutCard(
  batch: BatchDto,
  attempt: LeftOutAttempt,
  card: Pick<Card, 'title' | 'body'> & {
    /** One sentence that adds to the title and holds no task's title. */
    readonly happened: string;
  },
  holds = false,
): Card {
  const fields = batchCardFields(
    { id: attempt.workstreamId, batchId: batch.id },
    attempt.revert,
    attempt.covers,
  );
  const { happened, ...text } = card;
  return {
    ...text,
    brief: askBrief(
      happened,
      'Whether to ship without the failed task, or fix it first, is your call.',
      'Stays here. Nothing ships until you answer.',
    ),
    foldKey: leftOutFoldKey(batch.id),
    refresh: true,
    tier: CardTier.Ask,
    urgency: Urgency.High,
    closesWhen: { by: 'event', when: { event: 'batch_shipped', batchId: batch.id } },
    decision: decidedByBuilder(BuilderOwns.OutOfMoves),
    ...(fields === null
      ? {}
      : {
          options: fields.options,
          detail: holds ? { ...fields.detail, [LEFT_OUT_HELD_DETAIL]: true } : fields.detail,
        }),
  };
}

/**
 * A left-out card with nothing to answer: it says what the revert left, and the batch's own ship or
 * the builder's drawer does the rest. A card that later becomes answerable is raised again over it
 * (`settleLeftOutCards`).
 */
function leftOutStatus(
  batch: BatchDto,
  card: Pick<Card, 'title' | 'body' | 'detail'>,
  closesWhen: CardClosesWhen,
): Card {
  return {
    ...card,
    foldKey: leftOutFoldKey(batch.id),
    refresh: true,
    tier: CardTier.Status,
    urgency: Urgency.Normal,
    closesWhen,
    decision: decidedByRule(),
  };
}

const leftOutNames = (attempt: LeftOutAttempt): string =>
  attempt.titles.map((t) => `"${t}"`).join(', ');

/** What a stopped answer left on the branch: nothing new, and any revert an earlier answer made. */
const leftOutBranch = ({ revert }: LeftOutAttempt): string =>
  revert
    ? `Nothing was shipped, and this answer changed nothing on the branch: the revert commit ${revert.slice(0, 9)} an earlier answer made stays on it.`
    : 'Nothing was shipped and the branch is unchanged.';

/** What the cards say last: how to go on, and what the other answer would do. */
const leftOutAgain = (attempt: LeftOutAttempt): string =>
  `answer Ship Without This Task on this card. ${
    attempt.revert
      ? 'Ship It As It Is would ship the branch as it stands, and leave the revert unexplained in the drawer and the pull request.'
      : `Ship It As It Is would put the commits of ${leftOutNames(attempt)} in the pull request.`
  }`;

const batchIsOver = ({ state }: BatchDto): boolean =>
  state === BatchState.Abandoned || state === BatchState.Shipped || state === BatchState.Closed;

/** What Ship Without This Task tells the builder when it could not revert a failed task's commits. */
export const leftOutCards = {
  /**
   * The answer no longer fit, or the job could not begin, so nothing was reverted. `why` is a clause
   * that follows "not left out". The answer is offered again only when it can still be given; when
   * it cannot, the batch may have shipped by another way, so the card speaks only of this answer.
   */
  notStarted: (
    batch: BatchDto,
    attempt: LeftOutAttempt,
    why: string,
    answerable: boolean,
  ): Card => {
    const text = {
      title: "Leaving the failed task out didn't start",
      body: `Ship Without This Task did not begin on ${leftOutNames(attempt)}: ${why}.\n\n${answerable ? `${leftOutBranch(attempt)} When that is settled, ${leftOutAgain(attempt)}` : attempt.revert ? `This answer changed nothing, and Ship Without This Task no longer applies to this work. The revert commit ${attempt.revert.slice(0, 9)} an earlier answer made stays on the branch.` : 'Ship Without This Task changed nothing, and no longer applies to this work.'}`,
    };
    return answerable
      ? leftOutCard(batch, attempt, {
          ...text,
          happened: 'Ship Without This Task could not begin, so nothing was reverted or shipped.',
        })
      : // An open or failed batch may still ship another way, which closes the card. One that is over
        // never ships, so only the builder closes it.
        leftOutStatus(
          batch,
          text,
          batchIsOver(batch)
            ? BY_ANSWER
            : { by: 'event', when: { event: 'batch_shipped', batchId: batch.id } },
        );
  },
  /**
   * The revert commit `revert` is on the batch's branch, but the notices and the move to shipping
   * were not written. `state` is the batch's state now (null when it could not be read), and the
   * next step follows it:
   * - open or failed (or unknown): Ship Without This Task is offered again, with `revert` in the card's
   *   detail. The answer leaves the commits that revert covers out of `revertCommits`, which would
   *   conflict on commits that built on each other, writes the notices naming `revert` and moves the
   *   batch. That beats Ship It As It Is, which leaves the revert unexplained in the drawer and the pull
   *   request. The card goes when the batch ships;
   * - shipping or later: the ship goes on with the revert in the branch, so there is nothing to do;
   *   the card goes when the batch ships;
   * - abandoned: nothing ships, and no step is offered.
   */
  revertKept: (
    batch: BatchDto,
    attempt: LeftOutAttempt,
    revert: string,
    why: string,
    state: BatchState | null,
  ): Card => {
    const one = attempt.titles.length === 1;
    const its = one ? 'its' : 'their';
    const branch = batch.branch ?? 'the branch';
    const names = leftOutNames(attempt);
    const answerable = state === null || state === BatchState.Open || state === BatchState.Failed;
    const lead = `Ship Without This Task reverted the commits of ${names} on the work's branch (revert commit ${revert.slice(0, 9)}), and then could not finish:\n\n${why.slice(0, 1500)}\n\n`;
    if (answerable)
      return leftOutCard(
        batch,
        { ...attempt, revert },
        {
          title: "A failed task was reverted, but the work didn't move on",
          happened: `The failed ${one ? 'task' : 'tasks'} ${one ? 'was' : 'were'} reverted on the branch, but 10db could not finish moving the work on.`,
          body: `${lead}The revert stays on ${branch}, and nothing was shipped. ${names} ${one ? 'is' : 'are'} still failed here, and ${its} drawer does not yet say the work was left out. When that is settled, answer Ship Without This Task again on this card: 10db leaves out the commits this revert covers, so it reverts nothing more of them, writes the notices and moves the work on to ship. Ship It As It Is also ships the branch without ${its} changes, but leaves the revert unexplained in the drawer and the pull request.`,
        },
        true,
      );
    // The batch is over (abandoned, shipped or closed) when this is raised, so no later event closes the
    // card: the builder does.
    const over = { by: 'withdrawn', when: 'the builder dismisses it (the batch is over)' } as const;
    if (state === BatchState.Abandoned)
      return leftOutStatus(
        batch,
        {
          title: 'The work was given up with a revert on its branch',
          body: `${lead}The work was given up, so nothing will ship. The revert stays on ${branch}, with the branch's other commits.`,
        },
        over,
      );
    const title = "A failed task was left out, but its notice wasn't written";
    const body = `${lead}The work is ${state.toLowerCase()}, so it went or goes on without ${its} changes: the revert is in the branch. The notices on ${names} were not written, so ${its} drawer does not say the work was left out. There is nothing to answer here.`;
    // A batch that shipped already will not ship again, so nothing would close the card.
    if (state === BatchState.Shipped || state === BatchState.Closed)
      return leftOutStatus(batch, { title, body }, over);
    // The ship may still fail, and then the batch is answerable: the card keeps the attempt, so
    // `settleLeftOutCards` can offer the answer then.
    const kept: LeftOutKept = {
      workstreamId: attempt.workstreamId,
      titles: [...attempt.titles],
      revert,
      covers: [...(attempt.covers ?? [])],
      why: why.slice(0, 1500),
    };
    return leftOutStatus(
      batch,
      { title, body, detail: { [LEFT_OUT_KEPT_DETAIL]: kept } },
      { by: 'event', when: { event: 'batch_shipped', batchId: batch.id } },
    );
  },
  /** Later commits changed `paths` in ways that conflict with undoing the task's commits. */
  conflict: (batch: BatchDto, attempt: LeftOutAttempt, paths: readonly string[]): Card =>
    leftOutCard(
      batch,
      attempt,
      {
        title: 'Leaving the failed task out stopped: its commits conflict',
        happened: `Later commits changed ${String(paths.length)} ${paths.length === 1 ? 'file' : 'files'} in ways that conflict with undoing the task's commits.`,
        body: `Ship Without This Task reverts a failed task's commits on the work's branch before shipping, and later commits changed these files in ways that conflict with that:\n${listPaths(paths)}\n\n${leftOutBranch(attempt)} Resolve it on the branch (revert the commits by hand, or start a fix task on this work), then ${leftOutAgain(attempt)}`,
      },
      true,
    ),
  /** A commit being undone resolved the conflict markers of a merge of the base, now in `paths`. */
  markers: (batch: BatchDto, attempt: LeftOutAttempt, paths: readonly string[]): Card =>
    leftOutCard(
      batch,
      attempt,
      {
        title: 'Leaving a task out would bring back conflict markers',
        happened: `Undoing the task's commits would put back the conflict markers of an earlier merge in ${String(paths.length)} ${paths.length === 1 ? 'file' : 'files'}.`,
        body: `Ship Without This Task reverts a failed task's commits on the work's branch before shipping, and one of them resolved the conflict markers a merge of ${batch.baseBranch} left in these files, so undoing it would put the markers back:\n${listPaths(paths)}\n\n${leftOutBranch(attempt)} ${attempt.revert ? 'Resolve' : 'Retry the task, or resolve'} the conflict on the branch without its commits (start a fix task on this work), then ${leftOutAgain(attempt)}`,
      },
      true,
    ),
  /** Something else stopped the revert: `why` is git's or 10db's own words. */
  failed: (batch: BatchDto, attempt: LeftOutAttempt, why: string): Card =>
    leftOutCard(batch, attempt, {
      title: 'Leaving the failed task out stopped with an error',
      happened: "10db could not revert the failed task's commits; what it said is in Details.",
      body: `Ship Without This Task could not ${attempt.revert ? 'finish leaving out' : 'revert the commits of'} ${leftOutNames(attempt)} on the work's branch:\n\n${why.slice(0, 1500)}\n\n${leftOutBranch(attempt)} Fix what it names, then ${leftOutAgain(attempt)}`,
    }),
  /** Uncommitted changes are in `paths`, which the revert writes. */
  blocked: (batch: BatchDto, attempt: LeftOutAttempt, paths: readonly string[]): Card =>
    leftOutCard(
      batch,
      attempt,
      {
        title: 'Leaving a task out stopped: uncommitted changes are in the way',
        happened: `${String(paths.length)} ${paths.length === 1 ? 'file' : 'files'} the revert writes ${paths.length === 1 ? 'has' : 'have'} uncommitted changes.`,
        body: `Ship Without This Task reverts a failed task's commits on the work's branch, which writes these files, and they have uncommitted changes:\n${listPaths(paths)}\n\n${leftOutBranch(attempt)} Commit or discard the changes, then ${leftOutAgain(attempt)}`,
      },
      true,
    ),
};
