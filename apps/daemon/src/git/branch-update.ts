import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConflictError, InvalidError } from '@10db/contracts';
import { z } from 'zod';
import type { BeforeWrite, ChatGitContext, ChatSite } from './chat-git';
import { hasConflictMarkers } from './conflict-text';
import { refuseFilters } from './filter-refusal';
import { leftOnDisk } from './left-on-disk';
import { GitError } from './run';
import { secretRefusal, secretsAmong } from './secret-paths';

/**
 * Bringing the base into a session's own branch. A merge that settles by itself is `mergeIntoBranch`'s commit. One
 * that conflicts is left in the worktree as git leaves it, both sides in the files and `MERGE_HEAD` in the git dir,
 * for the session to resolve: `concludeMerge` commits it and `cancelUpdate` takes it back. It starts only from a
 * worktree with nothing uncommitted, so taking it back loses only what was done to resolve it. As everywhere in
 * `git/`, no attributes are read, so no merge driver, filter or hook runs.
 */

/** In the git dir, where no session can write: the update of ours that waits there. */
const UPDATE_FILE = '10db-update';

const CommitId = z.string().regex(/^[0-9a-f]{40,64}$/);

const UpdateNote = z.object({
  /** The commit the update is merging. */
  from: CommitId,
  /** The `MERGE_HEAD` git wrote for it, which tells it from a merge of the same commit someone started later. */
  mergeHead: z.object({ inode: z.number(), writtenMs: z.number() }),
  /** What the merge left on disk at each path it could not settle. */
  conflicts: z.array(z.object({ path: z.string(), left: z.string() })),
});
type UpdateNote = z.infer<typeof UpdateNote>;

export type BranchUpdate =
  | { readonly kind: 'up_to_date'; readonly from: string }
  | { readonly kind: 'merged'; readonly from: string; readonly files: number }
  /** The merge waits in the worktree for these files to be resolved. */
  | { readonly kind: 'conflicts'; readonly from: string; readonly paths: readonly string[] };

export interface BranchUpdateInput {
  /** The branch the worktree must have checked out. */
  readonly branch: string;
  /** The commit to bring in, such as `refs/remotes/origin/main`. */
  readonly from: string;
  readonly message: string;
  readonly beforeWrite?: BeforeWrite;
}

const listed = (paths: readonly string[]): string =>
  paths.length <= 8
    ? paths.join(', ')
    : `${paths.slice(0, 8).join(', ')} and ${String(paths.length - 8)} more`;

const nul = (out: string): string[] => out.split('\0').filter(Boolean);

/** The commit a half-done merge in the worktree is bringing in; null with no merge under way. */
export function mergingIn(gitDir: string): string | null {
  try {
    const [first] = readFileSync(join(gitDir, 'MERGE_HEAD'), 'utf8').split('\n');
    return CommitId.safeParse(first?.trim()).data ?? null;
  } catch {
    return null;
  }
}

function mergeHeadFile(gitDir: string): UpdateNote['mergeHead'] {
  const { ino, mtimeMs } = statSync(join(gitDir, 'MERGE_HEAD'));
  return { inode: ino, writtenMs: mtimeMs };
}

/** The update of ours that waits in the worktree; null with no merge under way, or one someone else started. */
function waitingUpdate(gitDir: string): UpdateNote | null {
  try {
    const note = UpdateNote.parse(JSON.parse(readFileSync(join(gitDir, UPDATE_FILE), 'utf8')));
    const now = mergeHeadFile(gitDir);
    return mergingIn(gitDir) === note.from &&
      now.inode === note.mergeHead.inode &&
      now.writtenMs === note.mergeHead.writtenMs
      ? note
      : null;
  } catch {
    return null;
  }
}

export function createBranchUpdate<C extends ChatSite>(
  ctx: ChatGitContext<C>,
  noOperation: (c: C) => void,
) {
  /** The worktree with `branch` checked out and nothing half done, or a refusal. */
  async function onBranch(repo: string, branch: string): Promise<C> {
    const c = await ctx.pinned(repo);
    noOperation(c);
    const found = await ctx.currentBranch(c);
    if (found !== branch)
      throw new ConflictError(
        `This session's worktree is on ${found ?? 'no branch'}, not ${branch}, so nothing was merged.`,
      );
    return c;
  }

  /** Takes a merge of ours back: the branch's files and index as its last commit has them. */
  async function putBack(c: C): Promise<void> {
    await ctx.git(c, ['reset', '--hard', '--quiet', 'HEAD'], {
      config: ['-c', 'submodule.recurse=false'],
    });
    rmSync(join(ctx.gitDir(c), UPDATE_FILE), { force: true });
  }

  /**
   * The paths git left unmerged, by the names it gave them on disk, and what lies at each. One with nothing there
   * (where a file renamed two ways came from) leaves nothing to settle.
   */
  async function conflictsLeft(c: C, from: string): Promise<UpdateNote['conflicts']> {
    const entries = nul(await ctx.git(c, ['ls-files', '--unmerged', '-z']));
    const paths = new Set(entries.map((entry) => entry.slice(entry.indexOf('\t') + 1)));
    const conflicts: UpdateNote['conflicts'] = [];
    for (const path of paths) {
      const { left } = await leftOnDisk(join(c.real, path), from);
      if (left !== null) conflicts.push({ path, left });
    }
    return conflicts;
  }

  /** Whether the file shows both sides of a conflict that no side's own version of it holds. */
  async function showsBothSides(c: C, path: string, from: string): Promise<boolean> {
    const text = ctx.textOnDisk(c, path);
    return (
      text !== null &&
      hasConflictMarkers(text) &&
      !(await ctx.holdsMarkers(c, `HEAD:${path}`)) &&
      !(await ctx.holdsMarkers(c, `${from}:${path}`))
    );
  }

  /** Runs the merge that conflicts, leaving its files and its state for the session. */
  async function startConflictedMerge(
    repo: string,
    from: string,
    input: BranchUpdateInput,
  ): Promise<BranchUpdate> {
    return ctx.lock(repo, async () => {
      const c = await onBranch(repo, input.branch);
      const uncommitted = await ctx.changes(c);
      if (uncommitted.length > 0)
        throw new ConflictError(
          `This merge has conflicts, and they can be resolved, or called off, only from a branch with nothing uncommitted. Commit these first, then update again: ${listed(uncommitted)}.`,
        );
      const head = await ctx.revParse(c, 'HEAD^{commit}');
      if (head === null) throw new InvalidError('The branch has no commit to merge into');
      const merged = await ctx.mergeTree(c, head, from);
      const inTheWay = await ctx.untrackedInTheWay(c, head, merged.tree);
      if (inTheWay.length > 0)
        throw new ConflictError(
          `Files git does not track lie where the merge writes, so nothing was merged: ${listed(inTheWay)}.`,
        );
      await input.beforeWrite?.();
      await ctx.git(
        c,
        [
          'merge',
          '--no-ff',
          '--no-commit',
          '--no-squash',
          '--no-stat',
          '--no-autostash',
          '--no-verify-signatures',
          '--strategy=ort',
          '-m',
          input.message,
          from,
        ],
        {
          answerExitCodes: [1],
          config: ['-c', 'rerere.enabled=false', '-c', 'merge.conflictStyle=zdiff3'],
        },
      );
      const gitDir = ctx.gitDir(c);
      if (mergingIn(gitDir) !== from)
        throw new InvalidError('Git did not start the merge, so the branch is as it was.');
      try {
        const conflicts = await conflictsLeft(c, from);
        const note: UpdateNote = { from, mergeHead: mergeHeadFile(gitDir), conflicts };
        writeFileSync(join(gitDir, UPDATE_FILE), JSON.stringify(note));
        return { kind: 'conflicts', from, paths: conflicts.map(({ path }) => path) };
      } catch (error) {
        // With no note no tool could finish this merge or call it off; it began with nothing uncommitted.
        await putBack(c);
        throw error;
      }
    });
  }

  return {
    async updateBranch(repo: string, input: BranchUpdateInput): Promise<BranchUpdate> {
      await ctx.lock(repo, async () => {
        await onBranch(repo, input.branch);
        await input.beforeWrite?.();
      });
      const merged = await ctx.mergeIntoBranch({
        repo,
        branch: input.branch,
        from: input.from,
        message: input.message,
      });
      switch (merged.kind) {
        case 'up_to_date':
          return { kind: 'up_to_date', from: merged.from };
        case 'merged':
          return { kind: 'merged', from: merged.from, files: merged.paths.length };
        case 'blocked':
          throw new ConflictError(
            `The merge writes files that have uncommitted changes, so nothing was merged. Commit these first, then update again: ${listed([...merged.changed, ...merged.kept])}.`,
          );
        case 'conflict':
          return startConflictedMerge(repo, merged.from, input);
      }
    },

    /** Puts the branch and its files back to where the update found them. */
    cancelUpdate(
      repo: string,
      input: { readonly branch: string; readonly beforeWrite?: BeforeWrite },
    ): Promise<void> {
      return ctx.lock(repo, async () => {
        const c = await ctx.pinned(repo);
        const gitDir = ctx.gitDir(c);
        if (mergingIn(gitDir) === null)
          throw new ConflictError('No merge is under way, so nothing was undone.');
        // A merge someone else started may have begun with uncommitted work a reset would lose.
        if (waitingUpdate(gitDir) === null || (await ctx.currentBranch(c)) !== input.branch)
          throw new ConflictError(
            'The merge under way was not started by update_branch, so only the builder can call it off, with git merge --abort in a terminal.',
          );
        await input.beforeWrite?.();
        await putBack(c);
      });
    },

    /** The commit an update of ours that waits in the worktree is merging; null when none waits. */
    waiting: (c: C): string | null => waitingUpdate(ctx.gitDir(c))?.from ?? null,

    /**
     * Commits the update that waits as the session left it, under the lock the caller holds. Git's own word on what
     * is unresolved is the index, which no session can write, so each conflicted path is judged by what lies there:
     * one that still shows both sides stops it, and so does one the session never touched, unless `keep` names it.
     */
    async concludeMerge(
      c: C,
      input: {
        readonly repo: string;
        readonly message: string;
        /** Conflicted paths that are right exactly as the merge left them. */
        readonly keep: readonly string[];
        readonly secretFiles: readonly string[];
        readonly beforeWrite?: BeforeWrite | undefined;
      },
    ): Promise<{ readonly sha: string; readonly merged: string }> {
      const update = waitingUpdate(ctx.gitDir(c));
      if (update === null)
        throw new ConflictError('No update waits here, so nothing was committed.');
      const { from } = update;
      const open: string[] = [];
      const untouched: string[] = [];
      for (const { path, left } of update.conflicts) {
        const now = await leftOnDisk(join(c.real, path), from);
        if (now.marked || (await showsBothSides(c, path, from))) open.push(path);
        else if (now.left === left && !input.keep.includes(path)) untouched.push(path);
      }
      if (open.length > 0)
        throw new ConflictError(
          `These files still hold conflict markers, so nothing was committed: ${listed(open)}.`,
        );
      if (untouched.length > 0)
        throw new ConflictError(
          `These conflicted files are exactly as the merge left them, so nothing was committed: ${listed(untouched)}. Edit or delete each one, or name it in keep if it is right as it stands.`,
        );
      // What the merge itself brought is staged already; only what differs from that is the session's to add.
      const quiet = { config: ['-c', 'diff.ignoreSubmodules=dirty'] };
      const edited = nul(await ctx.git(c, ['diff', '--name-only', '-z'], quiet));
      const untracked = new Set(
        nul(await ctx.git(c, ['ls-files', '--others', '--exclude-standard', '-z'])),
      );
      const added = (await ctx.changes(c)).filter((path) => untracked.has(path));
      const paths = [...new Set([...edited, ...added])];
      await input.beforeWrite?.();
      const secrets = secretsAmong([input.repo, c.real], paths, input.secretFiles);
      if (secrets.length > 0) throw secretRefusal(secrets);
      refuseFilters(await ctx.worktreeFilters(c, paths));
      const sign = await ctx.signing(c);
      try {
        if (paths.length > 0)
          await ctx.git(c, ['add', '--all', '--pathspec-from-file=-', '--pathspec-file-nul'], {
            input: paths.map((path) => `${path}\0`).join(''),
            env: { GIT_LITERAL_PATHSPECS: '1' },
            ...quiet,
          });
        await ctx.git(
          c,
          ['commit', '-F', '-', ...(sign.flags.length > 0 ? sign.flags : ['--no-gpg-sign'])],
          { input: `${input.message}\n`, config: [...quiet.config, ...sign.config] },
        );
      } catch (error) {
        if (!(error instanceof GitError)) throw error;
        throw new InvalidError(
          `The merge was not committed: ${error.stderr.trim() || error.message}`,
        );
      }
      rmSync(join(ctx.gitDir(c), UPDATE_FILE), { force: true });
      const sha = await ctx.revParse(c, 'HEAD^{commit}');
      if (sha === null) throw new InvalidError('The commit left HEAD without a commit');
      return { sha, merged: from };
    },
  };
}
