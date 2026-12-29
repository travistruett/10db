import {
  CHAT_MOVING,
  DeniedBy,
  ToolCallStatus,
  WAITING_FOR_CHOICE,
  type ToolCallView,
} from '@10db/contracts';
import { expect, test } from 'vitest';
import { checkedNote, observedFriction } from './observe';

const base = {
  id: 'call_1',
  title: 'git push https://user:hunter2@example.com/repo',
  startedAt: '2026-12-29T00:00:00.000Z',
  durationMs: 1,
  parentId: null,
  refusal: 'git push https://user:hunter2@example.com/repo is refused',
  deniedBy: DeniedBy.TenDb,
  limit: null,
  soft: null,
  failure: null,
};

const command = (text: string, over: Partial<ToolCallView> = {}): ToolCallView =>
  ({
    ...base,
    harnessTool: 'Bash',
    status: ToolCallStatus.Denied,
    kind: 'command',
    command: text,
    description: null,
    cwd: '/Users/someone/private-client',
    outputTail: '',
    outputBytes: 0,
    exitCode: null,
    ...over,
  }) as ToolCallView;

test('an entry is fixed words and a program name, never what the call carried', () => {
  const texts = [
    command('git push https://user:hunter2@example.com/repo'),
    command('PGPASSWORD=hunter2 psql -h db'),
    command('PASS="my hunter2 here" deploy'),
    command('pnpm test', {
      status: ToolCallStatus.Failed,
      deniedBy: null,
      outputTail: 'const apiKey = "hunter2"\nEPERM: Operation not permitted, open /Users/x/.env',
    }),
    { ...base, harnessTool: 'Read', status: 'denied', kind: 'read', path: '.env', range: null },
  ].map((call) => observedFriction(call as ToolCallView)?.text);

  expect(texts).toEqual([
    '10db refused the command git push',
    '10db refused the command psql',
    '10db refused a command',
    'The sandbox stopped the command pnpm test',
    '10db refused a call to Read',
  ]);
});

test("the builder's own no, and an ordinary failure, are not friction", () => {
  expect(observedFriction(command('git push', { deniedBy: DeniedBy.Builder }))).toBeNull();
  expect(
    observedFriction(
      command('pnpm test', {
        status: ToolCallStatus.Failed,
        deniedBy: null,
        outputTail: '1 test failed',
      }),
    ),
  ).toBeNull();
});

test('a call held while a chat waits for its place, or moves to it, is not friction', () => {
  for (const refusal of [WAITING_FOR_CHOICE, CHAT_MOVING])
    expect(observedFriction(command('pnpm test', { refusal }))).toBeNull();
});

test('a note that holds a secret, or more than one line, is refused without repeating it', () => {
  for (const note of [
    'push needed token=hunter2 to work',
    'the registry at https://user:hunter2@example.com refused',
    'first line\nconst hunter2 = 1',
    `hunter2 ${'x'.repeat(280)}`,
  ]) {
    const checked = checkedNote(note);
    expect(checked.ok).toBe(false);
    expect(JSON.stringify(checked)).not.toContain('hunter2');
  }
  expect(checkedNote('  The gate took ten minutes to start.  ')).toEqual({
    ok: true,
    text: 'The gate took ten minutes to start.',
  });
});
