import { mintId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { runAgainst } from './fake-app';
import {
  callSkillTool,
  httpExchange,
  runCommand,
  SkillVersionState,
  type CommandDeps,
} from './index';

const PROJECT = mintId('Project');
const TASK = mintId('Task');
const BATCH = mintId('Batch');
const RUN = mintId('Workstream');

const project = {
  id: PROJECT,
  name: 'Alpha',
  repoPath: '/repo',
  areas: [{ name: 'daemon', globs: [] }],
  defaultRigor: null,
  flakeQuarantineAfter: null,
  gateCommand: null,
  changedCheckCommand: null,
  precheckCommand: null,
  delivery: 'pull_request',
  baseBranch: 'main',
  landing: 'merge',
  landingBranch: null,
  prTitlePrefix: null,
  accountId: null,
  fallbackAccountId: null,
  maxLanes: 1,
  workspaceMode: 'worktree',
  sandboxLoopback: false,
  sandboxDocker: false,
  hazards: [],
};

/** A skill over a fake app: `answer` is the body of each POST, reads answer from `reads`. */
function skillWith(
  reads: Record<string, unknown>,
  answer: unknown,
  files: Record<string, string> = {},
) {
  const lines: string[] = [];
  const posts: string[] = [];
  const deps: CommandDeps = {
    api: (method, path) => {
      if (method === 'POST') {
        posts.push(path);
        return Promise.resolve(answer);
      }
      const read = reads[path.split('?')[0] ?? path];
      return read === undefined
        ? Promise.reject(new Error(`unexpected ${method} ${path}`))
        : Promise.resolve(read);
    },
    exchange: () => Promise.reject(new Error('unexpected exchange')),
    readInput: () => '',
    writeNew: () => undefined,
    out: (line) => lines.push(line),
    cwd: '/',
    git: () => null,
    readFile: (path) => files[path] ?? '',
    realpath: (path) => path,
    fileSize: () => 0,
  };
  return { lines, posts, run: (...argv: string[]) => runCommand(argv, deps) };
}

describe('create', () => {
  it('lists schema, criteria, area and dependsOn problems together', async () => {
    const draft = {
      title: 'Do it',
      why: 'It matters',
      acceptanceCriteria: ['fine', '   ', 'two\nlines'],
      areas: ['elsewhere'],
      dependsOn: [TASK],
      kinds: [],
      rigor: 'nonsense',
    };
    const s = skillWith(
      { '/projects': [project], '/kinds': [], [`/projects/${PROJECT}/tasks`]: [] },
      null,
      { 'draft.json': JSON.stringify(draft) },
    );
    const error = await s.run('create', PROJECT, 'draft.json').catch((e: unknown) => e);
    const message = error instanceof Error ? error.message : '';
    expect(message).toContain('rigor');
    expect(message).toContain('acceptanceCriteria.1: one line each, not blank');
    expect(message).toContain('acceptanceCriteria.2: one line each, not blank');
    expect(message).toContain('areas: "elsewhere" isn\'t one of daemon');
    expect(message).toContain(`dependsOn: ${TASK} isn't a task in this project`);
    expect(s.posts).toEqual([]);
  });
});

describe('an action whose answer is unreadable', () => {
  // An agent once retried a start or join that had gone through, because its answer read as an error.
  it.each([
    { argv: ['start', TASK], sent: `Sent: start ${TASK}.`, check: 'run context' },
    { argv: ['join', TASK, BATCH], sent: `Sent: join ${TASK} to ${BATCH}.`, check: 'run context' },
    { argv: ['retry', RUN], sent: `Sent: retry ${RUN}.`, check: `run workstream ${RUN}` },
  ])('$argv.0 says it was sent and how to check', async ({ argv, sent, check }) => {
    const s = skillWith(
      { [`/tasks/${TASK}`]: { id: TASK, projectId: PROJECT, title: 'A task' } },
      { drifted: true },
    );
    await s.run(...argv);
    expect(s.posts).toHaveLength(1);
    expect(s.lines).toHaveLength(1);
    expect(s.lines[0]).toContain(sent);
    expect(s.lines[0]).toContain(check);
    expect(s.lines[0]).not.toMatch(/retry again|try again/i);
  });
});

describe('do', () => {
  const setPlaces = {
    name: 'knowledge.set-places',
    says: 'Set what several records apply to',
    who: 'agent',
    reads: false,
    because: null,
    method: 'PATCH',
    path: '/projects/:projectId/tags',
    params: ['projectId'],
    yours: null,
    dryRun: true,
    trims: null,
    body: {
      kind: 'json',
      schema: { type: 'object', properties: { records: { type: 'array' } } },
      files: [],
    },
    query: { type: 'object', properties: { notify: { type: 'string' } } },
  };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  it('splits one object into the path, the query and the body', async () => {
    const sent: unknown[] = [];
    const ran = await runAgainst(
      ['do', 'knowledge.set-places', '-', '--dry-run'],
      (path, init) => {
        if (path.startsWith('/actions/')) return json(setPlaces);
        sent.push(init.body);
        return json({ dryRun: true });
      },
      { projectId: 'prj_a/b', notify: 'no one', records: [1] },
    );
    expect(ran.asked).toEqual([
      'GET /actions/knowledge.set-places',
      'PATCH /projects/prj_a%2Fb/tags?notify=no+one',
    ]);
    expect(sent).toEqual([JSON.stringify({ records: [1], dryRun: true })]);
    expect(ran.out).toContain('"dryRun": true');
  });

  it('prints what would go and the call that goes ahead, which sends the code', async () => {
    const codes: (string | null)[] = [];
    const app = (path: string, init: RequestInit) => {
      if (path.startsWith('/actions/'))
        return json({ ...setPlaces, name: 'tasks.delete-kept-work', who: 'ask_first', body: null });
      const code = new Headers(init.headers).get('x-10db-confirm');
      codes.push(code);
      return code === 'c0de'
        ? new Response(null, { status: 204 })
        : json(
            {
              error: 'confirm',
              message: 'This deletes for good',
              goes: ['3 commits'],
              code: 'c0de',
            },
            409,
          );
    };
    const first = await runAgainst(
      ['do', 'tasks.delete-kept-work', '--confirm', 'old', '--id', "projectId=it's"],
      app,
    );
    const next = `do tasks.delete-kept-work --id 'projectId=it'\\''s' --confirm c0de`;
    expect(first.error).toContain('- 3 commits');
    expect(first.error).toContain(next);
    const second = await runAgainst(
      ['do', 'tasks.delete-kept-work', '--id', "projectId=it's", '--confirm', 'c0de'],
      app,
    );
    expect(second.error).toBeUndefined();
    expect(codes).toEqual(['old', 'c0de']);
  });

  it('is refused by tendb_read for what changes something or writes a file, before it is sent', async () => {
    const asked: string[] = [];
    let reads = true;
    const exchange = httpExchange(
      { base: 'http://127.0.0.1:1', token: 't' },
      null,
      (_url, init) => {
        asked.push(init?.method ?? '');
        return Promise.resolve(json({ ...setPlaces, reads }));
      },
    );
    const call = {
      command: 'do',
      args: ['knowledge.set-places'],
      input: { projectId: PROJECT, records: [] },
    };
    const context = {
      exchange,
      version: { version: null, state: SkillVersionState.Missing },
    };
    // A client may let a read-only tool run unasked, and `--out` writes outside that client's sandbox.
    const saving = { ...call, args: [...call.args, '--out', '/no-such-file'] };
    expect(await callSkillTool('tendb_read', saving, context)).toMatchObject({ isError: true });
    expect(asked).not.toContain('PATCH');
    asked.length = 0;
    reads = false;
    const refused = await callSkillTool('tendb_read', call, context);
    expect(refused).toMatchObject({ isError: true });
    expect(refused.text).toContain('tendb_run');
    expect(asked).toEqual(['GET']);
    await callSkillTool('tendb_run', call, context);
    expect(asked).toEqual(['GET', 'GET', 'PATCH']);
  });
});
