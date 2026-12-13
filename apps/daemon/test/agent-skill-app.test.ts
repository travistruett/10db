import { execFile, execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { buildAgentSkill } from '@10db/agent-skill';
import {
  copySignInCommand,
  copyStartCommand,
  foldCommands,
  folderCommand,
  parseProjectFile,
  ProjectDto,
  TaskDto,
  TaskPictureSummary,
} from '@10db/contracts';
import { setProjectFile } from '@10db/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon } from '../src/daemon';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { startDaemonWithProfiles } from './daemon-with-profiles';
import { createTempRepoWithOrigin, isolatedGitEnv, tempDir, type TempDir } from './fixtures';

// The 10db-task skill's `project <ref> --app`: the bundled CLI, in a process of its own under a temp HOME, reads
// a real daemon's projects, one of them with a committed 10db.json.

/** In every command, path, selector and service name; it must never reach the output. */
const PRIVATE = 'PRIVATE-xyz';
const START = `echo ${PRIVATE} start`;
const LOGIN = `echo ${PRIVATE} login`;
const DROP = `echo ${PRIVATE} drop`;
const APP = 'http://localhost:3000';

let home: TempDir;
let shipped: TempDir;
let repos: { cleanup(): void }[];
let daemon: RunningDaemon;
let api: ReturnType<typeof apiClient>;

beforeAll(async () => {
  home = tempDir('app view home');
  shipped = tempDir('app view skill');
  repos = [];
  await buildAgentSkill(shipped.path);
  daemon = await startDaemonWithProfiles({
    sandbox: null,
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
afterAll(async () => {
  await daemon.stop();
  for (const dir of [home, shipped, ...repos]) dir.cleanup();
});

/** A project over a repository whose origin holds `file` as its 10db.json, when one is given. */
async function createProject(name: string, file?: string): Promise<ProjectDto> {
  const made = createTempRepoWithOrigin();
  repos.push(made);
  const repo = realpathSync(made.repo.path);
  if (file !== undefined) {
    writeFileSync(join(repo, '10db.json'), file);
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: repo, env: isolatedGitEnv(), stdio: 'pipe' });
    git('add', '10db.json');
    git('commit', '-q', '-m', 'add 10db.json');
    git('push', '-q', 'origin', 'main');
  }
  const created = await api.post('/projects', ProjectDto, {
    name,
    repoPath: repo,
    gateCommand: 'make gate',
    workspaceMode: 'shared',
    areas: [{ name: 'src', globs: ['src/**'] }],
  });
  // What the daemon's own read of that file records, without waiting for its next sweep.
  if (file !== undefined)
    daemon.state.write((ctx) => {
      setProjectFile(ctx, created.id, parseProjectFile(file));
    });
  return created;
}

const profileFile = (signIn: boolean): string =>
  JSON.stringify({
    actions: {},
    copy: {
      compose: { files: [`${PRIVATE}.yml`], web: { service: PRIVATE, port: 3000 } },
      ...(signIn ? { signIn: { name: 'In', command: LOGIN, service: PRIVATE } } : {}),
      teardown: { name: 'Drop', command: DROP },
    },
  });

const Source = z.enum(['profile', 'copy_only', 'own_branch', 'folder_fallback']).nullable();
const Folder = z.strictObject({
  configured: z.boolean(),
  blockedBy: z.literal('copy_only').nullable(),
});
/** The whole answer: a key it does not name fails the parse. */
const Output = z.strictObject({
  format: z.literal(1),
  project: z.strictObject({ id: z.string(), name: z.string() }),
  copyProfile: z.boolean(),
  folder: z.strictObject({ appUrl: z.string().nullable(), start: Folder, signIn: Folder }),
  copy: z.strictObject({
    appSwitch: z.boolean(),
    start: z.strictObject({
      configured: z.boolean(),
      source: Source,
      blockedBy: z.literal('copy_app_off').nullable(),
    }),
    signIn: z.strictObject({
      configured: z.boolean(),
      source: Source,
      blockedBy: z.literal('no_copy_app_command').nullable(),
    }),
    teardown: z.strictObject({
      configured: z.boolean(),
      source: z.enum(['profile', 'project_command']).nullable(),
    }),
  }),
  notes: z.array(z.string()),
});

/** The bundled CLI; never synchronous, which would stop the daemon in this process from answering. */
async function cli(args: string[], homeDir = home.path) {
  try {
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      [join(shipped.path, 'tendb.mjs'), ...args],
      { cwd: homeDir, env: { HOME: homeDir, PATH: process.env['PATH'] } },
    );
    return { code: 0, stdout, stderr };
  } catch (e) {
    return z.object({ code: z.number(), stdout: z.string(), stderr: z.string() }).parse(e);
  }
}

const projects = () => api.get('/projects', z.array(ProjectDto));

/** The view of one project, checked against what the app's own helpers say of the same read. */
async function view(ref: string) {
  const ran = await cli(['project', ref, '--app']);
  expect(ran).toMatchObject({ code: 0, stderr: '' });
  expect(ran.stdout).not.toContain(PRIVATE);
  expect(ran.stdout).not.toContain('make gate');
  const out = Output.parse(JSON.parse(ran.stdout));
  const p = (await projects()).find((found) => found.id === out.project.id);
  if (!p) throw new Error('the view named no project');
  expect([out.folder.appUrl, out.copy.appSwitch, out.copyProfile]).toEqual([
    p.appUrl,
    p.copiesRunApp,
    (p.repoFile?.copy ?? null) !== null,
  ]);
  expect([
    out.folder.start.configured,
    out.folder.signIn.configured,
    out.copy.start.configured,
    out.copy.signIn.configured,
    out.copy.teardown.configured,
  ]).toEqual([
    folderCommand(p.appStartCommand) !== null,
    folderCommand(p.devLoginCommand) !== null,
    copyStartCommand(p) !== null,
    copySignInCommand(p) !== null,
    p.copyTeardownCommand !== null,
  ]);
  return out;
}

const set = { configured: true, blockedBy: null };
const unset = { configured: false, blockedBy: null };
const copyOnly = { configured: false, blockedBy: 'copy_only' };
const runs = (source: string) => ({ configured: true, source, blockedBy: null });
const nothing = { configured: false, source: null, blockedBy: null };
const stranded = (source: string) => ({
  configured: true,
  source,
  blockedBy: 'no_copy_app_command',
});
const noTeardown = { configured: false, source: null };

describe('10db-task project --app, bundled, against the real daemon', () => {
  // Value: protects=a harness reads which app and sign-in each place really uses, from configuration alone;
  // fails_when=a copy-only, profile or switched-off setting reads as the folder's, a sign-in with no copy app
  // reads as usable, a command or path is printed, or the guide or help disagrees with the read;
  // why_new=core pure rule table over the app's command helpers; no_claim=no command, app, sign-in or capture
  // is run, so nothing here says any of them works.
  it('tells the folder settings and the copy settings apart and runs nothing', async () => {
    const created = await createProject('widgets');
    const patch = (body: Record<string, unknown>) =>
      api.patch(`/projects/${created.id}`, ProjectDto, body);

    expect(await view('widgets')).toMatchObject({
      project: { id: created.id, name: 'widgets' },
      copyProfile: false,
      folder: { appUrl: null, start: unset, signIn: unset },
      copy: { appSwitch: false, start: nothing, signIn: nothing, teardown: noTeardown },
    });

    // Folder only: copies are switched off, so the folder's sign-in reaches no app in a copy.
    await patch({ appUrl: APP, appStartCommand: START, devLoginCommand: LOGIN });
    const folderOnly = await view(created.id);
    expect(folderOnly).toMatchObject({
      folder: { appUrl: APP, start: set, signIn: set },
      copy: {
        appSwitch: false,
        start: { configured: false, source: null, blockedBy: 'copy_app_off' },
        signIn: stranded('folder_fallback'),
        teardown: noTeardown,
      },
    });
    const guide = readFileSync(join(shipped.path, 'SKILL.md'), 'utf8');
    const example = /<!-- project --app example -->\s*```json\n([\s\S]*?)```/.exec(guide)?.[1];
    expect(Output.parse(JSON.parse(example ?? ''))).toEqual({
      ...folderOnly,
      project: { id: 'prj_…', name: 'widgets' },
    });

    await patch({ copiesRunApp: true, copyTeardownCommand: DROP });
    expect(await view('widgets')).toMatchObject({
      copy: {
        appSwitch: true,
        start: runs('folder_fallback'),
        signIn: runs('folder_fallback'),
        teardown: { configured: true, source: 'project_command' },
      },
    });

    await patch({
      appStartCommand: foldCommands(null, START),
      devLoginCommand: foldCommands(LOGIN, `${LOGIN} copy`),
    });
    expect(await view('widgets')).toMatchObject({
      folder: { start: copyOnly, signIn: set },
      copy: { start: runs('copy_only'), signIn: runs('own_branch') },
    });

    await patch({ devLoginCommand: null });
    expect(await view('widgets')).toMatchObject({
      folder: { signIn: unset },
      copy: { signIn: nothing },
    });

    await patch({ devLoginCommand: foldCommands(null, LOGIN), copiesRunApp: false });
    expect(await view('widgets')).toMatchObject({
      folder: { signIn: copyOnly },
      copy: {
        appSwitch: false,
        start: { configured: false, blockedBy: 'copy_app_off' },
        signIn: stranded('copy_only'),
      },
    });

    // A copy profile starts the copy's app whatever Settings says, and signs in only if it says how.
    for (const signIn of [true, false]) {
      const name = signIn ? 'profiled' : 'half profiled';
      const made = await createProject(name, profileFile(signIn));
      await api.patch(`/projects/${made.id}`, ProjectDto, { devLoginCommand: LOGIN });
      expect(await view(name)).toMatchObject({
        copyProfile: true,
        folder: { start: unset, signIn: set },
        copy: {
          appSwitch: true,
          start: runs('profile'),
          signIn: runs(signIn ? 'profile' : 'folder_fallback'),
          teardown: { configured: true, source: 'profile' },
        },
      });
    }

    // Configured is not captured: the same project's task has no picture at all.
    const task = await api.post(`/projects/${created.id}/tasks`, TaskDto, {
      title: 'pictured',
      why: 'It matters to the builder.',
      acceptanceCriteria: ['It holds'],
      areas: ['src'],
    });
    const before = await projects();
    await view('widgets');
    expect(await projects()).toEqual(before);
    const pictures = TaskPictureSummary.parse(
      JSON.parse((await cli(['pictures', task.id])).stdout),
    );
    expect(pictures.recorded).toMatchObject({ befores: 0, afters: 0 });

    // The default view is the one it was.
    const plain = await cli(['project', 'widgets']);
    expect(plain).toMatchObject({ code: 0, stderr: '' });
    expect(
      Object.keys(z.record(z.string(), z.unknown()).parse(JSON.parse(plain.stdout))),
    ).toContain('gate');

    // Help and discovery need no app: this HOME has none.
    const help = await cli(['help', 'project'], shipped.path);
    expect(help).toMatchObject({ code: 0, stderr: '' });
    expect(help.stdout).toContain('project <projectId|name> [--app]');
    const listed = await cli(['help', 'project', '--json'], shipped.path);
    expect(JSON.parse(listed.stdout)).toMatchObject({
      commands: [
        {
          name: 'project',
          usage: 'project <projectId|name> [--app]',
          effect: 'read',
          options: [{ name: '--app' }],
        },
      ],
    });
  });
});
