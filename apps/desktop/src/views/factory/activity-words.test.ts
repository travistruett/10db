import { describe, expect, it } from 'vitest';
import { headlineOf, noticeParts } from './activity-words';

// The lines are the daemon's own (`apps/daemon/src`), each with a task named `Say "hi"`.
const TITLE = 'Say "hi"';

describe('headlineOf', () => {
  it.each([
    [`${TITLE} touched Migrations, Contracts and API`, 'Touched Migrations, Contracts and API'],
    [`${TITLE} was resized`, 'Resized'],
    [`${TITLE} gained QA`, 'Now runs QA too'],
    [`${TITLE}: a request no lane can do was refused`, 'A request no lane can do was refused'],
    [`"${TITLE}" is held on files you wrote: a.ts`, 'Held on files you wrote: a.ts'],
    [`"${TITLE}" is done: https://github.com/o/r/pull/12 did it`, 'Done: #12 did it'],
    [`"${TITLE}" is done by https://github.com/o/r/pull/12.`, 'Done by #12.'],
    [`Working out why "${TITLE}" stopped`, 'Working out why it stopped'],
    [`Couldn't finish "${TITLE}"`, "Couldn't finish it"],
    ['Session ended without the requested handoff', 'Session ended without the requested handoff'],
    // Another task's title is no subject of this one.
    [`${TITLE}!s cousin was resized`, `${TITLE}!s cousin was resized`],
  ])('%s', (line, headline) => {
    expect(headlineOf(line, TITLE)).toBe(headline);
  });
});

it('leaves a one-word title that a line could start with by itself', () => {
  expect(headlineOf('Session ended early', 'Session')).toBe('Session ended early');
});

describe('noticeParts', () => {
  it('cuts out links and paths, and leaves the words and punctuation around them whole', () => {
    const body =
      'Failing:\n- gate: https://github.com/o/r/pull/12.\nSaved (/Users/me/a_b) and `git  x`, src/a.ts; and/or 1/2 $1.';
    expect(noticeParts(body)).toEqual([
      { kind: 'text', text: 'Failing:\n- gate: ' },
      { kind: 'link', url: 'https://github.com/o/r/pull/12' },
      { kind: 'text', text: '.\nSaved (' },
      { kind: 'code', text: '/Users/me/a_b' },
      { kind: 'text', text: ') and ' },
      { kind: 'code', text: 'git  x' },
      { kind: 'text', text: ', ' },
      { kind: 'code', text: 'src/a.ts' },
      { kind: 'text', text: '; and/or 1/2 $1.' },
    ]);
  });
});
