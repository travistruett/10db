import { CommitSha } from '@10db/contracts';
import { z } from 'zod';
import type { Clock } from '../clock';
import { REPOSITORY } from './build-info';
import type { SelfUpdateDeps } from './self-update';

/** How long an answer about the latest release stands: releases are days apart, and most apps only wait for one. */
const RELEASE_FRESH_MS = 60 * 60_000;
const TIMEOUT_MS = 30_000;

/** Written beside each release's DMG by `.github/workflows/release.yml`. */
const PublishedRelease = z.object({ commit: CommitSha });

const Comparison = z.object({
  status: z.enum(['ahead', 'behind', 'identical', 'diverged']),
  commits: z.array(z.object({ commit: z.object({ message: z.string() }) })),
});
type Comparison = z.infer<typeof Comparison>;

export class PublishedReleaseError extends Error {
  override readonly name = 'PublishedReleaseError';
}

/**
 * What an app installed from a release asks GitHub, with no account and no gh: somebody who downloaded
 * 10db may have neither. The latest release's commit is read from its `release.json` download, which
 * GitHub's hourly limit on requests without an account does not count; how two commits compare is asked
 * of the API once per pair.
 */
export function createPublishedRelease(deps: {
  readonly fetch: typeof fetch;
  readonly clock: Clock;
}): Pick<SelfUpdateDeps, 'headOf' | 'isAhead' | 'commitSubjects'> {
  let latest: { readonly commit: string; readonly at: number } | null = null;
  let compared: { readonly url: string; readonly comparison: Comparison | null } | null = null;

  async function read(url: string): Promise<unknown> {
    let response: Response;
    try {
      response = await deps.fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (response.ok) return await response.json();
    } catch (error) {
      throw new PublishedReleaseError('GitHub could not be reached', { cause: error });
    }
    // A commit GitHub does not have, or cannot compare with: an answer, not an error to retry.
    if (response.status === 404 || response.status === 422) return null;
    throw new PublishedReleaseError(`GitHub answered HTTP ${String(response.status)}`);
  }

  /** How `head` compares with `base`; null when GitHub does not know one of them. */
  async function compare(repo: string, base: string, head: string): Promise<Comparison | null> {
    if (!CommitSha.safeParse(base).success || !CommitSha.safeParse(head).success)
      throw new PublishedReleaseError('a commit to compare is not a full commit SHA');
    const url = `https://api.github.com/repos/${checked(repo)}/compare/${base}...${head}`;
    if (compared?.url === url) return compared.comparison;
    const answer = await read(url);
    const comparison = answer === null ? null : Comparison.safeParse(answer);
    if (comparison?.success === false)
      throw new PublishedReleaseError('GitHub answered something that is not a comparison');
    compared = { url, comparison: comparison?.data ?? null };
    return compared.comparison;
  }

  return {
    async headOf(repo) {
      const now = deps.clock.now().getTime();
      if (latest !== null && now - latest.at < RELEASE_FRESH_MS) return latest.commit;
      const release = PublishedRelease.safeParse(
        await read(`https://github.com/${checked(repo)}/releases/latest/download/release.json`),
      );
      if (!release.success)
        throw new PublishedReleaseError(`${repo} has no published release 10db can read`);
      latest = { commit: release.data.commit, at: now };
      return latest.commit;
    },
    async isAhead(repo, base, head) {
      return (await compare(repo, base, head))?.status === 'ahead';
    },
    async commitSubjects(repo, base, head) {
      const comparison = await compare(repo, base, head);
      return (comparison?.commits ?? []).map(({ commit }) => commit.message.split('\n')[0] ?? '');
    },
  };
}

function checked(repo: string): string {
  if (!REPOSITORY.test(repo))
    throw new PublishedReleaseError(`'${repo}' is not a GitHub repository name`);
  return repo;
}
