import { mintId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { usageOf } from './command-specs';
import { httpApi, runCommand, type CommandDeps } from './index';

const PRIVATE = 'PRIVATE-xyz';
const PROJECT = mintId('Project');
const ID = mintId('Task');
const AT = '2026-01-01T00:00:00.000Z';
const BASE = 'http://127.0.0.1:1';
/** What the task's own read answers; only its ID and project are used. */
const TASK = { id: ID, projectId: PROJECT, title: PRIVATE, description: PRIVATE };

/** The list's row of a live task, with private text in the fields the view never prints. */
function live(more: Record<string, unknown> = {}) {
  return {
    id: ID,
    title: PRIVATE,
    why: PRIVATE,
    boardOrder: 1,
    updatedAt: AT,
    criteriaCount: 1,
    status: 'open',
    boardStatus: 'ready',
    areas: [PRIVATE],
    rigor: null,
    effectiveRigor: 'standard',
    kinds: [],
    landing: { kind: 'base' },
    workspaceMode: 'shared',
    placementReason: PRIVATE,
    boardColumnId: null,
    ...more,
  };
}

/** A task done and merged, as the list sends it: it names no status, column or count. */
const settled = { id: ID, title: PRIVATE, boardOrder: 1, updatedAt: AT, settled: true };

interface Answers {
  readonly task?: unknown;
  readonly rows?: unknown;
  /** Answers this path with this status and body instead. */
  readonly failure?: { path: 'task' | 'rows'; status: number; body: string };
}

/** Runs the command line against an app that answers `answers`; what it asked and printed, or its refusal. */
async function run(args: readonly string[], answers: Answers = {}) {
  const asked: string[] = [];
  const lines: string[] = [];
  const deps: CommandDeps = {
    // The network is the boundary: a fake fetch stands in for the app.
    api: httpApi({ base: BASE, token: 't' }, null, (url, init) => {
      const path = z.string().parse(url).slice(BASE.length);
      asked.push(`${init?.method ?? ''} ${path}`);
      const which = path.startsWith('/projects/') ? 'rows' : 'task';
      if (answers.failure?.path === which) {
        const { status, body } = answers.failure;
        return Promise.resolve(new Response(body, { status }));
      }
      return Promise.resolve(
        Response.json(which === 'task' ? (answers.task ?? TASK) : (answers.rows ?? [live()])),
      );
    }),
    out: (line) => lines.push(line),
    cwd: '/',
    git: () => null,
    readFile: () => '',
    realpath: (path) => path,
    fileSize: () => 0,
  };
  try {
    await runCommand(['task', ...args], deps);
    return { asked, out: lines.join('\n') };
  } catch (e) {
    return { asked, out: lines.join('\n'), error: e instanceof Error ? e.message : String(e) };
  }
}

async function view(rows: unknown) {
  const ran = await run([ID, '--board'], { rows });
  expect(ran.error).toBeUndefined();
  expect(ran.out).not.toContain('PRIVATE');
  expect(ran.asked).toEqual([`GET /tasks/${ID}`, `GET /projects/${PROJECT}/tasks?taskIds=${ID}`]);
  return JSON.parse(ran.out) as unknown;
}

describe('task --board', () => {
  // Value: protects=an agent reads what one task carries and what holds its automatic start, with no other row or
  // private text; fails_when=an empty count reads as unknown or a settled one as zero, a private field, another
  // row, a path or a URL is printed, or a second list is read; why_new=redaction at the agent-skill boundary
  // (permissions, core); no_claim=the daemon's own rows are read by agent-skill-tasks.test.ts.
  it('prints the one row, scrubbed, with an empty count as zero and a settled one as unknown', async () => {
    const head = { format: 1, taskId: ID, projectId: PROJECT };
    const carried = live({
      boardStatus: 'blocked',
      attachmentCount: 3,
      prerequisiteDepth: 2,
      linearUnlinked: true,
      autoStartHold: { planFirst: true, blockedBy: ['AMP-1', `/Users/x/${PRIVATE}`] },
      blocked: {
        why: `Held: see /Users/x/${PRIVATE} and https://example.com/${PRIVATE}`,
        next: `Open file:///Users/x/Application Support/${PRIVATE} then Retry`,
        until: AT,
      },
      projectId: PROJECT,
      addedLater: PRIVATE,
    });
    const other = live({ id: mintId('Task'), attachmentCount: 9 });
    expect(await view([other, carried])).toEqual({
      ...head,
      status: 'open',
      boardStatus: 'blocked',
      settled: false,
      parked: false,
      attachmentCount: 3,
      prerequisiteDepth: 2,
      linearUnlinked: true,
      lastRecordedLinearHold: { planFirst: true, blockedBy: ['AMP-1', '<local path>'] },
      blocked: {
        why: 'Held: see <local path> and <url>',
        next: 'Open <url> then Retry',
        until: AT,
      },
    });
    const ready = {
      ...head,
      status: 'open',
      boardStatus: 'ready',
      settled: false,
      parked: false,
      attachmentCount: 0,
      prerequisiteDepth: null,
      linearUnlinked: false,
      lastRecordedLinearHold: null,
      blocked: null,
    };
    expect(await view([live()])).toEqual(ready);
    // The same ready task in a column: only `parked` differs, and the column's ID is not printed.
    expect(await view([live({ boardColumnId: mintId('BoardColumn') })])).toEqual({
      ...ready,
      parked: true,
    });
    expect(await view([settled])).toEqual({
      ...head,
      status: 'done',
      boardStatus: 'done',
      settled: true,
      parked: null,
      attachmentCount: null,
      prerequisiteDepth: null,
      linearUnlinked: null,
      lastRecordedLinearHold: null,
      blocked: null,
    });
  });

  // Value: protects=the view answers only for the task asked, in its own project, and a refusal carries no server
  // text; fails_when=a bad line calls the app, or another task, project, a doubled or malformed row or an error
  // body is printed; why_new=refusal rules at the agent-skill boundary (permissions, core); no_claim=nothing
  // about the daemon's own access check.
  it('refuses a bad line before any call, and any answer that is not exactly the task asked', async () => {
    const usage = `usage: ${usageOf('task')}`;
    for (const args of [
      ['--board'],
      ['--board', ID],
      [ID, '--board', '--progress'],
      [ID, '--progress', '--board'],
      [ID, '--board', '--board'],
      [ID, '--board', 'extra'],
      [ID, '--Board'],
    ]) {
      expect(await run(args)).toEqual({ asked: [], out: '', error: usage });
    }
    expect((await run(['nope', '--board'])).asked).toEqual([]);

    const refused: readonly Answers[] = [
      { task: { ...TASK, id: mintId('Task') } },
      { task: { id: ID, title: PRIVATE } },
      { rows: [] },
      { rows: [live({ id: mintId('Task') })] },
      { rows: [live(), live()] },
      { rows: [live({ projectId: mintId('Project') })] },
      { rows: [{ ...settled, status: 'open' }] },
      { rows: [live({ boardStatus: PRIVATE })] },
      { rows: [live({ attachmentCount: 0 })] },
      // A live row that names no column at all does not read as not parked.
      { rows: [live({ boardColumnId: undefined })] },
      { rows: { [PRIVATE]: true } },
      { failure: { path: 'task', status: 404, body: PRIVATE } },
      { failure: { path: 'task', status: 200, body: PRIVATE } },
      { failure: { path: 'rows', status: 500, body: PRIVATE } },
      { failure: { path: 'rows', status: 200, body: PRIVATE } },
    ];
    for (const answers of refused) {
      const ran = await run([ID, '--board'], answers);
      expect({ answers, out: ran.out }).toEqual({ answers, out: '' });
      expect(ran.error).toEqual(expect.any(String));
      expect(ran.error).not.toContain('PRIVATE');
    }
  });
});
