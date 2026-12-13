import { mintId, PICTURE_SUMMARY_LIMITATIONS } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { httpApi, runCommand, type CommandDeps } from './index';

const TASK = mintId('Task');
const PRIVATE = 'PRIVATE-xyz';

const summary = {
  format: 1,
  taskId: TASK,
  projectId: mintId('Project'),
  readAt: '2026-01-01T00:00:00.000Z',
  recorded: { befores: 0, afters: 0, reportedRoutes: null, qaAnswer: null },
  verdict: { state: 'none' },
  outlook: { state: 'none', cause: 'names_no_page', projectWide: false },
  limitations: [...PICTURE_SUMMARY_LIMITATIONS],
};

const UNREADABLE = 'The 10db app answered pictures in a form this skill does not read.';

/** Runs `pictures` against an app that answers `status` and `body`; what it printed, or the error's words. */
async function picturesWith(status: number, body: string) {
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
    await runCommand(['pictures', TASK], deps);
    return { out: lines.join('\n') };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), out: lines.join('\n') };
  }
}

describe('pictures', () => {
  // Value: protects=the CLI prints only a summary its strict contract reads, for the task asked about, and turns
  // every refusal into fixed words; fails_when=an extra field, another format or another task's summary is
  // printed, or a server body or message reaches the agent; why_new=parser at the skill's boundary (core);
  // no_claim=a summary that parses is printed whole; agent-skill-pictures.test.ts covers that against the daemon.
  const rows: { name: string; status: number; body: string; error: string }[] = [
    {
      name: 'an extra field',
      status: 200,
      body: JSON.stringify({ ...summary, route: PRIVATE }),
      error: UNREADABLE,
    },
    {
      name: 'format 2',
      status: 200,
      body: JSON.stringify({ ...summary, format: 2 }),
      error: UNREADABLE,
    },
    {
      name: "another task's summary",
      status: 200,
      body: JSON.stringify({ ...summary, taskId: mintId('Task') }),
      error: UNREADABLE,
    },
    { name: 'a body that is not JSON', status: 200, body: PRIVATE, error: UNREADABLE },
    { name: 'a 404', status: 404, body: PRIVATE, error: 'No task has that ID.' },
    {
      name: 'a 403',
      status: 403,
      body: PRIVATE,
      error: 'This 10db app refuses the pictures read; update the app.',
    },
    {
      name: 'a skill-version refusal',
      status: 409,
      body: JSON.stringify({ error: 'skill_version', message: PRIVATE }),
      error: "This 10db-task skill isn't the one this 10db app ships. Restart 10db to update it.",
    },
    {
      name: 'a 500',
      status: 500,
      body: PRIVATE,
      error: 'The 10db app could not answer the pictures read.',
    },
  ];
  it.each(rows)(
    'answers $name in fixed words and prints nothing',
    async ({ status, body, error }) => {
      expect(await picturesWith(status, body)).toEqual({ error, out: '' });
    },
  );
});
