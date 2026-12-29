import { CARD_CALL_DETAIL, InboxKind, PermissionChoice, type InboxItemDto } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { answeredLine } from './item-entries';
import { toolRowWords } from './tool-words';

describe('a call that sends nothing', () => {
  it.each(['', '{}', 'null'])('says no input in its row when the preview is %j', (preview) => {
    const words = toolRowWords(
      {
        id: 'call_1',
        kind: 'mcp',
        harnessTool: 'mcp__10db__push_branch',
        title: 'push_branch',
        deniedBy: null,
        limit: null,
        soft: null,
        server: '10db',
        tool: 'push_branch',
        argumentsPreview: preview,
        parentId: null,
        status: 'done',
        startedAt: '2026-01-01T00:00:00.000Z',
        durationMs: 1,
        failure: null,
        refusal: null,
        resultTail: null,
        error: null,
      },
      0,
    );
    expect(words.target).toBeNull();
  });

  it.each([
    ['Push fix-login to GitHub', 'Push fix-login to GitHub'],
    ['Let the agent use "log decision" in Orgtools?', 'using "log decision" in Orgtools'],
  ])("is named by its card's words once answered, never by its input: %s", (title, named) => {
    // Only the fields the line reads: a whole card says nothing more here.
    const card = {
      kind: InboxKind.Permission,
      title,
      answer: { choice: PermissionChoice.AllowOnce },
      detail: { summary: '{}', [CARD_CALL_DETAIL]: 'text' },
    } as unknown as InboxItemDto;
    expect(answeredLine(card)?.call).toBe(named);
  });
});
