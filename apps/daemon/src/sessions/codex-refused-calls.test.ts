import { describe, expect, it } from 'vitest';
import type { ClaudeDenial } from './claude-tool-calls';
import { refusedToolCalls } from './codex-refused-calls';

const denial: ClaudeDenial = { by: '10db', limit: null, soft: null, reason: 'not here' };

describe('refusedToolCalls', () => {
  // Code mode gives each nested call its own `exec-<uuid>` id, the one its item would have carried.
  it("keeps a code-mode call under its hook id, with the guard's reason as given", () => {
    const calls = refusedToolCalls(
      {
        tool_name: 'Bash',
        tool_input: { command: 'ls' },
        tool_use_id: 'exec-0d62a27d-62df-4512-b2e9-3589c9ce11fc',
        cwd: '/w',
      },
      denial,
      0,
    );

    expect(calls).toMatchObject([
      {
        id: 'exec-0d62a27d-62df-4512-b2e9-3589c9ce11fc',
        parentId: null,
        title: 'ls',
        status: 'denied',
        refusal: 'not here',
      },
    ]);
  });
});
