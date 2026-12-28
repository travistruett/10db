import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { isAbsolute, join, normalize, sep } from 'node:path';
import { ConflictError, InvalidError } from '@10db/contracts';
import {
  createBranchUpdate,
  mergingIn,
  type BranchUpdate,
  type BranchUpdateInput,
} from './branch-update';
import type { BranchMerge, MergeIntoBranchInput } from './git';
import type { NetworkCall, NetworkRun } from './network';
import { refuseFilters } from './filter-refusal';
import { GitError } from './run';
import { secretRefusal, secretsAmong } from './secret-paths';
import { isGitComponent } from './worktree-files';

/**
 * Git changes made in Your folder for a chat's tools, with the daemon's own rules: nothing in the checkout
 * runs (no hook, no filter, no submodule), paths are literal, a message goes on stdin, and a commit carries
 * the builder's identity and signing config. Each call refuses where a filter would change what is written.
 */

/** Where a call works: the checkout's real path and the variables that point git at its git dir. */
export interface ChatSite {
  readonly real: string;
}

type Runner<C> = (
  c: C,
  args: readonly string[],
  run?: {
    readonly input?: string;
    readonly env?: Readonly<Record<string, string>>;
    readonly config?: readonly string[];
    /** Exit codes that answer rather than fail. */
    readonly answerExitCodes?: readonly number[];
  },
) => Promise<string>;

type PathRunner<C> = (
  c: C,
  args: readonly string[],
  paths: readonly string[],
  run?: Parameters<Runner<C>>[2],
) => Promise<string>;

/** What the daemon's git gives these calls; `createGit` supplies each from the same pinned checkout. */
export interface ChatGitContext<C extends ChatSite> {
  pinned(repo: string): Promise<C>;
  /** Runs `fn` after every earlier locked call for the checkout. */
  lock<T>(repo: string, fn: () => Promise<T>): Promise<T>;
  git: Runner<C>;
  /** `git <args> -- <paths>` for a list of any length, the outputs joined; no paths runs nothing. */
  gitOnPaths: PathRunner<C>;
  gitDir(c: C): string;
  revParse(c: C, rev: string): Promise<string | null>;
  currentBranch(c: C): Promise<string | null>;
  /** Paths whose content differs from HEAD, untracked ones included; with `only`, those under it. */
  changes(c: C, only?: readonly string[]): Promise<string[]>;
  /** Filters the `.gitattributes` of the commit name. */
  treeFilters(c: C, rev: string): Promise<{ path: string; filter: string }[]>;
  /** Filters the worktree's attributes name for `paths`. */
  worktreeFilters(c: C, paths: readonly string[]): Promise<{ path: string; filter: string }[]>;
  /** The `-c` pins and flags that sign a commit as the builder's own config asks. */
  signing(c: C): Promise<{ config: string[]; flags: string[] }>;
  /** The last trusted value of a config key. */
  configValue(c: C, key: string): Promise<string | null>;
  isAncestor(c: C, ancestor: string, tip: string): Promise<boolean>;
  /** The tree a merge of the two commits comes to, and the paths it conflicts in. */
  mergeTree(
    c: C,
    ours: string,
    theirs: string,
  ): Promise<{ readonly tree: string; readonly conflicted: readonly string[] }>;
  /** What git does not track where going from commit `tip` to `tree` puts a file. */
  untrackedInTheWay(c: C, tip: string, tree: string): Promise<string[]>;
  /** The file's text as it is on disk; null when it is gone, behind a link, not a regular file or too big. */
  textOnDisk(c: C, path: string): string | null;
  /** Whether the blob a revision names holds conflict markers; false when there is none. */
  holdsMarkers(c: C, object: string): Promise<boolean>;
  /** Takes the repo lock itself. */
  mergeIntoBranch(input: MergeIntoBranchInput): Promise<BranchMerge>;
  fetch(repo: string, branch: string, net: NetworkCall): Promise<NetworkRun>;
  moveCheckedOutBranch(input: {
    /** Runs under the repo lock before anything is written; a throw stops the move. */
    readonly beforeWrite?: BeforeWrite;
    readonly repo: string;
    readonly branch: string;
    readonly from: string;
    readonly to: string;
  }): Promise<PullMoved>;
}

/**
 * Run under the repo lock, after the call's own checks and before its first write: the caller's last look at
 * whether the write is still allowed. A throw stops the call with nothing written.
 */
export type BeforeWrite = () => Promise<void>;

/** What moving a checked-out branch answers when it did not move it. */
export type PullMoved =
  | { readonly kind: 'switched' }
  | { readonly kind: 'moved'; readonly found: string | null }
  | { readonly kind: 'dirty'; readonly paths: readonly string[] }
  | { readonly kind: 'gone' }
  | { readonly kind: 'checked_out'; readonly path: string }
  | { readonly kind: 'ignored'; readonly paths: readonly string[] };

export type PullResult =
  | { readonly kind: 'up_to_date' }
  | { readonly kind: 'ahead' }
  | { readonly kind: 'diverged' }
  | { readonly kind: 'pulled'; readonly from: string; readonly to: string }
  | Exclude<PullMoved, { readonly kind: 'switched' }>;

export interface ChatGit {
  /** Creates `name` at HEAD and points HEAD at it; the files and the index stay as they are. */
  makeBranchHere(repo: string, name: string, beforeWrite?: BeforeWrite): Promise<void>;
  /**
   * Commits `paths` (staged first, so an untracked path counts, and only those: other staged files stay
   * staged), or every change with no paths. Resolves with the new commit.
   */
  commitInFolder(
    repo: string,
    input: {
      readonly message: string;
      readonly paths?: readonly string[];
      /** The session's secret files, absolute; with every `.env*` file but a template, a commit holding one is refused. */
      readonly secretFiles?: readonly string[];
      readonly beforeWrite?: BeforeWrite;
      /**
       * An update that waits with conflicts is what the call commits, whole, with the conflicted files that are
       * right as the merge left them named in `keep`. Absent, any merge under way refuses the call.
       */
      readonly finishesUpdate?: { readonly keep: readonly string[] };
    },
  ): Promise<{
    readonly sha: string;
    /** The commit a finished update brought in. */
    readonly merged?: string;
  }>;
  /** Brings a commit into the checked-out branch; one that conflicts waits in the files for `commitInFolder`. */
  updateBranch(repo: string, input: BranchUpdateInput): Promise<BranchUpdate>;
  /** Takes back an update that waits with conflicts: the branch and its files are as it found them. */
  cancelUpdate(
    repo: string,
    input: { readonly branch: string; readonly beforeWrite?: BeforeWrite },
  ): Promise<void>;
  /** The commit a merge under way in the folder is bringing in; null when none is. */
  mergeUnderWay(repo: string): Promise<string | null>;
  /**
   * Moves the commits a base branch is ahead by onto a new branch, in one hold of the repo lock: the branch `name`
   * is made at HEAD and HEAD switched to it, and only then is `base` put back at `to` by a compare-and-set on
   * `expectedOld`. The files and the index stay as they are, and a failure after the branch is made leaves the
   * commits on it, never only on a base that was reset.
   */
  moveCommitsToBranch(
    repo: string,
    input: {
      readonly name: string;
      readonly base: string;
      readonly to: string;
      readonly expectedOld: string;
      readonly beforeWrite?: BeforeWrite;
    },
  ): Promise<void>;
  /** Checks out the local branch `name`, keeping changes git can carry, and refusing what it would overwrite. */
  switchBranch(repo: string, name: string, beforeWrite?: BeforeWrite): Promise<void>;
  /** Fetches the branch's upstream and moves the checked-out branch to it when that is a fast-forward. */
  pullFastForward(repo: string, net: NetworkCall, beforeWrite?: BeforeWrite): Promise<PullResult>;
}

function refuseSecrets(secrets: readonly string[]): void {
  if (secrets.length > 0) throw secretRefusal(secrets);
}

const LITERAL = { GIT_LITERAL_PATHSPECS: '1' } as const;
const NO_SUBMODULES = ['-c', 'submodule.recurse=false'] as const;
/**
 * Keeps a nested repository's dirtiness out of the diff a call reads, so a gitlink that moved still shows. A
 * `.gitmodules` that says `ignore = none` outranks this, so git may still run a status in the nested repository;
 * what that status can run is held off by the daemon's own pins (no fsmonitor, no hooks, no attributes), which
 * reach a nested git through the environment and outrank its config.
 */
const NO_NESTED_STATUS = ['-c', 'diff.ignoreSubmodules=dirty', ...NO_SUBMODULES] as const;

/** Files whose presence in the git dir says an operation is half done. */
const OPERATION_FILES = [
  'MERGE_HEAD',
  'CHERRY_PICK_HEAD',
  'REVERT_HEAD',
  'rebase-merge',
  'rebase-apply',
  'BISECT_LOG',
];

/** Git's own words for a refusal, as an error the tool can pass on. */
async function said<T>(run: () => Promise<T>, what: string): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof GitError)) throw error;
    const detail = error.stderr.trim().split('\n').slice(0, 6).join('\n');
    throw new InvalidError(`${what}: ${detail === '' ? error.message : detail}`);
  }
}

/** A path inside the checkout, as git names it: relative, no `..`, never git state. */
function inFolder(path: string): string {
  const clean = normalize(path).split(sep).join('/');
  if (
    path === '' ||
    path.includes('\0') ||
    isAbsolute(path) ||
    clean === '..' ||
    clean.startsWith('../')
  )
    throw new InvalidError(`${path} is not a path inside Your folder`);
  if (clean.split('/').some(isGitComponent))
    throw new InvalidError(`${path} is git's own state, which a chat never commits`);
  return clean === '.' ? '.' : clean.replace(/\/$/, '');
}

export function createChatGit<C extends ChatSite>(ctx: ChatGitContext<C>): ChatGit {
  function noOperation(c: C): void {
    const dir = ctx.gitDir(c);
    const found = OPERATION_FILES.find((name) => existsSync(join(dir, name)));
    if (found !== undefined)
      throw new InvalidError(
        'A merge, rebase, cherry-pick, revert or bisect is in progress in Your folder; finish or abort it first.',
      );
  }

  async function localBranch(c: C, name: string): Promise<string> {
    // `check-ref-format --branch` also refuses a name that starts with `-`, so it never reads as an option.
    const checked = await said(
      () => ctx.git(c, ['check-ref-format', '--branch', name]),
      `${name} is not a branch name`,
    );
    const branch = checked.trim();
    // `--branch` expands `@{-N}` to the branch the folder was on; a caller's checks read the text it passed.
    if (branch !== name)
      throw new InvalidError(`${name} is a reference git expands (@{), not a branch name`);
    return branch;
  }

  const update = createBranchUpdate(ctx, noOperation);

  return {
    updateBranch: (repo, input) => update.updateBranch(repo, input),
    cancelUpdate: (repo, input) => update.cancelUpdate(repo, input),
    async mergeUnderWay(repo) {
      return mergingIn(ctx.gitDir(await ctx.pinned(repo)));
    },

    makeBranchHere(repo, name, beforeWrite) {
      return ctx.lock(repo, async () => {
        const c = await ctx.pinned(repo);
        noOperation(c);
        const branch = await localBranch(c, name);
        await beforeWrite?.();
        const head = await ctx.revParse(c, 'HEAD^{commit}');
        if (head === null) throw new InvalidError('Your folder has no commit to branch from');
        const ref = `refs/heads/${branch}`;
        await said(
          // The zero old value creates the branch only if it does not exist yet.
          () => ctx.git(c, ['update-ref', '--no-deref', ref, head, '0'.repeat(head.length)]),
          `A branch named ${branch} already exists, or the name is not valid`,
        );
        await ctx.git(c, ['symbolic-ref', 'HEAD', ref]);
      });
    },

    moveCommitsToBranch(repo, input) {
      return ctx.lock(repo, async () => {
        const c = await ctx.pinned(repo);
        noOperation(c);
        const branch = await localBranch(c, input.name);
        const base = await localBranch(c, input.base);
        await input.beforeWrite?.();
        // Nothing is written unless the folder is as the caller saw it: on `base`, at `expectedOld`, with `to` in
        // that commit's history. Otherwise the new branch would take another branch's commits and `base` lose its own.
        const found = await ctx.currentBranch(c);
        if (found !== base)
          throw new ConflictError(
            `Your checkout is not on ${base} any more (it is on ${found ?? 'no branch'}), so nothing was moved.`,
          );
        const head = await ctx.revParse(c, 'HEAD^{commit}');
        if (head === null || head !== input.expectedOld)
          throw new ConflictError(`${base} has moved since it was read, so nothing was moved.`);
        if (!(await ctx.isAncestor(c, input.to, head)))
          throw new ConflictError(
            `${input.to} is not an ancestor of ${base}'s commits, so ${base} was not moved.`,
          );
        const ref = `refs/heads/${branch}`;
        await said(
          () => ctx.git(c, ['update-ref', '--no-deref', ref, head, '0'.repeat(head.length)]),
          `A branch named ${branch} already exists, or the name is not valid`,
        );
        await ctx.git(c, ['symbolic-ref', 'HEAD', ref]);
        await said(
          () =>
            ctx.git(c, [
              'update-ref',
              '--no-deref',
              `refs/heads/${base}`,
              input.to,
              input.expectedOld,
            ]),
          `${base} is no longer where it was, so it was left alone; your commits are on ${branch}`,
        );
      });
    },

    async commitInFolder(repo, input) {
      const message = input.message.trim();
      if (message === '') throw new InvalidError('A commit needs a message');
      const named = input.paths?.map(inFolder);
      return await ctx.lock(repo, async () => {
        const c = await ctx.pinned(repo);
        if (input.finishesUpdate !== undefined && update.waiting(c) !== null) {
          if (named !== undefined)
            throw new InvalidError(
              'A merge is under way, and it is committed whole: name no paths, or call it off with cancel_update.',
            );
          return update.concludeMerge(c, {
            repo,
            message,
            keep: input.finishesUpdate.keep.map(inFolder),
            secretFiles: input.secretFiles ?? [],
            beforeWrite: input.beforeWrite,
          });
        }
        noOperation(c);
        const changed = await ctx.changes(c, named);
        if (changed.length === 0 && named === undefined)
          throw new InvalidError('Nothing has changed');
        await input.beforeWrite?.();
        const secretFiles = input.secretFiles ?? [];
        refuseSecrets(secretsAmong([repo, c.real], changed, secretFiles));
        refuseFilters(await ctx.worktreeFilters(c, changed));
        const sign = await ctx.signing(c);
        const flags = sign.flags.length > 0 ? sign.flags : ['--no-gpg-sign'];
        // Exactly the paths checked above are staged, never a sweep: a file that appeared since is left out.
        await said(
          () =>
            ctx.git(c, ['add', '--pathspec-from-file=-', '--pathspec-file-nul'], {
              input: changed.map((path) => `${path}\0`).join(''),
              env: LITERAL,
              config: NO_NESTED_STATUS,
            }),
          'git add failed',
        );
        const diff = ['diff', '--cached', '--name-only', '-z'];
        const quiet = { env: LITERAL, config: NO_NESTED_STATUS };
        const staged = (
          await (named === undefined
            ? ctx.git(c, diff, quiet)
            : ctx.gitOnPaths(c, diff, named, quiet))
        )
          .split('\0')
          .filter(Boolean);
        if (staged.length === 0) throw new InvalidError('Nothing has changed there');
        refuseSecrets(secretsAmong([repo, c.real], staged, secretFiles));
        // One commit can't be split into turns and its stdin holds the message, so the names go in a
        // file, which lies in the git dir where no lane can write.
        const scratch =
          named === undefined ? null : mkdtempSync(join(ctx.gitDir(c), '10db-commit-'));
        try {
          const only: string[] = [];
          if (scratch !== null && named !== undefined) {
            const list = join(scratch, 'paths');
            writeFileSync(list, named.map((path) => `${path}\0`).join(''));
            only.push('--only', `--pathspec-from-file=${list}`, '--pathspec-file-nul');
          }
          await said(
            () =>
              ctx.git(c, ['commit', ...only, '-F', '-', ...flags], {
                input: `${message}\n`,
                env: LITERAL,
                config: [...NO_NESTED_STATUS, ...sign.config],
              }),
            'git commit failed',
          );
        } finally {
          if (scratch !== null) await rm(scratch, { recursive: true, force: true });
        }
        const sha = await ctx.revParse(c, 'HEAD^{commit}');
        if (sha === null) throw new InvalidError('The commit left HEAD without a commit');
        return { sha };
      });
    },

    switchBranch(repo, name, beforeWrite) {
      return ctx.lock(repo, async () => {
        const c = await ctx.pinned(repo);
        noOperation(c);
        const branch = await localBranch(c, name);
        await beforeWrite?.();
        const tip = await ctx.revParse(c, `refs/heads/${branch}^{commit}`);
        if (tip === null) throw new InvalidError(`There is no local branch named ${branch}`);
        if ((await ctx.currentBranch(c)) === branch) return;
        refuseFilters(await ctx.treeFilters(c, tip));
        await said(
          () =>
            ctx.git(c, ['switch', '--no-guess', '--no-recurse-submodules', '--', branch], {
              config: NO_NESTED_STATUS,
            }),
          `Git could not switch to ${branch}`,
        );
      });
    },

    async pullFastForward(repo, net, beforeWrite) {
      const first = await ctx.pinned(repo);
      const branch = await ctx.currentBranch(first);
      if (branch === null) throw new InvalidError('Your folder is on no branch (a detached HEAD)');
      const remote = await ctx.configValue(first, `branch.${branch}.remote`);
      const merge = await ctx.configValue(first, `branch.${branch}.merge`);
      if (remote !== 'origin' || !merge?.startsWith('refs/heads/'))
        throw new InvalidError(`${branch} has no upstream on origin to pull from`);
      const upstream = merge.slice('refs/heads/'.length);
      await ctx.fetch(repo, upstream, net);
      // The branch moves by compare-and-swap on `from` under the repo lock, so what is read here may go stale.
      const c = await ctx.pinned(repo);
      noOperation(c);
      if ((await ctx.currentBranch(c)) !== branch)
        throw new InvalidError('Your folder moved to another branch while the pull fetched');
      const from = await ctx.revParse(c, `refs/heads/${branch}^{commit}`);
      const to = await ctx.revParse(c, `refs/remotes/origin/${upstream}^{commit}`);
      if (from === null || to === null)
        throw new InvalidError(`${upstream} could not be read after the fetch`);
      if (from === to) return { kind: 'up_to_date' };
      if (await ctx.isAncestor(c, to, from)) return { kind: 'ahead' };
      if (!(await ctx.isAncestor(c, from, to))) return { kind: 'diverged' };
      refuseFilters(await ctx.treeFilters(c, to));
      const moved = await ctx.moveCheckedOutBranch({
        repo,
        branch,
        from,
        to,
        ...(beforeWrite === undefined ? {} : { beforeWrite }),
      });
      return moved.kind === 'switched' ? { kind: 'pulled', from, to } : moved;
    },
  };
}
