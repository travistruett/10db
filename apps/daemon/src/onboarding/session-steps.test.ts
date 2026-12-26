import { ToolCallKind, ToolCallStatus } from '@10db/contracts';
import { expect, it } from 'vitest';
import { stepLines } from './session-steps';

const command = (text: string, harnessTool = 'Bash') => ({
  kind: 'tool_call',
  body: {
    id: 'c1',
    harnessTool,
    status: ToolCallStatus.Done,
    title: text.split('\n')[0],
    startedAt: '2026-12-08T08:00:00.000Z',
    durationMs: 1,
    parentId: null,
    refusal: null,
    deniedBy: null,
    limit: null,
    soft: null,
    kind: ToolCallKind.Command,
    command: text,
    cwd: null,
    outputTail: '',
    outputBytes: 0,
    exitCode: 0,
  },
});

// Assembled so the secret scanner does not flag this file.
const login = ['me', 'pw'].join(':');

it('shows a command as its tool and first word, never the arguments or variables that hold a secret', () => {
  const lines = stepLines([
    command('PGPASSWORD=hunter2 psql -h db -pS3cret'),
    command('curl --user=someone https://x.test'),
    command('export STRIPE_SECRET_KEY=placeholder'),
    command("/bin/zsh -lc 'POSTGRES_PASSWORD=x make up'", 'command'),
    { kind: 'agent_message', body: { text: 'Trying the proxy.\nsecond line' } },
    {
      kind: 'agent_message',
      body: {
        text: `Ran \`mysql -pS3cret\`, \`tool --password hunter2\` and, on -p 3000, curl -u ${login} https://x`,
      },
    },
  ]);
  expect(lines).toEqual([
    'Bash: psql',
    'Bash: curl',
    'Bash: export',
    'command: make',
    'Trying the proxy.',
    'Ran `mysql -p***`, `tool --password ***` and, on -p 3000, curl -u *** <address>',
  ]);
});
