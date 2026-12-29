import { ConflictError, InvalidError } from '@10db/contracts';
import type { Git, NetworkCall } from '../git';
import { PrMergeable, type Gh, type PrState, type RequiredChecks } from '../github';
import { pinnedRepo } from './git-steps';

// A chat's read of its pull request's checks. `gh` has no sign-in inside a session's sandbox, so 10db reads them.

export interface PullRequestChecksDeps {
  readonly git: Pick<Git, 'currentBranch' | 'pinnedPushUrl'>;
  readonly gh: Pick<Gh, 'prStatus' | 'prChecks'>;
  /** How a call to GitHub is made: in the login environment, bounded in time. */
  readonly net: () => NetworkCall;
}

export interface PullRequestChecks {
  readonly url: string;
  readonly state: PrState;
  /** Every check on the pull request's head, required or not. */
  readonly checks: RequiredChecks;
  /** The branch conflicts with its base, where GitHub starts no run. */
  readonly conflicts: boolean;
  /** GitHub holds the merge, and not for a review: a required check may not have reported yet. */
  readonly blocked: boolean;
}

/**
 * The checks of pull request `number` of the repository `folder`'s pinned origin names, or with null of the
 * pull request of the branch `folder` is on.
 */
export async function readPullRequestChecks(
  deps: PullRequestChecksDeps,
  folder: string,
  number: number | null,
  signal?: AbortSignal,
): Promise<PullRequestChecks> {
  const slug = await pinnedRepo(deps.git, folder);
  const ref =
    number === null
      ? await deps.git.currentBranch(folder)
      : `https://github.com/${slug}/pull/${String(number)}`;
  if (ref === null)
    throw new ConflictError('This folder is on no branch, so name the pull request by number.');
  const call = { ...deps.net(), ...(signal === undefined ? {} : { signal }) };
  const status = await deps.gh.prStatus({ repo: slug, ref }, call);
  if (status === null)
    throw new InvalidError(
      number === null
        ? `${slug} has no pull request for ${ref}`
        : `${slug} has no pull request #${String(number)}`,
    );
  return {
    url: status.url,
    state: status.state,
    checks: await deps.gh.prChecks({ repo: slug, url: status.url }, call),
    conflicts: status.mergeable === PrMergeable.Conflicting,
    blocked: status.blockedOnChecks,
  };
}
