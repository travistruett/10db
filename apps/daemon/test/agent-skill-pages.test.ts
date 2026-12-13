import { execFile } from 'node:child_process';
import { realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { buildAgentSkill } from '@10db/agent-skill';
import { pageAreaRoutes, ProjectDto } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon } from '../src/daemon';
import { judgeReportedRoutes } from '../src/mcp/report-pages';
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
});
