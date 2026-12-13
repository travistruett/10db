import { execFile } from 'node:child_process';
import { realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { buildAgentSkill } from '@10db/agent-skill';
import { mintId, pageAreaRoutes, ProjectDto, TaskDto } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon } from '../src/daemon';
import { judgeReportedRoutes } from '../src/mcp/report-pages';
import { pictureRoutes } from '../src/pictures/picture-routes';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { startDaemonWithProfiles } from './daemon-with-profiles';
import { createTempRepo, tempDir, type TempDir } from './fixtures';

const LOGIN = 'echo SENTINEL-LOGIN-COMMAND';

let home: TempDir;
let shipped: TempDir;
let repos: TempDir[];
let daemon: RunningDaemon;
let api: ReturnType<typeof apiClient>;

// The CLI is the bundle an agent runs, in a process of its own, finding the daemon under a temp HOME.
beforeEach(async () => {
  home = tempDir('pages home');
  shipped = tempDir('pages skill');
  repos = [];
  await buildAgentSkill(shipped.path);
  daemon = await startDaemonWithProfiles({
    sandbox: null,
    // Where the CLI looks for daemon.json and its token under that HOME.
    dataDir: join(home.path, 'Library', 'Application Support', '10db'),
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'warn',
    caffeinate: () => null,
    watch: false,
    builderHome: home.path,
    agentSkill: { kind: 'not_installable', reason: 'other_data_dir', shippedDir: shipped.path },
  });
  api = apiClient(daemon.url, daemon.token);
});
afterEach(async () => {
  await daemon.stop();
  for (const dir of [home, shipped, ...repos]) dir.cleanup();
});

async function createProject(name: string, areas: unknown[]): Promise<ProjectDto> {
  const repo = createTempRepo();
  repos.push(repo);
  return api.post('/projects', ProjectDto, {
    name,
    repoPath: realpathSync(repo.path),
    gateCommand: 'make gate',
    workspaceMode: 'shared',
    areas,
  });
}

const Output = z.strictObject({
  project: z.strictObject({ id: z.string(), name: z.string() }),
  settingsDigest: z.string(),
  appUrl: z.string().nullable(),
  capture: z.strictObject({
    viewports: z.array(z.unknown()).nullable(),
    themes: z.array(z.string()).nullable(),
    readySelector: z.string().nullable(),
  }),
  pages: z.array(
    z.strictObject({
      name: z.string(),
      label: z.string().nullable(),
      route: z.string().nullable(),
      globs: z.array(z.string()),
      routeLoads: z.boolean(),
    }),
  ),
  shared: z.array(z.strictObject({ name: z.string(), globs: z.array(z.string()) })),
  files: z
    .array(
      z.strictObject({
        path: z.string(),
        pages: z.array(z.string()),
        shared: z.array(z.string()),
        after: z.string(),
      }),
    )
    .optional(),
  routes: z
    .array(
      z.strictObject({
        route: z.string(),
        eligible: z.boolean(),
        loads: z.string().nullable(),
        page: z.string().nullable(),
        beforeFromPageRoute: z.boolean(),
        reason: z.string().nullable(),
      }),
    )
    .optional(),
  proposal: z
    .strictObject({
      page: z.looseObject({ name: z.string() }),
      replaces: z.looseObject({ name: z.string() }).nullable(),
      saved: z.literal(false),
      saveStep: z.string(),
    })
    .optional(),
  notes: z.array(z.string()),
  prediction: z
    .strictObject({ taskId: z.string(), areas: z.array(z.string()), note: z.string() })
    .optional(),
  preview: z
    .strictObject({
      assumptions: z.array(z.string()),
      before: z.array(z.strictObject({ route: z.string(), page: z.string() })),
      after: z.array(
        z.strictObject({
          route: z.string(),
          page: z.string(),
          from: z.array(z.string()),
          paired: z.boolean(),
        }),
      ),
      afterOnly: z.array(z.string()),
      beforeOnly: z.array(z.string()),
      absent: z.array(z.strictObject({ input: z.string(), reason: z.string() })),
    })
    .optional(),
});

/** The bundled CLI; never synchronous, which would stop the daemon in this process from answering. */
async function cli(...args: string[]) {
  try {
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      [join(shipped.path, 'tendb.mjs'), 'pages', ...args],
      { cwd: home.path, env: { HOME: home.path, PATH: process.env['PATH'] } },
    );
    return { code: 0, stdout, stderr };
  } catch (e) {
    return z.object({ code: z.number(), stdout: z.string(), stderr: z.string() }).parse(e);
  }
}

async function pages(...args: string[]) {
  const ran = await cli(...args);
  expect(ran.stderr).toBe('');
  return { text: ran.stdout, out: Output.parse(JSON.parse(ran.stdout)) };
}

function proposal(name: string, page: Record<string, unknown>): string {
  const path = join(home.path, `${name}.json`);
  writeFileSync(path, JSON.stringify({ role: 'page', ...page }));
  return path;
}

describe('10db-task pages, bundled, against the real daemon', () => {
  it('reads the page settings, judges routes as report_pages does, and dry-runs a page', async () => {
    const created = await createProject('demo', [
      { name: 'accounts', globs: ['app/accounts/**'], role: 'page', route: '/accounts' },
      { name: 'orders', globs: ['app/orders/**'], role: 'page', route: '/orders/[id]?tab=lines' },
      { name: 'ui', globs: ['src/**'], role: 'shared' },
    ]);
    const project = await api.patch(`/projects/${created.id}`, ProjectDto, {
      appUrl: 'http://localhost:3000',
      devLoginCommand: LOGIN,
      readySelector: '#ready',
    });
    expect(project.devLoginCommand).toBe(LOGIN);

    // Inspect: the settings, by name, with what each file belongs to and nothing else of the project.
    const read = await pages(
      'demo',
      ...['app/accounts/page.tsx', './src/components/record.tsx', 'docs/notes.md'].flatMap((f) => [
        '--file',
        f,
      ]),
    );
    expect(read.text).not.toContain('SENTINEL');
    expect(read.text).not.toContain('make gate');
    expect(read.out).toMatchObject({
      project: { id: project.id, name: 'demo' },
      appUrl: 'http://localhost:3000',
      capture: {
        viewports: project.screens.viewports,
        themes: project.screens.themes,
        readySelector: '#ready',
      },
      pages: [
        { name: 'accounts', route: '/accounts', globs: ['app/accounts/**'], routeLoads: true },
        { name: 'orders', route: '/orders/[id]?tab=lines', label: null, routeLoads: false },
      ],
      shared: [{ name: 'ui', globs: ['src/**'] }],
      files: [
        { path: 'app/accounts/page.tsx', pages: ['accounts'], shared: [], after: 'matched_page' },
        {
          path: 'src/components/record.tsx',
          pages: [],
          shared: ['ui'],
          after: 'named_pages_fallback',
        },
        { path: 'docs/notes.md', pages: [], shared: [], after: 'none' },
      ],
    });

    // Routes: the same verdict, address and refusal as the daemon gives report_pages.
    const routes = [
      '/accounts',
      '/orders/42?tab=other',
      '/orders/[id]?tab=lines',
      '/nowhere',
      'https://elsewhere.example/accounts',
    ];
    const judged = (await pages(project.id, ...routes.flatMap((r) => ['--route', r]))).out.routes;
    for (const [n, route] of routes.entries()) {
      const daemonSays = judgeReportedRoutes({
        appUrl: project.appUrl,
        areaRoutes: pageAreaRoutes(project.areas),
        refusal: null,
        per: 'run',
        kept: [],
        routes: [route],
      });
      expect(judged?.[n]).toMatchObject({
        route,
        eligible: daemonSays.accepted.length === 1,
        loads: daemonSays.accepted[0] ?? null,
        reason: daemonSays.refused[0]?.reason ?? null,
      });
    }
    expect(judged?.map((r) => [r.page, r.beforeFromPageRoute])).toEqual([
      ['accounts', true],
      ['orders', false],
      [null, false],
      [null, false],
      [null, false],
    ]);

    // Propose: a directory inside another page is refused; the one component with a nested route fits.
    const digest = read.out.settingsDigest;
    const overlapping = await cli(
      'demo',
      '--propose',
      proposal('overlap', {
        name: 'record',
        globs: ['app/accounts/[id]/**'],
        route: '/accounts/[id]?tab=documents',
      }),
    );
    expect(overlapping).toMatchObject({ code: 1, stdout: '' });
    expect(overlapping.stderr).toContain('Pages "accounts" and "record" can share a file');

    const record = proposal('record', {
      name: 'record',
      globs: ['src/components/record.tsx'],
      route: '/accounts/[id]?tab=documents',
    });
    const proposed = await pages(
      'demo',
      ...['--propose', record, '--expect', digest],
      ...['--file', 'src/components/record.tsx', '--route', '/accounts/42'],
    );
    expect(proposed.out).toMatchObject({
      settingsDigest: digest,
      files: [{ pages: ['record'], shared: ['ui'] }],
      routes: [
        {
          eligible: true,
          loads: '/accounts/42?tab=documents',
          page: 'record',
          beforeFromPageRoute: false,
        },
      ],
      proposal: { page: { name: 'record' }, replaces: null, saved: false },
    });
    expect(proposed.out.proposal?.saveStep).toContain('Settings');
    expect(
      (await api.get('/projects', z.array(ProjectDto))).find((p) => p.id === project.id),
    ).toEqual(project);

    // A fresh read notices the builder's change.
    await api.patch(`/projects/${project.id}`, ProjectDto, { readySelector: '#other' });
    const stale = await cli('demo', '--expect', digest);
    expect(stale).toMatchObject({ code: 1, stdout: '' });
    expect(stale.stderr).toMatch(
      new RegExp(`page settings changed \\(expected ${digest}, now [0-9a-f]{12}\\)`),
    );

    // Missing and ambiguous names; a project with nothing saved says null, not a guess.
    const twins = [
      await createProject('twin', [{ name: 'src', globs: ['src/**'] }]),
      await createProject('twin', [{ name: 'src', globs: ['src/**'] }]),
    ];
    const missing = await cli('nothing');
    expect(missing.code).toBe(1);
    expect(missing.stderr).toMatch(/^No project nothing\. Projects: .*demo \(prj_/);
    const ambiguous = await cli('twin');
    expect(ambiguous.code).toBe(1);
    expect(ambiguous.stderr.trim()).toBe(
      `"twin" names 2 projects: ${twins.map((t) => `twin (${t.id})`).join(', ')}. Use the id.`,
    );
    const bare = (await pages(twins[0]?.id ?? '', '--file', 'src/a.ts')).out;
    expect(bare).toMatchObject({
      appUrl: null,
      capture: { readySelector: null },
      pages: [],
      files: [{ path: 'src/a.ts', pages: [], shared: [], after: 'none' }],
    });
  });

  // Value: protects=--task previews a real task as its ordered --area list would and prints none of its
  // text; fails_when=its areas are reordered or dropped, task content reaches the output, another
  // project's task is read as this one's, or the skill's token cannot make the read; why_new=core: the
  // skill's grant to read one task; no_claim=nothing is captured, signed in to or dispatched.
  it("previews a real task's pages as its ordered --area list would", async () => {
    const areas = [
      { name: 'accounts', globs: ['app/accounts/**'], role: 'page', route: '/accounts' },
      { name: 'home', globs: ['app/home/**'], role: 'page', route: '/' },
      { name: 'orders', globs: ['app/orders/**'], role: 'page', route: '/orders/[id]' },
      { name: 'ui', globs: ['src/**'], role: 'shared' },
    ];
    const demo = await createProject('demo', areas);
    const project = await api.patch(`/projects/${demo.id}`, ProjectDto, {
      appUrl: 'http://localhost:3000',
    });
    const other = await createProject('SENTINEL-OTHER', areas);
    const task = (projectId: string, named: string[]) =>
      api.post(`/projects/${projectId}/tasks`, TaskDto, {
        title: 'SENTINEL-TITLE',
        why: 'SENTINEL-WHY',
        description: 'SENTINEL-DESCRIPTION',
        acceptanceCriteria: ['SENTINEL-CRITERION'],
        areas: named,
      });

    async function predicted(named: string[], ...given: string[]) {
      const { id } = await task(project.id, named);
      const byTask = await pages('demo', '--preview', '--task', id, ...given);
      const byList = await pages(
        'demo',
        '--preview',
        ...named.flatMap((a) => ['--area', a]),
        ...given,
      );
      const { prediction, ...rest } = byTask.out;
      expect(rest).toEqual(byList.out);
      expect(prediction).toMatchObject({ taskId: id, areas: named });
      expect(prediction?.note).toMatch(/prediction from current settings.*pictures <taskId>/i);
      expect(byTask.text).not.toContain('SENTINEL');
      const found = byTask.out.preview;
      if (!found) throw new Error(`no preview in ${byTask.text}`);
      return found;
    }

    const shared = ['--file', 'src/component.tsx', '--route', '/orders/42'];
    expect(await predicted(['ui'], ...shared)).toMatchObject({
      before: [],
      afterOnly: ['/orders/42'],
    });
    expect(
      await predicted(['ui', 'home'], '--file', 'src/component.tsx', '--route', '/'),
    ).toMatchObject({
      before: [{ route: '/', page: 'home' }],
      after: [{ route: '/', page: 'home', paired: true }],
      afterOnly: [],
    });
    const ordered = await predicted(
      ['orders', 'home', 'accounts'],
      ...['--file', 'src/component.tsx'],
    );
    expect(ordered.before.map((r) => r.route)).toEqual(['/', '/accounts']);
    expect(ordered.absent.find((a) => a.input === 'orders')?.reason).toContain(
      'parameter filled in',
    );

    // Another project's task, and no task at all: nothing of either is shown.
    const foreign = await task(other.id, ['accounts']);
    const wrong = await cli('demo', '--preview', '--task', foreign.id);
    expect(wrong).toMatchObject({ code: 1, stdout: '' });
    expect(wrong.stderr.trim()).toBe(`Task ${foreign.id} is not in this project.`);
    const missing = mintId('Task');
    const none = await cli('demo', '--preview', '--task', missing);
    expect(none).toMatchObject({ code: 1, stdout: '' });
    expect(none.stderr).toContain(`No task ${missing}.`);
    expect(
      (await api.get('/projects', z.array(ProjectDto))).find((p) => p.id === project.id),
    ).toEqual(project);
  });

  // Value: protects=--file names only a path inside the repository; fails_when=`..`, an empty segment or
  // an absolute path is judged as a file of an area; why_new=escaped bug (`src/../app/file` claimed the
  // shared `src`); no_claim=no file is read or has to exist.
  it('refuses a --file that is not a repository path, and keeps every name git can print', async () => {
    await createProject('demo', [{ name: 'ui', globs: ['src/**'], role: 'shared' }]);
    for (const given of [
      '../foo',
      'amps/frontend/src/../app/file',
      'a//b',
      'a/',
      './',
      '',
      'a/./b',
      '/etc/hosts',
      './/etc/hosts',
      'C:/repo/a.ts',
      'src\\a.ts',
      'src/a\tb',
    ]) {
      const ran = await cli('demo', '--file', given);
      expect(ran, JSON.stringify(given)).toMatchObject({ code: 1, stdout: '' });
      expect(ran.stderr).toContain(`not ${JSON.stringify(given)}`);
      expect(ran.stderr).toContain('as git prints it');
    }

    const kept = [
      'src/x',
      '..foo',
      'a..b',
      '.github/x',
      'app/[id]/page.tsx',
      'src/My File.tsx',
      'src/café.ts',
      'SRC/Upper.ts',
    ];
    const given = ['././src/x', ...kept.slice(1)];
    const read = await pages('demo', ...given.flatMap((f) => ['--file', f]));
    expect(read.out.files?.map((f) => f.path)).toEqual(kept);
    expect(read.out.files?.[0]?.shared).toEqual(['ui']);
  });

  // Value: protects=a preview names the routes the daemon would choose, in its order and caps;
  // fails_when=the shared selector or the CLI's inputs to it drift from the daemon; why_new=core pure
  // route rule table; no_claim=no app, sign-in, capture or task dispatch is exercised.
  it('previews the before and after routes the daemon would choose', async () => {
    const many = Array.from({ length: 10 }, (_, i) => ({
      name: `p${String(i)}`,
      globs: [`app/p${String(i)}/**`],
      role: 'page',
      route: `/p${String(i)}`,
    }));
    const created = await createProject('demo', [
      { name: 'accounts', globs: ['app/accounts/**'], role: 'page', route: '/accounts' },
      { name: 'client-review', globs: ['app/review/**'], role: 'page', route: '/accounts/[id]' },
      ...many,
      { name: 'ui', globs: ['src/**'], role: 'shared' },
      { name: 'api', globs: ['api/**'] },
    ]);
    const project = await api.patch(`/projects/${created.id}`, ProjectDto, {
      appUrl: 'http://localhost:3000',
    });

    /** The preview, checked against what `report_pages` and `pictureRoutes` make of the same inputs. */
    async function preview(
      given: { areas?: string[]; files?: string[]; routes?: string[] },
      proposed?: { readonly file: string; readonly area: ProjectDto['areas'][number] },
    ) {
      const { areas = [], files = [], routes = [] } = given;
      const { out, text } = await pages(
        'demo',
        '--preview',
        ...areas.flatMap((a) => ['--area', a]),
        ...files.flatMap((f) => ['--file', f]),
        ...routes.flatMap((r) => ['--route', r]),
        ...(proposed ? ['--propose', proposed.file] : []),
      );
      const judged = {
        ...project,
        areas: [...project.areas, ...(proposed ? [proposed.area] : [])],
      };
      const { accepted } = judgeReportedRoutes({
        appUrl: judged.appUrl,
        areaRoutes: pageAreaRoutes(judged.areas),
        refusal: null,
        per: 'run',
        kept: [],
        routes,
      });
      const daemonRoutes = (reported: string[], changed?: string[]) => [
        ...new Set(pictureRoutes(judged, { areas }, reported, changed).map((t) => t.route)),
      ];
      const found = out.preview;
      if (!found) throw new Error(`no preview in ${text}`);
      expect(found.before.map((r) => r.route)).toEqual(daemonRoutes([]));
      expect(found.after.map((r) => r.route)).toEqual(daemonRoutes(accepted, files));
      return found;
    }
    const absentOf = (found: Awaited<ReturnType<typeof preview>>) =>
      Object.fromEntries(found.absent.map((a) => [a.input, a.reason]));

    // A shared file falls back to the named page; a concrete report fills a template route, which
    // gives an after with no before.
    const example = await preview({
      areas: ['accounts', 'client-review'],
      files: ['src/component.tsx'],
      routes: ['/accounts/demo'],
    });
    expect(example).toMatchObject({
      before: [{ route: '/accounts', page: 'accounts' }],
      after: [
        { route: '/accounts', page: 'accounts', from: ['named_fallback'], paired: true },
        { route: '/accounts/demo', page: 'client-review', from: ['reported'], paired: false },
      ],
      afterOnly: ['/accounts/demo'],
      beforeOnly: [],
    });
    expect(Object.keys(absentOf(example))).toEqual(['client-review', 'src/component.tsx']);
    expect(absentOf(example)['client-review']).toContain('parameter filled in');
    expect(absentOf(example)['src/component.tsx']).toContain('falls back');
    expect(example.assumptions.join(' ')).toMatch(/outside a pass/);
    expect(example.assumptions.join(' ')).toMatch(/app is ready.*sign-in.*captured.*dispatched/);

    // A file in a page takes precedence over the named fallback; matched pages the task names come
    // first, in its order, and a reported one keeps the report's place.
    const mixed = await preview({
      areas: ['p2', 'accounts', 'p1'],
      files: ['src/a.ts', 'app/p3/x.tsx', 'app/p1/x.tsx', 'app/p2/x.tsx'],
      routes: ['/p3', '/nowhere'],
    });
    expect(mixed.after).toEqual([
      { route: '/p2', page: 'p2', from: ['changed_files'], paired: true },
      { route: '/p1', page: 'p1', from: ['changed_files'], paired: true },
      { route: '/p3', page: 'p3', from: ['changed_files', 'reported'], paired: false },
    ]);
    expect(mixed.beforeOnly).toEqual(['/accounts']);
    expect(Object.keys(absentOf(mixed))).toEqual(['/nowhere', 'accounts', 'src/a.ts']);
    expect(absentOf(mixed)['/nowhere']).toContain("not a page area's route");
    expect(absentOf(mixed)['accounts']).toContain('other pages');
    expect(absentOf(mixed)['src/a.ts']).toContain('Another file');

    // An after takes eight routes, the reported ones kept first.
    const capped = await preview({
      files: many.map((p) => `app/${p.name}/x.tsx`),
      routes: ['/accounts/demo', '/p9'],
    });
    expect(capped.after.map((r) => r.route)).toEqual([
      ...['/p0', '/p1', '/p2', '/p3', '/p4', '/p5'],
      ...['/accounts/demo', '/p9'],
    ]);
    expect(Object.keys(absentOf(capped))).toEqual(['/p6', '/p7', '/p8']);
    expect(absentOf(capped)['/p6']).toContain('eight');

    // The named fallback takes four pages; a before takes them all.
    const fallen = await preview({
      areas: ['p0', 'p1', 'p2', 'p3', 'p4', 'ui', 'api'],
      files: ['src/a.ts'],
    });
    expect(fallen.beforeOnly).toEqual(['/p4']);
    expect(absentOf(fallen)['/p4']).toContain('four');
    expect(absentOf(fallen)['ui']).toContain('not a page');
    expect(absentOf(fallen)['api']).toContain('not a page');

    // A proposed page counts as saved would: its file is followed, and a run keeps four reported pages.
    const record = {
      name: 'record',
      globs: ['src/record.tsx'],
      role: 'page' as const,
      route: '/records/[id]',
    };
    const reports = ['1', '2', '1', '3', '4', '5'].map((n) => `/records/${n}`);
    const proposed = await preview(
      { areas: ['record'], files: ['src/record.tsx'], routes: reports },
      { file: proposal('record', record), area: record },
    );
    expect(proposed.after.map((r) => [r.route, r.page, r.from])).toEqual(
      ['1', '2', '3', '4'].map((n) => [`/records/${n}`, 'record', ['reported']]),
    );
    expect(Object.keys(absentOf(proposed))).toEqual(['/records/5', 'record', 'src/record.tsx']);
    expect(absentOf(proposed)['/records/5']).toContain('four');

    // Only tests and Markdown, then no change at all: no after from the pages, and it says why.
    const tests = await preview({
      areas: ['accounts'],
      files: ['src/a.test.ts', 'docs/notes.md'],
    });
    expect(tests).toMatchObject({ after: [], beforeOnly: ['/accounts'] });
    expect(absentOf(tests)['src/a.test.ts']).toContain('only tests');
    expect(absentOf(tests)['accounts']).toContain('only tests');
    const unchanged = await preview({ areas: ['accounts'], routes: ['/accounts/demo'] });
    expect(unchanged.after.map((r) => r.route)).toEqual(['/accounts/demo']);
    expect(absentOf(unchanged)['--file']).toContain('No changed file');

    // Bad arguments are refused; a stale digest is too; without --preview nothing is added.
    for (const [args, says] of [
      [['--preview', '--area', 'nothing'], 'No area nothing. Areas: accounts, client-review'],
      [['--preview', '--area', 'accounts', '--area', 'accounts'], '--area accounts is given twice'],
      [['--preview', '--area', 'Bad_Name'], 'not an area name'],
      [['--preview', '--area'], 'usage: pages'],
      [['--area', 'accounts'], '--area takes --preview'],
      [['--preview', '--preview'], 'usage: pages'],
      [['--preview', '--expect', '000000000000'], 'page settings changed'],
    ] as const) {
      const ran = await cli('demo', ...args);
      expect(ran, args.join(' ')).toMatchObject({ code: 1, stdout: '' });
      expect(ran.stderr).toContain(says);
    }
    const plain = await pages('demo', '--file', 'src/a.ts', '--route', '/p1');
    expect(plain.out.preview).toBeUndefined();
    expect(
      (await api.get('/projects', z.array(ProjectDto))).find((p) => p.id === project.id),
    ).toEqual(project);

    // No app address: no routes at all, and the reason.
    const bare = await createProject('bare', [
      { name: 'accounts', globs: ['app/accounts/**'], role: 'page', route: '/accounts' },
    ]);
    const none = (
      await pages(
        bare.id,
        '--preview',
        '--area',
        'accounts',
        '--file',
        'app/accounts/a.tsx',
        '--route',
        '/accounts',
      )
    ).out.preview;
    expect(none).toMatchObject({ before: [], after: [], afterOnly: [], beforeOnly: [] });
    expect(none?.absent.map((a) => a.input)).toEqual(['appUrl', '/accounts']);
    expect(pictureRoutes(bare, { areas: ['accounts'] }, [], ['app/accounts/a.tsx'])).toEqual([]);
  });
});
