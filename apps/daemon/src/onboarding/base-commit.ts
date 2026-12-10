import type { ProjectDto } from '@10db/contracts';
import type { Git } from '../git';

/**
 * The commit onboarding reads a project at: origin's base branch, else the local one when there is no
 * origin; null when neither can be read. The local branch is read only for a project with no origin: with
 * one, a file committed in the folder and not pushed is not the base's, and the remote-tracking ref is what
 * every other reader trusts.
 */
export async function baseCommitOf(
  git: Pick<Git, 'remoteTrackingCommit' | 'branchTip' | 'remoteUrl'>,
  project: Pick<ProjectDto, 'repoPath' | 'baseBranch'>,
): Promise<string | null> {
  const { repoPath, baseBranch } = project;
  const remote = await git.remoteTrackingCommit(repoPath, baseBranch);
  if (remote !== null) return remote;
  return (await git.remoteUrl(repoPath, 'origin')) === null
    ? git.branchTip(repoPath, baseBranch)
    : null;
}

/**
 * Whether the base holds a file, at any depth: a name is a file name, and a name that starts with `*` is
 * a suffix of one. An unreadable base holds none.
 */
export async function baseHasFile(
  git: Pick<Git, 'remoteTrackingCommit' | 'branchTip' | 'remoteUrl' | 'filesAt'>,
  project: Pick<ProjectDto, 'repoPath' | 'baseBranch'>,
): Promise<(name: string) => boolean> {
  const commit = await baseCommitOf(git, project);
  if (commit === null) return () => false;
  const names = (await git.filesAt(project.repoPath, commit)).map((path) =>
    path.slice(path.lastIndexOf('/') + 1),
  );
  const present = new Set(names);
  return (name) =>
    name.startsWith('*') ? names.some((file) => file.endsWith(name.slice(1))) : present.has(name);
}
