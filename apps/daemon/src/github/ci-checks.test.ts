import { describe, expect, it } from 'vitest';
import { z } from 'zod';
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

/** A time on the day of the two real jobs: their ends are real, their starts are made up. */
const at = (time: string) => `2026-03-04T09:${time}Z`;
const linkOf = (job: string) => `https://github.com/owner/repo/actions/runs/1/job/${job}`;

/** One Actions job as the batched query answers it. */
const actionsJob = ({
  name = 'test-budget',
  runId,
  job,
  workflow = 'W_ci',
  event = 'pull_request',
  status = 'COMPLETED',
  conclusion = 'FAILURE',
  startedAt,
  completedAt,
}: {
  name?: string;
  runId: string;
  job: string;
  workflow?: string;
  event?: string;
  status?: string;
  conclusion?: string | null;
  startedAt: string | null;
  completedAt: string | null;
}) => ({
  __typename: 'CheckRun',
  name,
  status,
  conclusion,
  startedAt,
  completedAt,
  detailsUrl: linkOf(job),
  isRequired: true,
  checkSuite: { workflowRun: { id: runId, event, workflow: { id: workflow, name: 'CI' } } },
});

const OLD = {
  runId: 'WR_1',
  job: '151014570681',
  startedAt: at('33:10'),
  completedAt: at('34:01'),
};
const NEW = {
  runId: 'WR_2',
  job: '151014830205',
  conclusion: 'SUCCESS',
  startedAt: at('34:20'),
  completedAt: at('34:58'),
};
const THIRD = { runId: 'WR_3', job: '3', startedAt: at('35:10'), completedAt: at('35:40') };
const failed = actionsJob(OLD);
const passed = actionsJob(NEW);
const independent = actionsJob({ ...THIRD, name: 'backend-static', workflow: 'W_static' });
/** The same job answered with no workflow run, as another app's check is. */
const appCheck = (node: ReturnType<typeof actionsJob>) => ({
  ...node,
  checkSuite: { workflowRun: null },
});
/** The same checks without the ids that tell runs apart, so no run can be matched to another. */
const unidentified = (nodes: object[]) =>
  z
    .array(z.looseObject({}))
    .parse(
      JSON.parse(
        JSON.stringify(nodes, (key, value: unknown) => (key === 'id' ? undefined : value)),
      ),
    );

const RECOVERED = { checks: 'passing', failingChecks: [] };
const stands = (name: string, job: string) => ({
  checks: 'failing',
  failingChecks: [{ name, url: linkOf(job) }],
});

/** A head's checks, and what the builder is told of them when that differs from the raw read. */
const SUPERSEDED: [string, object[], object | undefined][] = [
  ['a later run passed it', [failed, passed], RECOVERED],
  ['another check still fails', [failed, passed, independent], stands('backend-static', THIRD.job)],
  [
    'a newer run failed again',
    [failed, passed, actionsJob(THIRD)],
    stands('test-budget', THIRD.job),
  ],
  ['another workflow passed', [failed, actionsJob({ ...NEW, workflow: 'W_other' })], undefined],
  ['another event passed', [failed, actionsJob({ ...NEW, event: 'push' })], undefined],
  ['one run holds both', [failed, actionsJob({ ...NEW, runId: OLD.runId })], undefined],
  ['one run holds two jobs', [failed, passed, actionsJob({ ...NEW, job: '4' })], undefined],
  ['the jobs overlapped', [failed, actionsJob({ ...NEW, startedAt: at('34:01') })], undefined],
  ...[
    { status: 'IN_PROGRESS', conclusion: null, completedAt: null },
    { conclusion: 'CANCELLED' },
    { conclusion: 'SKIPPED' },
    { conclusion: 'NEUTRAL' },
  ].map((over): [string, object[], undefined] => [
    `a run after the pass is ${over.conclusion ?? 'running'}`,
    [failed, passed, actionsJob({ ...THIRD, ...over })],
    undefined,
  ]),
  ['the failure has no workflow run', [appCheck(failed), passed], undefined],
  ['the pass has no workflow run', [failed, appCheck(passed)], undefined],
  [
    'the pass has no workflow id',
    [failed, { ...passed, checkSuite: { workflowRun: { id: NEW.runId, event: 'pull_request' } } }],
    undefined,
  ],
  ['the failure has an empty event', [actionsJob({ ...OLD, event: '' }), passed], undefined],
  ['the failure has no end', [actionsJob({ ...OLD, completedAt: null }), passed], undefined],
  ['the pass has no start', [failed, actionsJob({ ...NEW, startedAt: null })], undefined],
  [
    'the pass has an unreadable end',
    [failed, actionsJob({ ...NEW, completedAt: 'soon' })],
    undefined,
  ],
  [
    'an app check shares the name',
    [failed, passed, appCheck(actionsJob({ ...THIRD, conclusion: 'SUCCESS' }))],
    undefined,
  ],
  [
    'only a commit status of the name passed',
    [
      failed,
      { __typename: 'StatusContext', context: 'test-budget', state: 'SUCCESS', isRequired: false },
    ],
    undefined,
  ],
  ['an entry is unreadable', [failed, passed, { __typename: 'SomethingNew' }], undefined],
];

const watchedHead = async (nodes: object[], state = 'OPEN') => {
  const pull = {
    url: PR.url,
    state,
    mergeable: 'MERGEABLE',
    isInMergeQueue: false,
    autoMergeRequest: null,
    commits: {
      nodes: [
        {
          commit: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes } } },
        },
      ],
    },
  };
  const calls: (readonly string[])[] = [];
  const read = await createGh((args) => {
    calls.push(args);
    return Promise.resolve({
      exitCode: 0,
      stdout: JSON.stringify({ data: { repository: { p1: pull } } }),
      stderr: '',
    });
  }).watchPullRequests({ repo: PR.repo, urls: [PR.url] }, CALL);
  const one = read.get(PR.url);
  if (one === undefined || 'error' in one || one.status === null) throw new Error('not read');
  // The calls are the shared budget's spend: one query, whatever it finds.
  return { status: one.status, required: one.required, calls };
};

describe('a failed check that a later run of it passed', () => {
  it.each(SUPERSEDED)('%s', async (_, nodes, report) => {
    for (const ordered of [nodes, nodes.toReversed()]) {
      const read = await watchedHead(ordered);
      expect(read.status.report).toEqual(report);
      expect(read.calls).toHaveLength(1);
      // Everything a decision reads, and every call made, is what it is when no run can be matched
      // to another.
      const raw = await watchedHead(unidentified(ordered));
      expect(raw.status.report).toBeUndefined();
      expect({ ...read, status: { ...read.status, report: undefined } }).toEqual({
        ...raw,
        status: { ...raw.status, report: undefined },
      });
      expect(read.status.failingChecks).toContainEqual({
        name: 'test-budget',
        url: linkOf(OLD.job),
      });
      expect((await watchedHead(ordered, 'MERGED')).status.report).toBeUndefined();
    }
  });
});
