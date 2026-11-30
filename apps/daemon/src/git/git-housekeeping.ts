interface HousekeepingEntry {
  /** Checkout-relative path with `/`, always under the checkout's own `.git/`. */
  readonly path: string;
  /** A single file (exact path) or a directory (anything strictly inside it). */
  readonly kind: 'file' | 'directory';
  /** The git behaviour that writes it, so a reader can tell why it is on the list. */
  readonly writtenBy: string;
}

/**
 * The one list of what git writes in a checkout's own `.git/` for its own upkeep: unasked by any agent and
 * never read as config or run as a program. A repack (`git gc`, `git maintenance`, `git pack-refs`,
 * `git update-server-info`) rewrites most of it within seconds. Each entry carves a path out of a sensitive
 * directory (`.git/info`); the sensitive list is otherwise unchanged, so `hooks/`, `config`,
 * `config.worktree`, `info/exclude`, `info/attributes` and anything inside `info/refs` still raise a card.
 * Entries are exact and case-sensitive, matched only under the checkout's own `.git/`: a submodule's or a
 * linked worktree's git directory is not covered. A path joins the list only when git is seen writing it
 * and git never reads it back as config or runs it.
 */
export const GIT_HOUSEKEEPING: readonly HousekeepingEntry[] = [
  {
    path: '.git/info/refs',
    kind: 'file',
    writtenBy:
      "`git update-server-info`, which every `git gc` runs: a listing of the refs for dumb HTTP servers. Git doesn't read it locally.",
  },
  {
    path: '.git/packed-refs',
    kind: 'file',
    writtenBy: '`git pack-refs`, run by `git gc`: the refs folded into one file.',
  },
  {
    path: '.git/objects/info/packs',
    kind: 'file',
    writtenBy: '`git update-server-info`: the list of packs for dumb HTTP servers.',
  },
  {
    path: '.git/objects/info/commit-graph',
    kind: 'file',
    writtenBy: '`git gc` and `git commit-graph write`: a cache of commit ancestry.',
  },
  {
    path: '.git/objects/pack',
    kind: 'directory',
    writtenBy: '`git gc`, `git repack` and `git fetch`: packed objects and their indexes.',
  },
  {
    path: '.git/logs',
    kind: 'directory',
    writtenBy: 'Every ref update: the reflogs.',
  },
  {
    path: '.git/index',
    kind: 'file',
    writtenBy: 'Every `git add`, `commit`, `checkout` and `status`: the staging area.',
  },
  {
    path: '.git/FETCH_HEAD',
    kind: 'file',
    writtenBy: 'Every `git fetch`: what it last fetched.',
  },
  {
    path: '.git/ORIG_HEAD',
    kind: 'file',
    writtenBy: 'A `git reset`, `merge` or `rebase`: where HEAD was before.',
  },
];

/** Whether `rel` is a file or directory git writes for its own upkeep, in the checkout's own `.git/`. */
export function isGitHousekeeping(rel: string): boolean {
  return GIT_HOUSEKEEPING.some((entry) =>
    entry.kind === 'file' ? rel === entry.path : rel.startsWith(`${entry.path}/`),
  );
}
