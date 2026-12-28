import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { mintId, ToolCallKind, ToolCallStatus, type ToolCallView } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TENDB_MCP_SERVER } from '../sessions';
import { createSessionWrites, splitByWriter } from './session-writes';

const common = {
  harnessTool: 'tool',
  title: '',
  parentId: null,
  refusal: null,
  deniedBy: null,
  limit: null,
  soft: null,
  failure: null,
};
const at = (ms: number): string => new Date(ms).toISOString();
const edit = (
  id: string,
  path: string,
  startMs: number,
  durationMs: number | null,
): ToolCallView => ({
  ...common,
  id,
  status: durationMs === null ? ToolCallStatus.Running : ToolCallStatus.Done,
  startedAt: at(startMs),
  durationMs,
  kind: ToolCallKind.Edit,
  path,
  change: 'update',
  movePath: null,
  hunks: [],
  addedLines: 0,
  removedLines: 0,
  truncated: false,
});
const command = (id: string, startMs: number, durationMs: number): ToolCallView => ({
  ...common,
  id,
  status: ToolCallStatus.Done,
  startedAt: at(startMs),
  durationMs,
  kind: ToolCallKind.Command,
  command: 'git status --short',
  description: null,
  cwd: null,
  outputTail: '',
  outputBytes: 0,
  exitCode: 0,
});
const commit = (id: string, startMs: number): ToolCallView => ({
  ...common,
  id,
  status: ToolCallStatus.Done,
  startedAt: at(startMs),
  durationMs: 200,
  kind: ToolCallKind.Mcp,
  server: TENDB_MCP_SERVER,
  tool: 'commit',
  argumentsPreview: '',
  resultTail: null,
  error: null,
});

describe('a session’s writes', () => {
  let checkout = '';
  beforeEach(() => {
    checkout = mkdtempSync(join(tmpdir(), 'session-writes-'));
  });
  afterEach(() => {
    rmSync(checkout, { recursive: true, force: true });
  });

  const touch = (path: string, atMs: number): void => {
    mkdirSync(dirname(join(checkout, path)), { recursive: true });
    writeFileSync(join(checkout, path), 'x');
    utimesSync(join(checkout, path), atMs / 1000, atMs / 1000);
  };

  // Value: protects=a file written after the lane's last commit while none of its session's calls that
  // may write ran is never the run's own, and the session's own edit always is;
  // fails_when=the split keeps a later write, or drops the session's own edit or a command's write;
  // why_new=claims and retry accounting (core);
  // no_claim=does not prove who wrote the file or that a write made while a session's command ran is caught
  it('calls a file written while none of the session’s calls that may write ran another writer’s, and any other the session’s', () => {
    const start = Date.parse('2026-12-03T13:46:00.000Z');
    let now = start;
    const writes = createSessionWrites(mintId('Session'), checkout, () => now);
    writes.call(edit('e1', join(checkout, 'src/own.ts'), start + 1_000, null));
    now = start + 1_500;
    writes.call(edit('e1', join(checkout, 'src/own.ts'), start + 1_000, 400));
    // An adapter that saw the edit late stamps it after the file it wrote.
    now = start + 6_000;
    writes.call(edit('e2', 'src/late-stamp.ts', start + 5_000, 100));
    now = start + 8_000;
    writes.call(commit('c1', start + 7_800));
    now = start + 21_000;
    writes.call(command('b1', start + 20_000, 500));
    now = start + 24_000;
    writes.background(true);
    now = start + 27_000;
    writes.background(false);
    now = start + 30_000;
    writes.end();

    touch('before.txt', start - 60_000);
    touch('src/own.ts', start + 1_200);
    touch('src/late-stamp.ts', start + 2_500);
    touch('after-commit.txt', start + 12_000);
    touch('during-command.txt', start + 20_300);
    // Written in the millisecond the command's end was reported, past it by a fraction.
    touch('same-millisecond.txt', start + 21_000.5);
    touch('left-running.txt', start + 26_000);
    touch('after-end.txt', start + 40_000);

    expect(
      splitByWriter(
        checkout,
        [
          'before.txt',
          'src/own.ts',
          'src/late-stamp.ts',
          'after-commit.txt',
          'during-command.txt',
          'same-millisecond.txt',
          'left-running.txt',
          'after-end.txt',
          'gone.txt',
        ],
        writes.mayHaveWritten,
      ),
    ).toEqual({
      own: [
        'before.txt',
        'src/own.ts',
        'src/late-stamp.ts',
        'during-command.txt',
        'same-millisecond.txt',
        'left-running.txt',
        'gone.txt',
      ],
      others: [
        { path: 'after-commit.txt', writtenMs: start + 12_000 },
        { path: 'after-end.txt', writtenMs: start + 40_000 },
      ],
    });
  });
});
