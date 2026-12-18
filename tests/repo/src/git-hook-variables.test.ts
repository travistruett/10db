import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve, sep } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  createBareRepo,
  createThrowawayRepo,
  envWithoutGitVariables,
  isolatedGitEnvironment,
  LEFTHOOK_MISSING,
  snapshotFiles,
  type BareRepo,
  type ThrowawayRepo,
} from './fixtures';
import { repoRoot } from './workspace';

// Git exports some of these to a hook so the hook's own git commands find the repository. Pushing
// from a linked worktree sets GIT_DIR to an absolute path, so any test or script the hook starts
// that runs `git -C <elsewhere>` acts on the contributor's checkout instead: one such run set
// core.bare=true and a fixture identity in the shared .git/config and moved a branch. Git's own
// list of the variables that tie it to one repository is the set no hook child may keep.
const REPO_VARIABLES = execFileSync('git', ['rev-parse', '--local-env-vars'], {
  env: isolatedGitEnvironment(),
  encoding: 'utf8',
})
  .split('\n')
  .filter(Boolean);

const VITEST = resolve(repoRoot, 'node_modules/.bin/vitest');
const BIN = resolve(repoRoot, 'node_modules/.bin');
const SETUP = resolve(repoRoot, 'tests/git-isolation.setup.ts');

// The daemon test files the nested run selects, and the fewest tests its `-t` filter may pick: 10
// today. Lower this only when tests are removed on purpose, never to follow a rename.
const SELECTED_FILES = ['apps/daemon/test/fixtures.test.ts', 'apps/daemon/src/git/git.test.ts'];
const MIN_SELECTED_TESTS = 10;

/** The part of vitest's JSON report this file reads. */
const VitestReport = z.object({
  testResults: z.array(
    z.object({
      name: z.string(),
      assertionResults: z.array(z.object({ status: z.string() })),
    }),
  ),
});

/** The part of a vitest project config this file checks. */
const ProjectTest = z.object({
  root: z.string().optional(),
  isolate: z.boolean().default(true),
  globalSetup: z.union([z.string(), z.array(z.string())]).default([]),
  setupFiles: z.union([z.string(), z.array(z.string())]).default([]),
});
const InlineProject = z.object({ test: ProjectTest });
type InlineProject = z.infer<typeof InlineProject>;
const ProjectConfigModule = z.object({ default: InlineProject });
const RootConfigModule = z.object({
  default: z.object({
    test: z.object({ projects: z.array(z.union([z.string(), InlineProject])) }),
  }),
});

const ROOT_PROJECTS = RootConfigModule.parse(await import('../../../vitest.config')).default.test
  .projects;

function projectLabel(entry: string | InlineProject, index: number): string {
  return typeof entry === 'string' ? entry : `inline #${String(index)}`;
}

const asList = (files: string | string[]): string[] => (Array.isArray(files) ? files : [files]);

/** Vitest resolves setup files against the project's root, relative to its config. */
function projectFiles(entry: InlineProject, base: string) {
  return {
    isolate: entry.test.isolate,
    globalSetup: asList(entry.test.globalSetup),
    setupFiles: asList(entry.test.setupFiles),
    root: resolve(base, entry.test.root ?? '.'),
  };
}

/** Loads the config a path entry names: the file itself, or the vitest config in the directory. */
async function projectFromPath(entry: string) {
  if (/[*?{[]/.test(entry)) throw new Error(`${entry} is a glob; list each project`);
  const target = resolve(repoRoot, entry);
  const file = statSync(target).isDirectory()
    ? globSync('{vitest,vite}.config.{ts,mts,cts,js,mjs,cjs}', { cwd: target })
        .sort((a, b) => Number(b.startsWith('vitest.')) - Number(a.startsWith('vitest.')))
        .map((name) => join(target, name))[0]
    : target;
  if (file === undefined) throw new Error(`${entry} has no vitest config`);
  const config = ProjectConfigModule.parse(await import(file)).default;
  return projectFiles(config, dirname(file));
}

// 10db sweeps the `10db-*` directories in the system temp directory at start, and a fixed or shared
// name there is one another run can remove while this file still uses it. Every temp file here
// lives under one directory this run makes, with a random name no sweep matches, and removes only
// that one. It cannot sit in the checkout: the sandbox keeps `.git/hooks` there read-only, so a
// repository made there fails to initialize.
const runDir = mkdtempSync(join(tmpdir(), 'git-hook-variables-'));
afterAll(() => {
  rmSync(runDir, { recursive: true, force: true });
});

/** A path in this run's directory that does not exist yet. */
const ownPath = (name: string): string => join(runDir, name);

describe('git hook variables', () => {
  const cleanup: (ThrowawayRepo | BareRepo | string)[] = [];
  afterEach(() => {
    for (const item of cleanup.splice(0)) {
      if (typeof item === 'string') rmSync(item, { recursive: true, force: true });
      else item.remove();
    }
  });

  /** A committed repository standing in for the contributor's checkout. */
  function decoy(): { repo: ThrowawayRepo; variables: Record<string, string> } {
    const repo = createThrowawayRepo('10db-decoy', mkdtempSync(ownPath('decoy-')));
    cleanup.push(repo);
    repo.git('config', 'user.name', 'decoy owner');
    repo.git('config', 'user.email', 'owner@decoy.invalid');
    repo.stage('decoy.txt', 'the real repository\n');
    repo.commit('chore(repo): decoy');
    const gitDir = join(repo.dir, '.git');
    return {
      repo,
      variables: {
        GIT_DIR: gitDir,
        GIT_WORK_TREE: repo.dir,
        GIT_INDEX_FILE: join(gitDir, 'index'),
        GIT_COMMON_DIR: gitDir,
      },
    };
  }

  it.skipIf(LEFTHOOK_MISSING)(
    'never reach make precheck when pre-push runs from a linked worktree',
    () => {
      const repo = createThrowawayRepo('10db-hook-env', mkdtempSync(ownPath('hook-env-')));
      cleanup.push(repo);
      const origin = createBareRepo('10db-hook-env-origin', mkdtempSync(ownPath('origin-')));
      const worktree = mkdtempSync(ownPath('worktree-'));
      const records = mkdtempSync(ownPath('record-'));
      const record = join(records, 'env');
      cleanup.push(origin, worktree, records);
      cpSync(resolve(repoRoot, 'lefthook.yml'), join(repo.dir, 'lefthook.yml'));
      cpSync(resolve(repoRoot, 'scripts/hooks'), join(repo.dir, 'scripts/hooks'), {
        recursive: true,
      });
      // A stand-in make, first on PATH, that records the environment `make precheck` was given
      // instead of running the precheck, and needs no make installed.
      const fakeMake = join(records, 'bin', 'make');
      mkdirSync(dirname(fakeMake));
      writeFileSync(
        fakeMake,
        '#!/bin/sh\n[ "$1" = precheck ] || exit 2\nenv > "$HOOK_ENV_RECORD"\n',
      );
      chmodSync(fakeMake, 0o755);
      repo.git('add', 'lefthook.yml', 'scripts/hooks');
      repo.commit('chore(repo): init');
      repo.git('remote', 'add', 'origin', origin.dir);
      rmSync(worktree, { recursive: true });
      repo.git('worktree', 'add', '-q', '-b', 'feat/y', worktree);
      const env = {
        ...repo.env,
        PATH: [dirname(fakeMake), BIN, repo.env['PATH'] ?? ''].join(delimiter),
        LEFTHOOK: '1',
        HOOK_ENV_RECORD: record,
      };
      const install = spawnSync('lefthook', ['install', '--force'], {
        cwd: repo.dir,
        env,
        encoding: 'utf8',
      });
      expect(install.status, `${install.stdout}${install.stderr}`).toBe(0);

      // `-c` makes git export GIT_CONFIG_PARAMETERS to the hook as well.
      const push = spawnSync(
        'git',
        ['-c', 'push.default=simple', 'push', '-q', 'origin', 'feat/y'],
        {
          cwd: worktree,
          env,
          encoding: 'utf8',
        },
      );

      expect(push.status, `${push.stdout}${push.stderr}`).toBe(0);
      const names = readFileSync(record, 'utf8')
        .split('\n')
        .map((line) => line.split('=')[0]);
      expect(names).toContain('HOOK_ENV_RECORD');
      expect(names.filter((name) => REPO_VARIABLES.includes(name ?? ''))).toEqual([]);
      // lefthook install and a real push through the hook: seconds of child processes, more under
      // the full suite's load than the 5s default allows.
    },
    60_000,
  );

  it('cannot steer the daemon tests that create, commit to and configure repositories', () => {
    const { repo, variables } = decoy();
    const before = snapshotFiles(repo.dir);
    // Only the daemon tests that name git hook variables: the fixture helpers that create, commit
    // to and configure repositories, and the git module's own reads and writes. The rest of
    // git.test.ts and the watcher tests build a repository per case (about 1 s each, 80 s and
    // 26 s alone, 305 s for this test under the full gate's load) and say nothing about the
    // variables. This selection takes about 11 s.
    const report = join(mkdtempSync(ownPath('vitest-')), 'report.json');
    cleanup.push(dirname(report));
    const run = spawnSync(
      VITEST,
      [
        'run',
        '--project',
        'daemon',
        SELECTED_FILES[0] ?? '',
        SELECTED_FILES[1] ?? '',
        '-t',
        'git hook variables',
        '--reporter=json',
        `--outputFile=${report}`,
      ],
      {
        cwd: repoRoot,
        env: { ...isolatedGitEnvironment(), ...variables, NO_COLOR: '1' },
        encoding: 'utf8',
      },
    );
    expect(snapshotFiles(repo.dir)).toEqual(before);
    expect(run.status, `${run.stdout}${run.stderr}`).toBe(0);

    // A `-t` filter that matches no title skips every test and still exits 0, so a reworded title
    // would leave this guard passing while proving nothing. Count what actually passed.
    const { testResults } = VitestReport.parse(JSON.parse(readFileSync(report, 'utf8')));
    const passedBy = (file: string): number =>
      testResults
        .filter((result) => result.name.endsWith(`/${file}`))
        .flatMap((result) => result.assertionResults)
        .filter((test) => test.status === 'passed').length;
    for (const file of SELECTED_FILES) {
      expect(passedBy(file), `no 'git hook variables' test passed in ${file}`).toBeGreaterThan(0);
    }
    expect(
      SELECTED_FILES.reduce((sum, file) => sum + passedBy(file), 0),
      'fewer hook-variable tests ran than the 10 there are today',
    ).toBeGreaterThanOrEqual(MIN_SELECTED_TESTS);
  }, 120_000);
});

describe('the test process environment', () => {
  it('holds no inherited GIT_* variable, and git reads neither system nor global config', () => {
    const names = Object.keys(process.env).filter((name) => name.startsWith('GIT_'));
    expect(names.sort()).toEqual(['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM']);
    expect(process.env['GIT_CONFIG_NOSYSTEM']).toBe('1');
    expect(readFileSync(process.env['GIT_CONFIG_GLOBAL'] ?? '', 'utf8')).toBe('');
  });

  it('keeps its global git config in this checkout, where runs elsewhere do not clean', () => {
    const own = join(repoRoot, 'node_modules') + sep;
    for (const path of [process.env['GIT_CONFIG_GLOBAL'], process.env['XDG_CONFIG_HOME']]) {
      expect(path?.startsWith(own), path).toBe(true);
    }
  });

  // Git reads `$XDG_CONFIG_HOME/git/ignore` (default `~/.config/git/ignore`) even with
  // GIT_CONFIG_GLOBAL=/dev/null; Claude Code adds `**/.claude/.cc-writes/` there on the builder's Mac.
  it('is not affected by the contributor’s default excludes file', () => {
    const home = mkdtempSync(ownPath('excludes-'));
    try {
      mkdirSync(join(home, 'git'));
      writeFileSync(join(home, 'git', 'ignore'), '**/.claude/.cc-writes/\n');
      const repo = join(home, 'repo');
      mkdirSync(repo);
      execFileSync('git', ['init', '-q'], { cwd: repo, env: isolatedGitEnvironment() });
      const ignored = (env: NodeJS.ProcessEnv) =>
        spawnSync('git', ['check-ignore', '-q', '--no-index', '.claude/.cc-writes/x.tmp'], {
          cwd: repo,
          env,
        }).status === 0;
      // The premise: a git run that reads the file does ignore the path.
      expect(ignored({ ...envWithoutGitVariables(), HOME: home, XDG_CONFIG_HOME: home })).toBe(
        true,
      );
      // The helper's environment keeps that file out, even when it points at one ...
      expect(ignored({ ...isolatedGitEnvironment(), HOME: home, XDG_CONFIG_HOME: home })).toBe(
        false,
      );
      // ... and the test process's own environment names no such file.
      const xdg = process.env['XDG_CONFIG_HOME'] ?? '';
      expect(xdg).not.toBe('');
      expect(statSync(join(xdg, 'git', 'ignore'), { throwIfNoEntry: false })).toBeUndefined();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  // Every entry the root config runs, however it is written: a path to a directory or config file,
  // or an inline project. A glob is refused, since it could add a project nobody checked.
  it.each(ROOT_PROJECTS.map((entry, index) => ({ label: projectLabel(entry, index), entry })))(
    'project $label runs the git isolation setup before its own',
    async ({ entry }) => {
      const { setupFiles, root, isolate, globalSetup } =
        typeof entry === 'string' ? await projectFromPath(entry) : projectFiles(entry, repoRoot);
      expect(setupFiles.map((file) => resolve(root, file))[0]).toBe(SETUP);
      if (!isolate) {
        expect(globalSetup.map((file) => resolve(root, file))).toContain(
          resolve(repoRoot, 'tests/git-isolation.global.ts'),
        );
      }
    },
  );
});
