import { mintId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { runCommand, type CommandDeps } from './index';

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
  // Value: protects=an agent learns every problem of a draft in one run; fails_when=a draft failing the
  // schema skips the area and dependsOn checks, or a blank or multi-line criterion passes;
  // why_new=escaped review bug in the draft checks; no_claim=the daemon's own checks agree.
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
  // Value: protects=no retry after a sent action; fails_when=a POST that went through reports the answer
  // as not understood and says nothing of what was sent; why_new=escaped review bug (an agent retried
  // start or join); no_claim=the daemon's answers drift.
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
