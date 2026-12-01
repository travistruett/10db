import { outboundFetch } from '../outbound';
import { ReleaseSource, type TopicRelease } from '@10db/contracts';
import { z } from 'zod';
import { RELEASE_VERSION } from './release-check';

// Reads the latest version of what an on-release topic watches from a public feed. The response is untrusted
// text: only a version that matches `RELEASE_VERSION` is kept, and nothing else of it is used.

/** A feed that could not be read or answered with something that is not a version. */
export class ReleaseFeedError extends Error {
  override readonly name = 'ReleaseFeedError';
}

export type ReleaseFeed = (release: TopicRelease) => Promise<{ readonly version: string }>;

const Version = z.string().regex(RELEASE_VERSION);
const GithubLatest = z.object({ tag_name: Version });
const NpmLatest = z.object({ version: Version });

/** The version of a GitHub `releases/latest` body. */
export function parseGithubLatest(body: unknown): string {
  const parsed = GithubLatest.safeParse(body);
  if (!parsed.success) throw new ReleaseFeedError('GitHub did not name a usable release tag.');
  return parsed.data.tag_name;
}

/** The version of an npm registry `/latest` body. */
export function parseNpmLatest(body: unknown): string {
  const parsed = NpmLatest.safeParse(body);
  if (!parsed.success) throw new ReleaseFeedError('npm did not name a usable version.');
  return parsed.data.version;
}

const TIMEOUT_MS = 10_000;

/** The real feed: no credential is sent, so GitHub's unauthenticated limit applies. */
export function createReleaseFeed(fetchImpl: typeof fetch = outboundFetch): ReleaseFeed {
  return async (release) => {
    const github = release.source === ReleaseSource.Github;
    const url = github
      ? `https://api.github.com/repos/${release.name}/releases/latest`
      : `https://registry.npmjs.org/${release.name}/latest`;
    let response: Response;
    try {
      response = await fetchImpl(url, {
        headers: { Accept: github ? 'application/vnd.github+json' : 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new ReleaseFeedError(`The ${release.source} feed could not be reached.`, {
        cause: error,
      });
    }
    if (!response.ok)
      throw new ReleaseFeedError(`The ${release.source} feed answered ${String(response.status)}.`);
    // zod checks the shape of the untrusted body just below.
    const body: unknown = await response.json().catch(() => null);
    return { version: github ? parseGithubLatest(body) : parseNpmLatest(body) };
  };
}
