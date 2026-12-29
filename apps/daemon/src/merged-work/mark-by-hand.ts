/**
 * Marks a task Done by the pull request the builder, or an agent they asked, says did it. GitHub is
 * asked first: the mark ends a run and frees the tasks waiting on this one, so the work must be in.
 */
import { ConflictError, InvalidError, UpstreamError, type TaskDto } from '@10db/contracts';
import { getProject, getTask } from '@10db/db';
import { networkCall, type DeliveryContext } from '../delivery';
import { githubRepoOf, PrState, pullNumberIn, type PullRequest } from '../github';
import type { MarkDone } from './mark-done';
import type { MergedPullsContext } from './merged-pulls';

export interface MarkByHandDeps {
  readonly ctx: MergedPullsContext & Pick<DeliveryContext, 'state'>;
  readonly markDone: MarkDone;
  /** Ends the read when the daemon stops. */
  readonly signal: AbortSignal;
}

/** A pull request's own address, from that of any of its pages (`/files`, `#issuecomment-…`). */
function pullAddress(given: string): string {
  const url = new URL(given);
  const path = /^\/[^/]+\/[^/]+\/pull\/\d+/.exec(url.pathname)?.[0];
  return path === undefined ? given : `${url.origin}${path}`;
}

export function createMarkByHand({ ctx, markDone, signal }: MarkByHandDeps): MarkDone {
  async function repoOf(task: TaskDto): Promise<string> {
    const { repoPath } = getProject(ctx.state.db, task.projectId);
    // A checkout with no origin is asked for no push URL, which would raise a trust card.
    const repo =
      (await ctx.git.remoteUrl(repoPath, 'origin')) === null
        ? null
        : githubRepoOf(await ctx.git.pinnedPushUrl(repoPath));
    if (repo === null)
      throw new ConflictError("This task's project isn't on GitHub, so no pull request did it");
    return repo;
  }

  async function read(repo: string, ref: string): Promise<PullRequest | null> {
    try {
      return await ctx.gh.prView({ repo, ref }, networkCall(ctx, signal));
    } catch (error) {
      throw new UpstreamError(
        `Couldn't read ${ref} from GitHub: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return async (taskId, prUrl) => {
    const task = getTask(ctx.state.db, taskId);
    const repo = await repoOf(task);
    const address = pullAddress(prUrl);
    if (pullNumberIn(repo, address) === null)
      throw new InvalidError(`${prUrl} isn't a pull request of ${repo}`);
    const pr = await read(repo, address);
    if (pr === null) throw new InvalidError(`GitHub has no pull request at ${address}`);
    if (pr.state !== PrState.Merged)
      throw new ConflictError(`${pr.url} hasn't merged, so the task isn't done yet`);
    const { baseBranch } = getProject(ctx.state.db, task.projectId);
    const lands = task.landing.kind === 'branch' ? task.landing.branch : baseBranch;
    if (pr.baseRef !== null && pr.baseRef !== lands && pr.baseRef !== baseBranch)
      throw new ConflictError(
        `${pr.url} merged into ${pr.baseRef}, not ${lands}. Name the pull request that brought the work there`,
      );
    return markDone(taskId, pr.url);
  };
}
