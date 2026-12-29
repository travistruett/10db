/** The pull requests merged into a project's base branch, as GitHub lists them. */
import type { ProjectDto } from '@10db/contracts';
import { networkCall, type DeliveryContext } from '../delivery';
import { githubRepoOf, type MergedPullRequest } from '../github';

export type MergedPullsContext = Pick<DeliveryContext, 'git' | 'gh' | 'networkEnv' | 'limits'>;

/** Empty for a project that is not on GitHub. Throws when the remote or GitHub can't be read. */
export async function mergedPullsOf(
  ctx: MergedPullsContext,
  project: Pick<ProjectDto, 'repoPath' | 'baseBranch'>,
  signal: AbortSignal,
): Promise<readonly MergedPullRequest[]> {
  // A checkout with no origin has no pull requests, and asking it for a push URL raises a trust card.
  if ((await ctx.git.remoteUrl(project.repoPath, 'origin')) === null) return [];
  const repo = githubRepoOf(await ctx.git.pinnedPushUrl(project.repoPath));
  if (repo === null) return [];
  return ctx.gh.mergedPullRequests({ repo, base: project.baseBranch }, networkCall(ctx, signal));
}

/** Whether the pull request merged after the task was filed, so it could be that task's work. */
export function mergedSince(
  pr: Pick<MergedPullRequest, 'mergedAt'>,
  task: { readonly createdAt: string },
): boolean {
  return Date.parse(pr.mergedAt) >= Date.parse(task.createdAt);
}
