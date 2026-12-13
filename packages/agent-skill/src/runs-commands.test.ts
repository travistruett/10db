import { mintId, QueueWaitKind } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { httpApi, runCommand, type CommandDeps } from './index';

const ASKED = mintId('Workstream');
const PRIVATE = 'PRIVATE-xyz';
const AT = '2026-01-01T00:00:00.000Z';

const wait = {
  kind: QueueWaitKind.Dependency,
  line: `for ${PRIVATE} to finish`,
  endless: false,
  since: AT,
  on: { taskId: mintId('Task'), workstreamId: null },
};

/** A run as `GET /workstreams/:id` answers it, as far as the three views read one. */
const run = {
  id: ASKED,
  taskId: mintId('Task'),
  taskTitle: PRIVATE,
  projectId: mintId('Project'),
  batchId: mintId('Batch'),
  state: 'QUEUED',
  attempt: 0,
  stepIndex: 0,
  steps: [],
  wait,
  notice: { key: 'claim', tone: 'info', line: PRIVATE, body: PRIVATE },
  pausedUntil: null,
};

/** Runs `workstream` against an app answering `body`; what it printed and the error's words. */
async function workstreamWith(body: string, flags: readonly string[], status = 200) {
  const lines: string[] = [];
  const deps: CommandDeps = {
    // The network is the boundary: a fake fetch stands in for the app.
    api: httpApi({ base: 'http://127.0.0.1:1', token: 't' }, null, () =>
      Promise.resolve(new Response(body, { status })),
    ),
    out: (line) => lines.push(line),
    cwd: '/',
    git: () => null,
    readFile: () => '',
    realpath: (path) => path,
    fileSize: () => 0,
  };
  try {
    await runCommand(['workstream', ASKED, ...flags], deps);
    return { error: null, out: lines.join('\n') };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), out: lines.join('\n') };
  }
}

const OTHER_RUN = '10db answered with another run than the one asked for; nothing is printed.';
const UNREADABLE =
  'The 10db app answered the run in a form this skill does not read, so nothing is printed.';

describe('workstream', () => {
  // Value: protects=no view passes off another run as the one asked for; fails_when=a view prints a reply
  // for a different run ID, or its words name that run; why_new=project scoping at the skill's boundary
  // (permissions, core); no_claim=the daemon ever answers so.
  it.each([[[]], [['--review']], [['--wait']]])(
    'refuses another run whole with %j',
    async (flags) => {
      const other = JSON.stringify({ ...run, id: mintId('Workstream') });
      expect(await workstreamWith(other, flags)).toEqual({ error: OTHER_RUN, out: '' });
    },
  );

  // Value: protects=a run is never reported as not waiting on a reply that doesn't say so;
  // fails_when=a missing or malformed wait, pause or notice reads as none, or a server's words are shown;
  // why_new=core pure rule over what an agent follows a wait by; no_claim=the daemon's own wait is right.
  const rows: { name: string; body: string; status?: number; error?: string }[] = [
    { name: 'no wait field', body: JSON.stringify({ ...run, wait: undefined }) },
    { name: 'no notice field', body: JSON.stringify({ ...run, notice: undefined }) },
    { name: 'no pause field', body: JSON.stringify({ ...run, pausedUntil: undefined }) },
    { name: 'no batch field', body: JSON.stringify({ ...run, batchId: undefined }) },
    {
      name: 'a wait with no target field',
      body: JSON.stringify({ ...run, wait: { ...wait, on: undefined } }),
    },
    {
      name: 'a target with no run field',
      body: JSON.stringify({ ...run, wait: { ...wait, on: { taskId: wait.on.taskId } } }),
    },
    {
      name: 'an unknown wait kind',
      body: JSON.stringify({ ...run, wait: { ...wait, kind: PRIVATE } }),
    },
    { name: 'a cut-off answer', body: JSON.stringify(run).slice(0, -1) },
    {
      name: 'a failed read',
      body: PRIVATE,
      status: 500,
      error: 'The 10db app could not answer the run read.',
    },
    { name: 'an unknown run', body: PRIVATE, status: 404, error: 'No run has that ID.' },
  ];
  it.each(rows)('--wait answers $name in fixed words and prints nothing', async (row) => {
    expect(await workstreamWith(row.body, ['--wait'], row.status)).toEqual({
      error: row.error ?? UNREADABLE,
      out: '',
    });
  });
});
