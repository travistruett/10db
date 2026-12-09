import { describe, expect, it } from 'vitest';
import { McpToolName, ToolCallKind, ToolCallStatus, type ToolCallView } from '@10db/contracts';
import { TENDB_MCP_SERVER } from '../sessions';
import { isReorientAct } from './handoff-measures';

const common = {
  id: 'call-1',
  harnessTool: 'apply_patch',
  status: ToolCallStatus.Done,
  title: 'src/a.ts',
  startedAt: '2026-11-30T00:00:00.000Z',
  durationMs: null,
  parentId: null,
  refusal: null,
  deniedBy: null,
  limit: null,
  soft: null,
  failure: null,
} as const;

const edit: ToolCallView = {
  ...common,
  kind: ToolCallKind.Edit,
  path: 'src/a.ts',
  change: 'update',
  movePath: null,
  hunks: [],
  addedLines: 1,
  removedLines: 0,
  truncated: false,
};

const commit: ToolCallView = {
  ...common,
  harnessTool: 'mcp__10db__commit',
  kind: ToolCallKind.Mcp,
  server: TENDB_MCP_SERVER,
  tool: McpToolName.Commit,
  argumentsPreview: '',
  resultTail: null,
  error: null,
};

const inScript = { parentId: 'exec-1' } as const;

describe('isReorientAct', () => {
  it.each([
    ['an edit of the session', edit, true, true],
    ['an edit inside a code-mode script', { ...edit, ...inScript }, false, true],
    ['a commit inside a code-mode script', { ...commit, ...inScript }, false, true],
    ["a subagent's edit", { ...edit, ...inScript }, true, false],
    ['a refused edit', { ...edit, status: ToolCallStatus.Denied }, false, false],
  ] as const)('%s', (_name, call, subagents, expected) => {
    expect(isReorientAct(call, { subagents })).toBe(expected);
  });
});
