import { describe, expect, it } from 'vitest';
import { createGh, type GhExec } from './gh';

interface CheckRun {
  readonly name: string;
  readonly suite: number;
  /** Absent while the check has not finished. */
  readonly conclusion?: string;
}

interface WorkflowRun {
  readonly suite: number;
  readonly sha: string;
  readonly number: number;
  /** Absent while the run has not finished. */
  readonly conclusion?: string;
}

/** GitHub's three reads of a base branch with one workflow, `commits` newest first. */
function github(
  commits: readonly { readonly sha: string; readonly checks: readonly CheckRun[] }[],
  runs: readonly WorkflowRun[],
): GhExec {
  const answer = (path: string): unknown => {
    if (path.includes('/commits?')) return commits.map(({ sha }) => ({ sha }));
    if (path.includes('/actions/runs?'))
      return {
        workflow_runs: runs.map((run) => ({
          workflow_id: 7,
          event: 'push',
          check_suite_id: run.suite,
          head_sha: run.sha,
          run_number: run.number,
          status: run.conclusion === undefined ? 'queued' : 'completed',
          conclusion: run.conclusion ?? null,
        })),
      };
    const commit = commits.find(({ sha }) => path.includes(`/commits/${sha}/`));
    return {
      check_runs: (commit?.checks ?? []).map((check) => ({
        name: check.name,
        check_suite: { id: check.suite },
        status: check.conclusion === undefined ? 'queued' : 'completed',
        conclusion: check.conclusion ?? null,
      })),
    };
  };
  return (args) =>
    Promise.resolve({
      exitCode: 0,
      stdout: `HTTP/2.0 200 OK\r\n\r\n${JSON.stringify(answer(args.at(-1) ?? ''))}`,
      stderr: '',
    });
}

const read = async (exec: GhExec) => {
  const base = await createGh(exec).baseChecks(
    { repo: 'acme/widgets', branch: 'build' },
    { env: {}, timeoutMs: 1000 },
  );
  return Object.fromEntries(base.checks);
};

/** A cancelled run: one job was cancelled and the job that sums up the others failed. */
const cancelled: readonly CheckRun[] = [
  { name: 'test', suite: 1, conclusion: 'cancelled' },
  { name: 'gate', suite: 1, conclusion: 'failure' },
];
const green: readonly CheckRun[] = [
  { name: 'test', suite: 0, conclusion: 'success' },
  { name: 'gate', suite: 0, conclusion: 'success' },
];

describe("a base branch's checks", () => {
  it('are being checked, not red, when a newer run cancelled the last one', async () => {
    // The newer run is queued and has no jobs yet.
    const commits = [
      { sha: 'new', checks: [] },
      { sha: 'old', checks: cancelled },
    ];
    const runs = [
      { suite: 2, sha: 'new', number: 2 },
      { suite: 1, sha: 'old', number: 1, conclusion: 'cancelled' },
    ];
    expect(await read(github(commits, runs))).toEqual({ test: 'checking', gate: 'checking' });
    // Over a green result, a queued run says nothing against the base.
    const over = [...commits, { sha: 'older', checks: green }];
    expect(
      await read(
        github(over, [...runs, { suite: 0, sha: 'older', number: 0, conclusion: 'success' }]),
      ),
    ).toEqual({});
  });

  it('read cancelled, not failed, when no newer run replaced the cancelled one', async () => {
    const commits = [
      { sha: 'new', checks: cancelled },
      { sha: 'old', checks: green },
    ];
    const runs = [
      { suite: 1, sha: 'new', number: 2, conclusion: 'cancelled' },
      { suite: 0, sha: 'old', number: 1, conclusion: 'success' },
    ];
    expect(await read(github(commits, runs))).toEqual({ test: 'cancelled', gate: 'cancelled' });
  });
});
