import type { Git } from '../git';

/**
 * Keeps commit `sha` before the branch at it is deleted: under each of `refs` that does not exist
 * yet, never moving one that does, since it may be the only thing keeping another run's commits.
 * When none of them names `sha` afterwards, because each already kept another commit, it is kept
 * beside the first at `<ref>-<12 hex of sha>`. The ref that names `sha`, or null when none does and
 * the branch must stay.
 */
export async function keepTip(
  git: Pick<Git, 'keepRefIfAbsent'>,
  repo: string,
  refs: readonly string[],
  sha: string,
): Promise<string | null> {
  let kept: string | null = null;
  for (const ref of refs)
    if ((await git.keepRefIfAbsent(repo, ref, sha)) && kept === null) kept = ref;
  const [first] = refs;
  if (kept !== null || first === undefined) return kept;
  const beside = `${first}-${sha.slice(0, 12)}`;
  return (await git.keepRefIfAbsent(repo, beside, sha)) ? beside : null;
}
