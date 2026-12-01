/**
 * The part of a checkout-relative path that lies inside each git directory it may be in: the checkout's own
 * `.git/<tail>` first, then a linked worktree's `.git/worktrees/<name>/<tail>`, then a submodule's
 * `modules/<name>/<tail>` under either. A submodule's name may hold `/`, so every split is returned, and a
 * caller that matches any tail errs toward a match. Comparison is exact; a caller folds case first if it
 * wants to. A path outside `.git/` has no tails.
 */
export function gitDirTails(rel: string): string[] {
  const segs = rel.split('/');
  if (segs[0] !== '.git' || segs.length < 2) return [];
  const tails = [segs.slice(1)];
  let modulesAt = 1;
  if (segs[1] === 'worktrees' && segs.length > 3) {
    tails.push(segs.slice(3));
    modulesAt = 3;
  }
  if (segs[modulesAt] === 'modules') {
    for (let end = modulesAt + 2; end < segs.length; end++) tails.push(segs.slice(end));
  }
  return tails.map((tail) => tail.join('/'));
}
