import { mintId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { httpApi, runCommand, type CommandDeps } from './index';

const TASK = mintId('Task');
const PRIVATE = 'PRIVATE-xyz';

const project = (name: string) => ({
  id: mintId('Project'),
  name,
  appUrl: 'http://localhost:3000',
  areas: [{ name: 'accounts', globs: ['app/accounts/**'], role: 'page', route: '/accounts' }],
});
const demo = project('demo');
const twins = [project(`twin ${PRIVATE}`), project(`twin ${PRIVATE}`)];
const listed = [demo, ...twins];
const task = { id: TASK, projectId: demo.id, areas: ['accounts'], title: PRIVATE };

interface Reply {
  readonly status?: number;
  readonly body: unknown;
}

/** Runs `pages` against an app that gives these replies; what it asked for, printed and refused. */
async function pagesWith(
  args: readonly string[],
  replies: { readonly projects?: Reply; readonly task?: Reply } = {},
) {
  const calls: string[] = [];
  const lines: string[] = [];
  const deps: CommandDeps = {
    // The network is the boundary: a fake fetch stands in for the app.
    api: httpApi({ base: 'http://127.0.0.1:1', token: 't' }, null, (url, init) => {
      const path = new URL(url instanceof Request ? url.url : url).pathname.replace('/api', '');
      calls.push(`${init?.method ?? 'GET'} ${path}`);
      const reply =
        path === '/projects'
          ? (replies.projects ?? { body: listed })
          : (replies.task ?? { body: task });
      const body = typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body);
      return Promise.resolve(new Response(body, { status: reply.status ?? 200 }));
    }),
    out: (line) => lines.push(line),
    cwd: '/',
    git: () => null,
    readFile: () => '',
    realpath: (path) => path,
    fileSize: () => 0,
  };
  let error = '';
  try {
    await runCommand(['pages', ...args], deps);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  return { calls, out: lines.join('\n'), error };
}

const TASK_ARGS = ['demo', '--preview', '--task', TASK];
const READS = ['GET /projects', `GET /tasks/${TASK}`];

describe('pages --task', () => {
  // Value: protects=--task is parsed before any call, reads one project list and one task, and fails closed
  // in fixed words; fails_when=a mixed or malformed line reaches the app, or a server body, another
  // project's name or a task's text reaches the agent; why_new=parser at the skill's boundary (core);
  // no_claim=the routes previewed; agent-skill-pages.test.ts covers those against the daemon.
  it('refuses a bad line before it calls the app, and a bad answer without repeating it', async () => {
    for (const [args, says] of [
      [['demo', '--preview', '--task', PRIVATE], "--task takes a task's ID"],
      [['demo', '--task', TASK], '--task takes --preview'],
      [[...TASK_ARGS, '--task', TASK], 'usage: pages'],
      [[...TASK_ARGS, '--area', 'accounts'], '--task takes no --area or --propose'],
      [[...TASK_ARGS, '--propose', 'page.json'], '--task takes no --area or --propose'],
      [[...TASK_ARGS, '--save'], 'usage: pages'],
      [['demo', '--preview', '--task'], 'usage: pages'],
    ] as const) {
      const ran = await pagesWith(args);
      expect(ran, args.join(' ')).toMatchObject({ calls: [], out: '' });
      expect(ran.error).toContain(says);
      expect(ran.error).not.toContain(PRIVATE);
    }

    const projectRefusals: [string, Reply | undefined, string][] = [
      [`twin ${PRIVATE}`, undefined, 'More than one project has that name. Use the id.'],
      ['nothing', undefined, 'No project has that ID or name.'],
      ['demo', { body: [{ ...demo, areas: PRIVATE }] }, 'does not read'],
      ['demo', { body: PRIVATE }, 'does not read'],
      ['demo', { status: 500, body: PRIVATE }, 'could not answer'],
    ];
    for (const [ref, projects, says] of projectRefusals) {
      const ran = await pagesWith([ref, '--preview', '--task', TASK], projects ? { projects } : {});
      expect(ran, says).toMatchObject({ calls: ['GET /projects'], out: '' });
      expect(ran.error).toContain(says);
      // The name asked for is the caller's own words; nothing else of an answer is.
      expect(ran.error).not.toContain(PRIVATE);
      expect(ran.error).not.toContain('prj_');
    }

    const taskRefusals: [Reply, string][] = [
      [{ body: { ...task, id: mintId('Task') } }, 'does not read'],
      [{ body: { ...task, projectId: twins[0]?.id } }, 'is not in this project'],
      [{ body: { ...task, areas: PRIVATE } }, 'does not read'],
      [{ body: { ...task, areas: [PRIVATE] } }, 'does not read'],
      [{ body: { ...task, areas: ['accounts', 'accounts'] } }, 'does not read'],
      [{ body: { ...task, areas: ['gone'] } }, 'settings no longer have'],
      [{ body: PRIVATE }, 'does not read'],
      [{ status: 404, body: PRIVATE }, `No task ${TASK}.`],
      [{ status: 500, body: PRIVATE }, 'could not answer'],
    ];
    for (const [reply, says] of taskRefusals) {
      const ran = await pagesWith(TASK_ARGS, { task: reply });
      expect(ran, says).toMatchObject({ calls: READS, out: '' });
      expect(ran.error).toContain(says);
      expect(ran.error).not.toContain(PRIVATE);
      expect(ran.error).not.toContain('gone');
    }

    // A selected project the list contradicts has no settings to predict from, however it was asked for.
    const page = demo.areas[0];
    const contradictions = [
      [demo, { ...demo, name: PRIVATE, areas: [{ ...page, route: `/${PRIVATE}` }] }],
      [{ ...demo, areas: [page, { ...page, route: `/${PRIVATE}` }] }],
    ];
    for (const body of contradictions) {
      for (const ref of ['demo', demo.id]) {
        const ran = await pagesWith([ref, '--preview', '--task', TASK], { projects: { body } });
        expect(ran).toMatchObject({ calls: ['GET /projects'], out: '' });
        expect(ran.error).toContain('twice, so there is no prediction');
        expect(ran.error).not.toContain(PRIVATE);
        expect(ran.error).not.toContain('prj_');
      }
    }

    // Another project's repeated ID says nothing about the one asked for.
    const whole = {
      ...demo,
      areas: [
        { name: 'home', globs: ['app/home/**'], role: 'page', route: '/' },
        { name: 'ui', globs: ['app/ui/**'], role: 'shared' },
        { name: 'backend', globs: ['server/**'] },
      ],
    };
    const unique = await pagesWith(TASK_ARGS, {
      projects: { body: [whole, twins[0], twins[0]] },
      task: { body: { ...task, areas: ['home', 'ui', 'backend'] } },
    });
    expect(unique).toMatchObject({ calls: READS, error: '' });
    expect(JSON.parse(unique.out)).toMatchObject({
      preview: { before: [{ route: '/', page: 'home' }] },
    });

    // A task that names no area is read as an empty --area list, with those two reads and no more.
    const bare = await pagesWith(TASK_ARGS, { task: { body: { ...task, areas: [] } } });
    expect(bare).toMatchObject({ calls: READS, error: '' });
    expect(bare.out).not.toContain(PRIVATE);
    expect(JSON.parse(bare.out)).toMatchObject({
      prediction: { taskId: TASK, areas: [] },
      preview: { before: [], after: [] },
    });
  });
});
