import { mintId, PICTURE_SUMMARY_LIMITATIONS } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { PRIVATE, runAgainst } from './fake-app';

const TASK = mintId('Task');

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
  const { out, error } = await runAgainst(['pictures', TASK], () => new Response(body, { status }));
  return { error, out };
}

describe('pictures', () => {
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
