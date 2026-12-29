import {
  CARD_CALL_DETAIL,
  CARD_CALL_NAME_DETAIL,
  InboxKind,
  PermissionChoice,
  PREVIEW_CHARS,
  type InboxItemDto,
  type ToolCallView,
} from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { answeredLine } from './item-entries';
import { argumentsOf, toolRowWords } from './tool-words';

function mcpCall(
  tool: string,
  argumentsPreview: string,
  resultTail: string | null = null,
  server = '10db',
): Extract<ToolCallView, { kind: 'mcp' }> {
  return {
    id: 'call_1',
    kind: 'mcp',
    harnessTool: `mcp__${server}__${tool}`,
    title: tool,
    deniedBy: null,
    limit: null,
    soft: null,
    server,
    tool,
    argumentsPreview,
    parentId: null,
    status: 'done',
    startedAt: '2026-01-01T00:00:00.000Z',
    durationMs: 1,
    failure: null,
    refusal: null,
    resultTail,
    error: null,
  };
}

/** A call's input as the daemon keeps it: the start of its JSON. */
const cut = (input: object): string => JSON.stringify(input).slice(0, PREVIEW_CHARS);

describe('a call that sends nothing', () => {
  it.each(['', '{}', 'null'])('says no input in its row when the preview is %j', (preview) => {
    expect(toolRowWords(mcpCall('push_branch', preview)).target).toBeNull();
    expect(argumentsOf(mcpCall('push_branch', preview))).toBeNull();
  });

  it.each([
    [undefined, 'Push fix-login to GitHub', 'Push fix-login to GitHub'],
    [
      undefined,
      'Let the agent use "log decision" in Orgtools?',
      'using "log decision" in Orgtools',
    ],
    [
      'Push fix-login to GitHub',
      'Let the agent send data out of this Mac?',
      'Push fix-login to GitHub',
    ],
    [
      'Let the agent use "log decision" in Orgtools?',
      'Let the agent send data out of this Mac?',
      'using "log decision" in Orgtools',
    ],
  ])("is named by its card's words once answered: %s, %s", (name, title, named) => {
    // Only the fields the line reads: a whole card says nothing more here.
    const card = {
      kind: InboxKind.Permission,
      title,
      answer: { choice: PermissionChoice.AllowOnce },
      detail: {
        summary: '{}',
        [CARD_CALL_DETAIL]: 'text',
        ...(name === undefined ? {} : { [CARD_CALL_NAME_DETAIL]: name }),
      },
    } as unknown as InboxItemDto;
    expect(answeredLine(card)?.call).toBe(named);
  });
});

describe("a row for one of 10db's own tools", () => {
  const long = { title: 'Wider "sidebar"', body: `## What\n\n${'- wider\n'.repeat(60)}` };
  it.each([
    [
      'push_branch',
      '{}',
      '{"done":true,"branch":"fix-login","note":""}',
      'Push fix-login to GitHub',
    ],
    ['push_branch', '{}', null, 'Push the current branch to GitHub'],
    ['open_pull_request', cut(long), null, 'Open a pull request: Wider "sidebar"'],
    // The body came first and filled the preview: there is no title to say.
    ['open_pull_request', cut({ body: long.body, title: 'x' }), null, 'Open a pull request'],
    ['merge_pull_request', '{"number":7}', null, 'Merge pull request #7'],
    ['commit_changes', '{"paths":["a.ts"],"message":"fix: it"}', null, 'Commit changes: fix: it'],
    ['list_inbox', '{}', null, 'List inbox'],
  ])('is a sentence: %s %s', (tool, preview, result, said) => {
    const words = toolRowWords(mcpCall(tool, preview, result));
    expect(words).toMatchObject({ verb: said, target: null, name: said });
  });

  it('opens to what the sentence leaves out, once, with its line breaks', () => {
    const rest = argumentsOf(mcpCall('open_pull_request', cut(long)));
    expect(rest).toMatch(/^body: ## What\n\n- wider\n[^]*…$/);
    expect(rest).not.toContain('sidebar');
    // Another server's input stays as it was sent.
    expect(argumentsOf(mcpCall('save_issue', '{"title":"x"}', null, 'linear'))).toBe(
      '{"title":"x"}',
    );
  });

  const title = `Move every screen of the settings ${'and what each one opens '.repeat(4)}`.trim();
  it.each([
    // A value of more than one line is said by its first, and is whole once the row is open.
    [
      'commit_changes',
      { message: 'fix: it\n\nWhy it broke.', paths: ['a.ts'] },
      'Commit changes: fix: it',
      'message: fix: it\n\nWhy it broke.\npaths: ["a.ts"]',
    ],
    [
      'ask_human',
      { question: 'Which one?\n- a\n- b', topic: 'Pick' },
      'Ask human: Which one?',
      'question: Which one?\n- a\n- b\ntopic: Pick',
    ],
    // One line is whole in the sentence, however long: opening the row wraps it and does not repeat it.
    ['open_pull_request', { title, body: 'Why.' }, `Open a pull request: ${title}`, 'body: Why.'],
    ['open_pull_request', { title: 'Move' }, 'Open a pull request: Move', null],
  ])('says or opens to all that %s sends: %j', (tool, input, said, rest) => {
    const call = mcpCall(tool, cut(input));
    expect(toolRowWords(call).verb).toBe(said);
    expect(argumentsOf(call)).toBe(rest);
  });
});
