import { CommitSha } from '@10db/contracts';
import { z } from 'zod';
import type { Clock } from '../clock';
import { REPOSITORY } from './build-info';
import type { SelfUpdateDeps } from './self-update';

/** How long an answer about the latest release stands: releases are days apart, and most apps only wait for one. */
const RELEASE_FRESH_MS = 60 * 60_000;
const TIMEOUT_MS = 30_000;
/** How long the API is left alone once it has refused: its limit is by the hour and shared by a network. */
const LIMITED_MS = 10 * 60_000;

const LIMITED = 'GitHub is limiting requests from this network';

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
 * of the API once per pair, whose answer never changes.
 */
export function createPublishedRelease(deps: {
  readonly fetch: typeof fetch;
  readonly clock: Clock;
}): Pick<SelfUpdateDeps, 'headOf' | 'isAhead' | 'commitSubjects'> {
  let latest: { readonly commit: string; readonly at: number } | null = null;
  const compared = new Map<string, Comparison | null>();
  let limitedUntil = 0;

  async function read(url: string): Promise<unknown> {
    let response: Response;
    try {
      response = await deps.fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
      throw new PublishedReleaseError('GitHub could not be reached', { cause: error });
    }
    if (response.ok) {
      try {
        return await response.json();
      } catch (error) {
        throw new PublishedReleaseError("GitHub's answer could not be read", { cause: error });
      }
    }
    await response.body?.cancel();
    // A commit GitHub does not have, or cannot compare with: an answer, not an error to retry.
    if (response.status === 404 || response.status === 422) return null;
    if (response.status === 403 || response.status === 429) {
      limitedUntil = deps.clock.now().getTime() + LIMITED_MS;
      throw new PublishedReleaseError(LIMITED);
    }
    throw new PublishedReleaseError(`GitHub answered HTTP ${String(response.status)}`);
  }

  /** How `head` compares with `base`; null when GitHub does not know one of them. */
  async function compare(repo: string, base: string, head: string): Promise<Comparison | null> {
    if (!CommitSha.safeParse(base).success || !CommitSha.safeParse(head).success)
      throw new PublishedReleaseError('a commit to compare is not a full commit SHA');
    const url = `https://api.github.com/repos/${checked(repo)}/compare/${base}...${head}`;
    const known = compared.get(url);
    if (known !== undefined) return known;
    if (deps.clock.now().getTime() < limitedUntil) throw new PublishedReleaseError(LIMITED);
    const answer = await read(url);
    const comparison = answer === null ? null : Comparison.safeParse(answer);
    if (comparison?.success === false)
      throw new PublishedReleaseError('GitHub answered something that is not a comparison');
    const result = comparison?.data ?? null;
    compared.set(url, result);
    return result;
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
