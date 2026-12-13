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
  projectId: PROJECT,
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

/** What the batch list answers: its default form, and with all of history. */
interface Lists {
  readonly recent: object[];
  readonly history?: object[];
}

/**
 * Runs `batch --runs` against an app whose run list answers `body` and batch list `lists`; what it printed,
 * or the error's words.
 */
async function runsWith(body: string, lists: Lists = { recent: [batch] }) {
  const lines: string[] = [];
  const answers = ({ pathname, searchParams }: URL) =>
    pathname === '/projects'
      ? JSON.stringify([project])
      : pathname === '/workstreams'
        ? body
        : JSON.stringify(searchParams.has('history') ? (lists.history ?? []) : lists.recent);
  const deps: CommandDeps = {
    // The network is the boundary: a fake fetch stands in for the app.
    api: httpApi({ base: 'http://127.0.0.1:1', token: 't' }, null, (input) => {
      const url = new URL(new Request(input).url);
      return Promise.resolve(new Response(answers(url), { status: 200 }));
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
const FOREIGN_BATCH = '10db answered with a batch of another project; nothing is printed.';
const TWICE = '10db answered with the same run more than once; nothing is printed.';

const ROOT = mintId('Batch');
const foreign = (record: object) => ({
  ...record,
  projectId: mintId('Project'),
  title: PRIVATE,
});

describe('batch --runs', () => {
  // Value: protects=a run list is printed only when it reads whole, names each run once, and every run and
  // batch record is of the confirmed batch and project; fails_when=a stray, repeated, half-shaped or cut-off
  // answer prints a list, or its text reaches the agent; why_new=project scoping at the skill's boundary
  // (permissions, core); no_claim=a list that reads is complete; agent-skill-overview.test.ts covers that,
  // and repeated tasks and an empty list, against the daemon.
  const rows: { name: string; body: string; lists?: Lists; error: string }[] = [
    {
      name: "a batch labelled as another project's",
      body: JSON.stringify([run]),
      lists: { recent: [foreign(batch)] },
      error: FOREIGN_BATCH,
    },
    {
      name: "another project's root batch",
      body: JSON.stringify([run]),
      lists: { recent: [{ ...batch, ciFixOf: ROOT }, foreign({ ...batch, id: ROOT })] },
      error: FOREIGN_BATCH,
    },
    {
      name: "another project's fix batch",
      body: JSON.stringify([run]),
      lists: { recent: [batch, foreign({ ...batch, id: ROOT, ciFixOf: BATCH })] },
      error: FOREIGN_BATCH,
    },
    {
      name: "another project's batch found only in history",
      body: JSON.stringify([run]),
      lists: { recent: [], history: [foreign(batch)] },
      error: FOREIGN_BATCH,
    },
    { name: 'a run listed twice', body: JSON.stringify([run, run]), error: TWICE },
    {
      name: 'one run ID under two tasks',
      body: JSON.stringify([run, { ...run, taskId: mintId('Task'), state: 'DONE' }]),
      error: TWICE,
    },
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
  it.each(rows)('answers $name in fixed words and prints nothing', async (row) => {
    expect(await runsWith(row.body, row.lists)).toEqual({ error: row.error, out: '' });
  });
});
