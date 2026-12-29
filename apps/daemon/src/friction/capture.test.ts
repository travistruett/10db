import { DeniedBy, ToolCallKind, ToolCallStatus, type ToolCallView } from '@10db/contracts';
import { pendingFriction } from '@10db/db';
import { afterEach, expect, it } from 'vitest';
import { createTestEngine, type TestEngine } from '../../test/engine';
import { waitFor } from '../../test/fixtures';

let engine: TestEngine | null = null;
afterEach(async () => {
  await engine?.close();
  engine = null;
});

const refused: ToolCallView = {
  id: 'call-refused',
  kind: ToolCallKind.Command,
  harnessTool: 'Bash',
  parentId: null,
  status: ToolCallStatus.Denied,
  title: 'git push origin main',
  startedAt: '2026-01-01T00:00:00.000Z',
  durationMs: null,
  refusal: null,
  deniedBy: DeniedBy.TenDb,
  limit: null,
  soft: null,
  failure: null,
  command: 'git push origin main',
  description: null,
  cwd: null,
  outputTail: '',
  outputBytes: 0,
  exitCode: null,
};

it('logs a lane’s refused call with no one asking, once however often it is reported', async () => {
  const report = { do: 'tool_call', call: refused } as const;
  engine = await createTestEngine({ Alpha: [[report, report, { do: 'hang' }]] });
  engine.launch(engine.addTask('Alpha').workstream.id);
  const db = engine.store.db;
  const projectId = engine.project.id;

  const [entry] = await waitFor(() => {
    const rows = pendingFriction(db, projectId, 10);
    return rows.length > 0 ? rows : undefined;
  });

  expect(entry).toMatchObject({ text: '10db refused the command git push', count: 1 });
});
