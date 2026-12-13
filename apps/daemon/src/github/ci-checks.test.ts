import { describe, expect, it } from 'vitest';
import { createGh, GhFailure, type GhCall } from './gh';

/**
 * What gh 2.83.2 prints for a head commit with no checks. Captured from the gh binary with a local
 * server standing in for GitHub (`statusCheckRollup: null`), so GitHub's own answer is not shown.
 */
const SPIKE_NO_CHECKS = {
  exitCode: 1,
  stdout: '',
  stderr: "no checks reported on the 'feature' branch\n",
};

const CALL: GhCall = { env: {}, timeoutMs: 1000 };
const PR = { repo: 'owner/repo', url: 'https://github.com/owner/repo/pull/1' };

const readOf = (stderr: string) =>
  createGh(() => Promise.resolve({ ...SPIKE_NO_CHECKS, stderr })).prRequiredChecks(PR, CALL);

const answering = (stdout: unknown) =>
  createGh(() => Promise.resolve({ exitCode: 0, stdout: JSON.stringify(stdout), stderr: '' }));

const STARTED = '2026-01-05T10:00:00Z';
const COMPLETED = '2026-01-05T10:04:00Z';
/** What gh prints for a time it has none of. */
const NO_TIME = '0001-01-01T00:00:00Z';

/** The runs of a passing list: the timed check, and the one that has no times. */
const RUNS = [
  {
    name: 'build',
    skipped: false,
    startedAt: Date.parse(STARTED),
    completedAt: Date.parse(COMPLETED),
  },
  { name: 'docs', skipped: true, startedAt: null, completedAt: null },
];

describe('required checks of a head with no checks', () => {
  it('reads gh’s message as none, and as a failure when anything else is on stderr', async () => {
    await expect(readOf(SPIKE_NO_CHECKS.stderr)).resolves.toMatchObject({ state: 'none' });
    await expect(readOf(`HTTP 502\n${SPIKE_NO_CHECKS.stderr}`)).rejects.toMatchObject({
      kind: GhFailure.Failed,
    });
  });
});

describe('when the required checks ran', () => {
  it('is carried by a passing list from either read, with no time for gh’s zero', async () => {
    const listed = await answering([
      { name: 'build', bucket: 'pass', startedAt: STARTED, completedAt: COMPLETED },
      { name: 'docs', bucket: 'skipping', startedAt: NO_TIME, completedAt: NO_TIME },
    ]).prRequiredChecks(PR, CALL);
    expect(listed.runs).toEqual(RUNS);
    // Only a job that passed is one a rerun can be proven by: a skipped one is left out.
    expect(listed.passed?.map((job) => job.name)).toEqual(['build']);

    const run = (name: string, conclusion: string, startedAt: unknown, completedAt: unknown) => ({
      __typename: 'CheckRun',
      name,
      status: 'COMPLETED',
      conclusion,
      startedAt,
      completedAt,
      isRequired: true,
    });
    const contexts = {
      pageInfo: { hasNextPage: false },
      nodes: [run('build', 'SUCCESS', STARTED, COMPLETED), run('docs', 'SKIPPED', null, null)],
    };
    const pull = {
      url: PR.url,
      state: 'MERGED',
      mergeable: 'UNKNOWN',
      isInMergeQueue: false,
      autoMergeRequest: null,
      commits: { nodes: [{ commit: { statusCheckRollup: { contexts } } }] },
    };
    const watched = await answering({ data: { repository: { p1: pull } } }).watchPullRequests(
      { repo: PR.repo, urls: [PR.url] },
      CALL,
    );
    expect(watched.get(PR.url)).toMatchObject({ required: { state: 'passing', runs: RUNS } });
  });
});
