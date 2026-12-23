import { CommitSha } from '@10db/contracts';
import { z } from 'zod';
import {
  createConditionalGet,
  GhError,
  GhFailure,
  ghFailureOf,
  type GhCall,
  type GhExec,
} from '../github';
import { REPOSITORY } from './build-info';

/** The media type GitHub answers with a commit's SHA alone. */
const SHA_ONLY = 'application/vnd.github.sha';

/**
 * The commit at the head of `main` on GitHub for an `owner/name` repository, through gh. Rejects when
 * gh fails or answers anything but a commit SHA, so a captive portal or an error page is no commit.
 * A head that has not moved costs nothing of the rate limit.
 */
export function githubHeadOfMain(
  exec: GhExec,
  call: () => GhCall,
): (repo: string) => Promise<string> {
  const get = createConditionalGet(exec);
  return async (repo) => {
    if (!REPOSITORY.test(repo)) throw new Error(`'${repo}' is not a GitHub repository name`);
    const path = `repos/${repo}/commits/main`;
    const result = await get({ path, accept: SHA_ONLY }, call());
    if (result.exitCode !== 0) throw ghFailureOf(['api', path], result);
    const sha = CommitSha.safeParse(result.stdout.trim());
    if (!sha.success) {
      throw new GhError(
        GhFailure.Failed,
        `GitHub answered something that is not a commit for main of ${repo}`,
      );
    }
    return sha.data;
  };
}

const LatestRelease = z.object({ tag_name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/) });

/**
 * The commit of the latest published release of an `owner/name` repository, through gh: what an app
 * installed from a release follows. Rejects as `githubHeadOfMain` does, and costs nothing of the rate
 * limit until a release is published.
 */
export function githubHeadOfRelease(
  exec: GhExec,
  call: () => GhCall,
): (repo: string) => Promise<string> {
  const get = createConditionalGet(exec);
  return async (repo) => {
    if (!REPOSITORY.test(repo)) throw new Error(`'${repo}' is not a GitHub repository name`);
    const read = async (path: string, accept?: string): Promise<string> => {
      const result = await get(accept === undefined ? { path } : { path, accept }, call());
      if (result.exitCode !== 0) throw ghFailureOf(['api', path], result);
      return result.stdout.trim();
    };
    const unusable = (what: string): GhError =>
      new GhError(GhFailure.Failed, `GitHub answered something that is not ${what} of ${repo}`);
    let answer: unknown;
    try {
      answer = JSON.parse(await read(`repos/${repo}/releases/latest`));
    } catch (error) {
      if (error instanceof SyntaxError) throw unusable('the latest release');
      throw error;
    }
    const release = LatestRelease.safeParse(answer);
    if (!release.success) throw unusable('the latest release');
    const sha = CommitSha.safeParse(
      await read(`repos/${repo}/commits/${release.data.tag_name}`, SHA_ONLY),
    );
    if (!sha.success) throw unusable(`the commit of ${release.data.tag_name}`);
    return sha.data;
  };
}

const Subjects = z.array(z.string());

/**
 * The subject lines of the commits `head` holds and `base` does not, as far as one page of GitHub's
 * comparison lists them. Rejects when GitHub can't be asked or answers something else.
 */
export function githubCommitSubjects(
  exec: GhExec,
  call: () => GhCall,
): (repo: string, base: string, head: string) => Promise<readonly string[]> {
  return async (repo, base, head) => {
    const path = comparePath(repo, base, head);
    const args = ['api', path, '--jq', '[.commits[].commit.message | split("\\n")[0]]'];
    const result = await exec(args, call());
    if (result.exitCode !== 0) throw ghFailureOf(args, result);
    return Subjects.parse(JSON.parse(result.stdout));
  };
}

function comparePath(repo: string, base: string, head: string): string {
  if (!REPOSITORY.test(repo)) throw new Error(`'${repo}' is not a GitHub repository name`);
  if (!CommitSha.safeParse(base).success || !CommitSha.safeParse(head).success) {
    throw new Error('a commit to compare is not a full commit SHA');
  }
  return `repos/${repo}/compare/${base}...${head}`;
}

const COMPARISON = new Set(['ahead', 'behind', 'identical', 'diverged']);
/** gh's words for a commit GitHub does not have, or cannot compare with: not an error to retry. */
const UNKNOWN_COMMIT = /HTTP (404|422)/;

/**
 * Whether `head` is ahead of `base` in the repository: it holds every commit of `base` and more. A
 * build installed from another branch, or from a commit nobody pushed, is not behind main, and main
 * is not an update for it; a build older than the running one is no update either. Rejects when
 * GitHub can't be asked or answers something else, so the check is tried again. An answer about two
 * commits is kept: they compare the same way until main moves to another.
 */
export function githubMainIsAhead(
  exec: GhExec,
  call: () => GhCall,
): (repo: string, base: string, head: string) => Promise<boolean> {
  let last: { readonly path: string; readonly ahead: boolean } | null = null;
  return async (repo, base, head) => {
    const path = comparePath(repo, base, head);
    if (last?.path === path) return last.ahead;
    const args = ['api', path, '--jq', '.status'];
    const result = await exec(args, call());
    if (result.exitCode !== 0) {
      if (!UNKNOWN_COMMIT.test(result.stderr)) throw ghFailureOf(args, result);
      last = { path, ahead: false };
      return false;
    }
    const status = result.stdout.trim();
    if (!COMPARISON.has(status)) {
      throw new GhError(
        GhFailure.Failed,
        `GitHub answered something that is not a comparison for main of ${repo}`,
      );
    }
    last = { path, ahead: status === 'ahead' };
    return last.ahead;
  };
}
