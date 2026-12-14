import { mintId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { usageOf } from './command-specs';
import { httpApi, runCommand, type CommandDeps } from './index';

const PRIVATE = 'PRIVATE-xyz';
const DEMO = mintId('Project');
const TWIN_A = mintId('Project');
const TWIN_B = mintId('Project');
const PROJECTS = [
  { id: DEMO, name: 'demo', repoPath: `/Users/x/${PRIVATE}` },
  { id: TWIN_A, name: 'twin' },
  { id: TWIN_B, name: 'twin' },
];
const UNREADABLE = 'The 10db app answered tasks in a form this skill does not read.';
const USAGE = `usage: ${usageOf('tasks')}`;
const AT = '2026-01-01T00:00:00.000Z';

/** A row of the task list for an open task, with private text in the fields a match never prints. */
function row(title: string, more: Record<string, unknown> = {}) {
  return {
    id: mintId('Task'),
    title,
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
    description: PRIVATE,
    ...more,
  };
}

/** A task done and merged, as the list sends it: it names no status and no column. */
const settled = (title: string) => ({
  id: mintId('Task'),
  title,
  boardOrder: 1,
  updatedAt: AT,
  settled: true,
});

interface Answers {
  readonly projects?: unknown;
  readonly tasks?: unknown;
  /** Answers the task list with this status and body instead. */
  readonly failure?: { status: number; body: string };
}

/** Runs the command line against an app that answers `answers`; what it asked and printed, or its refusal. */
async function run(args: readonly string[], answers: Answers = {}) {
  const asked: string[] = [];
  const lines: string[] = [];
  const deps: CommandDeps = {
    // The network is the boundary: a fake fetch stands in for the app.
    api: httpApi({ base: 'http://127.0.0.1:1', token: 't' }, null, (url, init) => {
      const path = z.string().parse(url).slice('http://127.0.0.1:1'.length);
      asked.push(`${init?.method ?? ''} ${path}`);
      if (path === '/projects') return Promise.resolve(Response.json(answers.projects ?? PROJECTS));
      const { status, body } = answers.failure ?? {
        status: 200,
        body: JSON.stringify(answers.tasks ?? []),
      };
      return Promise.resolve(new Response(body, { status }));
    }),
    out: (line) => lines.push(line),
    cwd: '/',
    git: () => null,
    readFile: () => '',
    realpath: (path) => path,
    fileSize: () => 0,
  };
  try {
    await runCommand(['tasks', ...args], deps);
    return { asked, out: lines.join('\n') };
  } catch (e) {
    return { asked, out: lines.join('\n'), error: e instanceof Error ? e.message : String(e) };
  }
}

const answer = async (args: readonly string[], tasks: unknown) => {
  const ran = await run(args, { tasks });
  expect(ran.error).toBeUndefined();
  expect(ran.out).not.toContain('PRIVATE');
  return { asked: ran.asked, printed: JSON.parse(ran.out) as unknown };
};

describe('tasks --title', () => {
  // Value: protects=an agent finds a task by literal title text from one bounded read, told when the list is cut;
  // fails_when=the text is read as a pattern, a closed task shows without --all, a same-title task is dropped, a
  // settled row has no status, a private field or path is printed, or a cut list reads as whole;
  // why_new=parser and output rules at the skill's boundary (core); no_claim=the daemon's own rows are read by
  // agent-skill-tasks.test.ts.
  it('prints the tasks whose title holds the text, from one read of one project', async () => {
    const ws = mintId('Workstream');
    // A row may name its own project, and carry fields this skill does not know.
    const first = row('Fix a.b*(c) in the Importer', {
      workstreamId: ws,
      projectId: DEMO,
      addedLater: PRIVATE,
    });
    const twin = row('Fix a.b*(c) in the Importer', { boardStatus: 'blocked' });
    const merged = {
      ...settled('fix A.B*(C) in the importer, once'),
      projectId: DEMO,
      status: 'done',
      boardStatus: 'done',
    };
    const dropped = row('Fix a.b*(c) in the importer, dropped', {
      status: 'cancelled',
      boardStatus: 'done',
    });
    const other = row('axbbbc in the importer', { why: 'a.b*(c)', description: 'a.b*(c)' });
    // Sent out of order: the answer is ordered by task ID.
    const rows = [dropped, merged, twin, other, first];
    const match = (id: string, status: string, boardStatus: string) => ({
      id,
      title: 'Fix a.b*(c) in the Importer',
      status,
      boardStatus,
      parked: false,
      workstreamId: null,
    });
    const project = { id: DEMO, name: 'demo' };

    const open = await answer(['demo', '--title', 'A.B*(c)'], rows);
    expect(open.asked).toEqual(['GET /projects', `GET /projects/${DEMO}/tasks`]);
    expect(open.printed).toEqual({
      format: 1,
      project,
      scope: 'open',
      total: 2,
      truncated: false,
      matches: [
        { ...match(first.id, 'open', 'ready'), workstreamId: ws },
        match(twin.id, 'open', 'blocked'),
      ],
    });

    const all = await answer([DEMO, '--all', '--title', 'a.b*(c)'], rows);
    expect(all.asked).toEqual(['GET /projects', `GET /projects/${DEMO}/tasks?history=all`]);
    expect(all.printed).toMatchObject({
      scope: 'all',
      total: 4,
      matches: [
        { id: first.id },
        { id: twin.id },
        { id: merged.id, status: 'done', boardStatus: 'done', parked: null, workstreamId: null },
        { id: dropped.id, status: 'cancelled', boardStatus: 'done', parked: null },
      ],
    });

    expect((await answer(['demo', '--title', 'nothing here'], rows)).printed).toEqual({
      format: 1,
      project,
      scope: 'open',
      total: 0,
      truncated: false,
      matches: [],
    });

    const board = Array.from({ length: 300 }, (_, i) =>
      row(i < 21 ? `Wanted /Users/x/${PRIVATE} ${String(i)}` : `Task ${String(i)}`),
    );
    const cut = await answer(['demo', '--title', 'wanted'], board.toReversed());
    expect(cut.printed).toMatchObject({ total: 21, truncated: true });
    expect(cut.printed).toHaveProperty(
      'matches',
      board.slice(0, 20).map((r, i) => ({
        id: r.id,
        title: `Wanted <local path> ${String(i)}`,
        status: 'open',
        boardStatus: 'ready',
        parked: false,
        workstreamId: null,
      })),
    );
    expect((await answer(['demo', '--title', 'wanted'], board.slice(0, 20))).printed).toMatchObject(
      {
        total: 20,
        truncated: false,
      },
    );
  });

  // Value: protects=a lookup answers for exactly the project and line given, or says nothing of any task;
  // fails_when=a bad line reaches the app, a shared or unknown name picks a project, a duplicate or malformed
  // row yields a partial answer, or a server body or the search text reaches the agent; why_new=parser and
  // refusals at the skill's boundary (core); no_claim=every HTTP status has its own words.
  it('refuses a line, project or list it cannot answer for, printing nothing', async () => {
    const lines = [
      [],
      ['demo'],
      ['--title', PRIVATE],
      [' ', '--title', PRIVATE],
      ['demo', '--title'],
      ['demo', '--title', ''],
      ['demo', '--title', '  '],
      ['demo', '--title', '--all'],
      ['demo', '--title', '-x'],
      ['demo', `--title=${PRIVATE}`],
      ['demo', '--title', PRIVATE, '--title', PRIVATE],
      ['demo', '--title', PRIVATE, '--all', '--all'],
      ['demo', '--title', PRIVATE, '--json'],
      ['demo', '--title', PRIVATE, 'extra'],
    ];
    for (const args of lines)
      expect(await run(args), args.join(' ')).toEqual({ asked: [], out: '', error: USAGE });

    const find = ['--title', 'x'];
    const unknown = 'No project has that ID or name. Run context to list them.';
    const refusals: [readonly string[], Answers, string][] = [
      [[PRIVATE, ...find], {}, unknown],
      // An ID no project has is never read as a name.
      [[TWIN_A, ...find], { projects: [{ id: DEMO, name: TWIN_A }] }, unknown],
      [
        ['twin', ...find],
        {},
        'More than one project has that name. Give the ID, as context lists it.',
      ],
      [['demo', ...find], { projects: [PROJECTS[0], PROJECTS[0]] }, UNREADABLE],
      [['demo', ...find], { projects: [...PROJECTS, { id: PRIVATE, name: 'bad' }] }, UNREADABLE],
    ];
    for (const [args, answers, error] of refusals) {
      expect(await run(args, answers)).toEqual({ asked: ['GET /projects'], out: '', error });
    }

    const good = row('x good');
    const lists: Answers[] = [
      { tasks: { error: PRIVATE } },
      { tasks: [good, { ...row('unrelated'), id: PRIVATE }] },
      { tasks: [good, row('unrelated', { status: PRIVATE })] },
      { tasks: [good, row('unrelated', { workstreamId: PRIVATE })] },
      { tasks: [good, { ...settled('unrelated'), title: 7 }] },
      { tasks: [good, { ...row('unrelated'), id: good.id }] },
      // Said in fields the row's shape drops, or reads past: another project, or a settled task not done.
      { tasks: [good, row('unrelated', { projectId: TWIN_A })] },
      { tasks: [good, { ...settled('unrelated'), status: 'open' }] },
      { tasks: [good, { ...settled('unrelated'), boardStatus: 'backlog' }] },
      { failure: { status: 200, body: `${PRIVATE} not JSON` } },
    ];
    for (const answers of lists) {
      expect(await run(['demo', ...find], answers)).toMatchObject({ out: '', error: UNREADABLE });
    }
    const failed = await run(['demo', ...find], { failure: { status: 500, body: PRIVATE } });
    expect(failed).toMatchObject({
      out: '',
      error: 'The 10db app could not answer the tasks read.',
    });
  });
});
