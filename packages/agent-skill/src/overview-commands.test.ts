import { mintId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { httpApi, runCommand, type CommandDeps } from './index';

const PROJECT = mintId('Project');
const BATCH = mintId('Batch');
const PRIVATE = 'PRIVATE-xyz';
const AT = '2026-01-01T00:00:00.000Z';

const project = {
  id: PROJECT,
  name: 'alpha',
  repoPath: '/repo',
  areas: [],
  delivery: 'pr',
  baseBranch: 'main',
  landing: 'pr',
  landingBranch: null,
  accountId: null,
  fallbackAccountId: null,
  defaultRigor: null,
  flakeQuarantineAfter: null,
  gateCommand: null,
  changedCheckCommand: null,
  precheckCommand: null,
  prTitlePrefix: null,
  maxLanes: null,
  workspaceMode: 'shared',
  sandboxLoopback: null,
  sandboxDocker: null,
  hazards: [],
};

const batch = {
  id: BATCH,
  title: 'Followed',
  state: 'OPEN',
  branch: null,
  baseBranch: 'main',
  prUrl: null,
  pr: null,
  prRequired: null,
  prMergeBlocked: null,
  landingProtection: null,
  landingInLine: false,
  ciFixOf: null,
  ciFixHead: null,
  ciStopped: null,
  failure: null,
  notices: [],
  createdAt: AT,
  updatedAt: AT,
};

const run = {
  id: mintId('Workstream'),
  taskId: mintId('Task'),
  taskTitle: PRIVATE,
  projectId: PROJECT,
  batchId: BATCH,
  state: 'QUEUED',
  attempt: 0,
  stepIndex: 0,
  wait: null,
  notice: null,
  pausedUntil: null,
  lastActivityAt: null,
  createdAt: AT,
  updatedAt: AT,
};

/** Runs `batch --runs` against an app whose run list answers `body`; what it printed, or the error's words. */
async function runsWith(body: string) {
  const lines: string[] = [];
  const answers = (path: string) =>
    path === '/projects'
      ? JSON.stringify([project])
      : path === '/workstreams'
        ? body
        : JSON.stringify([batch]);
  const deps: CommandDeps = {
    // The network is the boundary: a fake fetch stands in for the app.
    api: httpApi({ base: 'http://127.0.0.1:1', token: 't' }, null, (input) => {
      const { pathname } = new URL(new Request(input).url);
      return Promise.resolve(new Response(answers(pathname), { status: 200 }));
    }),
    out: (line) => lines.push(line),
    cwd: '/',
    git: () => null,
    readFile: () => '',
    realpath: (path) => path,
    fileSize: () => 0,
  };
  try {
    await runCommand(['batch', 'alpha', BATCH, '--runs'], deps);
    return { out: lines.join('\n') };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), out: lines.join('\n') };
  }
}

const UNREADABLE =
  'The 10db app answered the runs in a form this skill does not read, so nothing is printed.';
const ELSEWHERE = '10db answered with runs of another batch or project; nothing is printed.';

describe('batch --runs', () => {
  // Value: protects=a run list is printed only when it reads whole and every run is of the confirmed batch and
  // project; fails_when=a stray, half-shaped or cut-off answer prints a list, or its text reaches the agent;
  // why_new=project scoping at the skill's boundary (permissions, core); no_claim=a list that reads is complete;
  // agent-skill-overview.test.ts covers that against the daemon.
  const rows: { name: string; body: string; error: string }[] = [
    {
      name: "another batch's run",
      body: JSON.stringify([run, { ...run, batchId: mintId('Batch') }]),
      error: ELSEWHERE,
    },
    {
      name: "another project's run",
      body: JSON.stringify([{ ...run, projectId: mintId('Project') }]),
      error: ELSEWHERE,
    },
    {
      name: 'a run with no batch field',
      body: JSON.stringify([{ ...run, batchId: undefined }]),
      error: UNREADABLE,
    },
    {
      name: 'a malformed run ID',
      body: JSON.stringify([run, { ...run, id: PRIVATE }]),
      error: UNREADABLE,
    },
    { name: 'no list', body: JSON.stringify({ runs: [] }), error: UNREADABLE },
    { name: 'a cut-off answer', body: JSON.stringify([run]).slice(0, -1), error: UNREADABLE },
  ];
  it.each(rows)('answers $name in fixed words and prints nothing', async ({ body, error }) => {
    expect(await runsWith(body)).toEqual({ error, out: '' });
  });
});
