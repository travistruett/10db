import { InboxKind, type WorkstreamId } from '@10db/contracts';
import { getWorkstream, listInbox } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { raiseSkippedCard, SKIPPED_DETAIL } from '../src/delivery';
import { createGit } from '../src/git';
import { silentLogger } from '../src/log';
import type { FakeScriptBook } from '../src/sessions';
import { createTestEngine, type TestEngine } from './engine';

// Every ended unattended run with something new to say raises one item, after a crash, a recovery or
// a retry too, listing every row and what clears each.

type FakeStep = FakeScriptBook[string][number][number];

let engine: TestEngine;
afterEach(async () => {
  await engine.close();
});

const turn: FakeStep = { do: 'turn_complete' };
const bash = (command: string): FakeStep => ({ do: 'tool', toolName: 'Bash', input: { command } });
const write = (path: string): FakeStep => ({
  do: 'tool',
  toolName: 'Write',
  input: { file_path: path, content: 'x' },
});
const commit = (opId: string, paths: string[]): FakeStep => ({
  do: 'mcp',
  tool: 'commit',
  args: { opId, paths, message: 'work' },
});
// Commits a file so the run is DONE: a step with nothing committed is sent back.
const finish = (opId: string): FakeStep[] => [
  write('src/api/a.txt'),
  commit(opId, ['src/api/a.txt']),
  turn,
];

const deps = () => ({ state: engine.state, git: createGit(), log: silentLogger });
const items = () =>
  listInbox(engine.store.db, {}).filter(
    (i) => i.kind === InboxKind.Flag && i.detail?.[SKIPPED_DETAIL] !== undefined,
  );

/** Root config sits in an area of its own, so a task that claims it may commit it. */
const ROOT_CONFIG = { name: 'config', globs: ['.mcp.json', '.vscode/**'] };

async function ended(steps: FakeStep[]): Promise<WorkstreamId> {
  engine = await createTestEngine(
    { Alpha: [steps] },
    {
      areas: [
        { name: 'api', globs: ['src/api/**'] },
        { name: 'ui', globs: ['src/ui/**'] },
        ROOT_CONFIG,
      ],
    },
  );
  const { workstream } = engine.addTask('Alpha', ['api', 'config']);
  engine.launch(workstream.id);
  await engine.runner.idle();
  return workstream.id;
}

describe('Skipped while you were away', () => {
  // A finished task's skips alone raise no item (its drawer lists them); config it wrote still does.
  it('a finished run with two skips and config it wrote raises one item with all of them', async () => {
    const id = await ended([
      bash('curl -s https://a.example'),
      bash('curl -s https://b.example'),
      write('.mcp.json'),
      commit('op-skipped-003', ['.mcp.json']),
      ...finish('op-skipped-001'),
    ]);
    expect(getWorkstream(engine.store.db, id).state).toBe('DONE');
    await raiseSkippedCard(deps(), id);
    await raiseSkippedCard(deps(), id);
    const [item, ...more] = items();
    expect(more).toEqual([]);
    expect(item?.title).toBe('Run the 2 calls skipped while you were away?');
    expect(item?.body).toBe(
      [
        "This call needs a person's approval on this account, and nobody is watching this task.",
        '',
        'curl -s https://a.example',
        '',
        'curl -s https://b.example',
        '',
        'Settings files this task changed, which run programs on your machine once they are in place:',
        '- .mcp.json',
      ].join('\n'),
    );
    // The calls an answer approves are drawn whole, one a row, with the shared reason once.
    expect(item?.detail?.['blockRows']).toEqual([
      { text: 'curl -s https://a.example', note: null },
      { text: 'curl -s https://b.example', note: null },
    ]);
    expect(item?.options.map((o) => o.label)).toEqual(['Run these now', 'Dismiss']);
  });

  it('a run that wrote config and skipped nothing is not headed as skipped', async () => {
    const id = await ended([
      write('.mcp.json'),
      commit('op-skipped-004', ['.mcp.json']),
      ...finish('op-skipped-005'),
    ]);
    await raiseSkippedCard(deps(), id);
    const [item] = items();
    expect(item?.title).toBe('A task changed settings files that run programs');
    expect(item?.body).toBe(
      [
        'Dismiss only acknowledges this notice. It leaves the files and permissions as they are.',
        '',
        'Settings files this task changed, which run programs on your machine once they are in place:',
        '- .mcp.json',
      ].join('\n'),
    );
    expect(item?.options.map((o) => o.label)).toEqual(['Dismiss']);
  });

  it('a finished run with skips but no config raises none', async () => {
    const id = await ended([bash('curl -s https://a.example'), ...finish('op-skipped-002')]);
    await raiseSkippedCard(deps(), id);
    expect(items()).toEqual([]);
  });
});
