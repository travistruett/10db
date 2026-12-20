import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { ConflictError, InvalidError, mintId, type BatchDto, type TaskDto } from '@10db/contracts';
import {
  findBatchByWorktreePath,
  getBatch,
  insertBatch,
  insertWorkstream,
  listBatches,
  listWorkstreams,
  patchProject,
  seedProject,
  transitionBatch,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { pathOf } from '../../test/delivery-worlds';
import { isolatedGitEnv } from '../../test/fixtures';
import { hangingSsh } from '../../test/hanging-ssh';
import { parseWorktreeList, type WorktreeEntry } from '../git';
import { allowFoundHosts, removeNetworkHost } from '../permissions';
import { batchBranchName, createBatchStarter } from './index';
import { templateKey, templatesRoot } from './node-modules-template';
import { INSTALL_SUMMARY } from './worktree-dependencies';

let h: DeliveryHarness;
beforeEach(() => {
  // These tests move batches by hand; the ship trigger would race them.
  h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
});
afterEach(() => {
  h.close();
});

/** Every worktree git lists for the main checkout, the main checkout first. */
function worktrees(): WorktreeEntry[] {
  return parseWorktreeList(
    execFileSync('git', ['-C', h.repo, 'worktree', 'list', '--porcelain', '-z'], {
      env: isolatedGitEnv(),
      stdio: 'pipe',
    }).toString(),
  );
}

/** The worktrees 10db locked as a batch's. */
function locked(): WorktreeEntry[] {
  return worktrees().filter((e) => e.locked?.startsWith('10db bat_') === true);
}

/** git in a batch's worktree. */
function gitIn(path: string, ...args: string[]): string {
  return execFileSync('git', ['-C', path, ...args], { env: isolatedGitEnv(), stdio: 'pipe' })
    .toString()
    .trim();
}

function branches10db(): string[] {
  return h
    .git$('for-each-ref', '--format=%(refname)', 'refs/heads/10db/')
    .split('\n')
    .filter(Boolean);
}

/** Starts one task, waits for its cut and returns its batch as it is now. */
async function startedOne(task: TaskDto): Promise<BatchDto> {
  const batch = h.starter.startTask(task.id);
  await h.jobs.idle();
  return getBatch(h.store.db, batch.id);
}

/** Commits `path` in the main checkout and pushes main to origin, as the builder would. */
function pushed(path: string, content: string): void {
  h.commit(path, content);
  h.git$('push', '-q', 'origin', 'main');
}

describe('starting in worktree mode', () => {
  it('three task starts make three CUTTING batches with their workstreams queued, then three worktrees and branches', async () => {
    const tasks = ['Alpha', 'Beta', 'Gamma'].map((title) => h.addTask(title));
    const started = tasks.map((task) => h.starter.startTask(task.id));
    expect(started.map((b) => b.state)).toEqual(['CUTTING', 'CUTTING', 'CUTTING']);
    expect(started.map((b) => b.title)).toEqual(['Alpha', 'Beta', 'Gamma']);
    for (const [i, batch] of started.entries())
      expect(
        listWorkstreams(h.store.db, { batchId: batch.id }).map((w) => [w.taskId, w.state]),
      ).toEqual([[tasks[i]?.id, 'QUEUED']]);
    await h.jobs.idle();

    expect(statSync(h.worktreeRoot).mode & 0o777).toBe(0o700);
    const origin = h.git$('rev-parse', 'refs/remotes/origin/main');
    const batches = started.map((b) => getBatch(h.store.db, b.id));
    expect(batches.map((b) => b.state)).toEqual(['OPEN', 'OPEN', 'OPEN']);
    expect(
      locked()
        .map((e) => e.locked)
        .sort(),
    ).toEqual(batches.map((b) => `10db ${b.id}`).sort());
    for (const batch of batches) {
      const path = pathOf(batch);
      expect(batch).toMatchObject({
        branch: batchBranchName(batch.title, batch.id),
        baseSha: origin,
        repo: 'acme/widgets',
      });
      // The stored path is the real one git made, so the pin store finds the batch by it.
      expect(path.startsWith(`${h.worktreeRoot}/`)).toBe(true);
      expect(realpathSync(path)).toBe(path);
      const entry = locked().find((e) => e.locked === `10db ${batch.id}`);
      expect(entry && realpathSync(entry.path)).toBe(path);
      expect(findBatchByWorktreePath(h.store.db, path)?.id).toBe(batch.id);
      expect(gitIn(path, 'branch', '--show-current')).toBe(batch.branch);
      expect(readFileSync(join(path, 'README.md'), 'utf8')).toBe('# fixture\n');
      expect(listWorkstreams(h.store.db, { batchId: batch.id }).map((w) => w.state)).toEqual([
        'QUEUED',
      ]);
    }
    expect(branches10db().sort()).toEqual(
      batches.map((b) => `refs/heads/${b.branch ?? ''}`).sort(),
    );
    expect(h.ticks.count).toBe(3);
    expect(h.cards()).toEqual([]);
  });

  it('a second start during the cut names the existing queued run', async () => {
    const alpha = h.addTask('Alpha');
    const batch = h.starter.startTask(alpha.id);
    const run = h.only(listWorkstreams(h.store.db, { batchId: batch.id }));
    expect(() => h.starter.startTask(alpha.id)).toThrow(ConflictError);
    expect(() => h.starter.startTask(alpha.id)).toThrow(`already queued (run ${run.id})`);
    await h.jobs.idle();
    expect(listBatches(h.store.db)).toHaveLength(1);
  });

  it("a set with a chain and an independent task makes one batch, titled after the chain's first task", async () => {
    const alpha = h.addTask('Alpha');
    const beta = h.addTask('Beta', { areas: ['ui'], dependsOn: [alpha.id] });
    const gamma = h.addTask('Gamma');
    const started = h.starter.startBatch(h.project.id, {
      title: 'Beta',
      taskIds: [beta.id, alpha.id, gamma.id],
    });
    expect(started.map((b) => [b.title, b.state])).toEqual([['Alpha', 'CUTTING']]);
    await h.jobs.idle();
    const batch = getBatch(h.store.db, h.only(started).id);
    expect(listWorkstreams(h.store.db, { batchId: batch.id }).map((w) => w.taskId)).toEqual([
      beta.id,
      alpha.id,
      gamma.id,
    ]);
    expect(batch.state).toBe('OPEN');
    expect(batch.branch).toBe(batchBranchName('Alpha', batch.id));
    expect(locked()).toHaveLength(1);
  });

  it('starts while another batch of the project is cutting or shipping', async () => {
    const first = h.starter.startTask(h.addTask('Alpha').id);
    expect(h.starter.startTask(h.addTask('Beta').id).state).toBe('CUTTING');
    await h.jobs.idle();
    h.state.write((c) => transitionBatch(c, first.id, { to: 'SHIPPING' }));
    const third = await startedOne(h.addTask('Gamma'));
    expect(third.state).toBe('OPEN');
    expect(listBatches(h.store.db).map((b) => b.state)).toEqual(['SHIPPING', 'OPEN', 'OPEN']);
  });

  it('keeps an OPEN batch and its worktree when asking for work throws', async () => {
    const starter = createBatchStarter({
      ...h.ctx,
      onWorkQueued: () => {
        throw new Error('the scheduler is gone');
      },
    });
    const batch = starter.startTask(h.addTask('Alpha').id);
    await h.jobs.idle();
    const now = getBatch(h.store.db, batch.id);
    expect(now.state).toBe('OPEN');
    expect(existsSync(pathOf(now))).toBe(true);
    expect(locked()).toHaveLength(1);
    expect(branches10db()).toEqual([`refs/heads/${now.branch ?? ''}`]);
    expect(h.cards()).toEqual([]);
  });

  it('refuses a start whose worktree root cannot be made, naming the root, and writes nothing', () => {
    const file = join(h.dataDir, 'not-a-directory');
    writeFileSync(file, '');
    const root = join(file, 'level');
    const starter = createBatchStarter({ ...h.ctx, worktreeRoot: root });
    const alpha = h.addTask('Alpha');
    expect(() => starter.startTask(alpha.id)).toThrow(InvalidError);
    expect(() => starter.startTask(alpha.id)).toThrow(root);
    expect(listBatches(h.store.db)).toEqual([]);
    expect(listWorkstreams(h.store.db, {})).toEqual([]);
  });

  it('leaves a dirty main checkout on another branch exactly as it was', async () => {
    h.git$('switch', '-q', '-c', 'mine');
    writeFileSync(join(h.repo, 'README.md'), '# edited, not committed\n');
    writeFileSync(join(h.repo, 'scratch.txt'), 'untracked\n');
    const snapshot = () => ({
      branch: h.git$('branch', '--show-current'),
      head: h.git$('rev-parse', 'HEAD'),
      index: h.git$('ls-files', '-s'),
      status: h.git$('status', '--porcelain'),
      readme: readFileSync(join(h.repo, 'README.md')),
      scratch: readFileSync(join(h.repo, 'scratch.txt')),
    });
    const before = snapshot();
    for (const title of ['Alpha', 'Beta', 'Gamma']) h.starter.startTask(h.addTask(title).id);
    await h.jobs.idle();
    expect(listBatches(h.store.db).map((b) => b.state)).toEqual(['OPEN', 'OPEN', 'OPEN']);
    expect(snapshot()).toEqual(before);
    expect(before.branch).toBe('mine');
  });

  it('seeds node_modules by clone and seeds nothing else', async () => {
    pushed('.gitignore', 'node_modules/\ndist/\n');
    mkdirSync(join(h.repo, 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(join(h.repo, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;\n');
    mkdirSync(join(h.repo, 'dist'));
    writeFileSync(join(h.repo, 'dist', 'out.js'), 'built\n');
    const batch = await startedOne(h.addTask('Alpha'));
    const path = pathOf(batch);
    expect(batch.state).toBe('OPEN');
    expect(readFileSync(join(path, 'node_modules', 'pkg', 'index.js'), 'utf8')).toBe(
      'module.exports = 1;\n',
    );
    expect(existsSync(join(path, 'dist'))).toBe(false);
    expect(h.logs.lines()).toContainEqual(
      expect.objectContaining({ batchId: batch.id, files: 1, links: 0, skipped: [] }),
    );
  });
});

describe('installing a new worktree’s dependencies', () => {
  function withPnpmProject(): void {
    pushed('.gitignore', 'node_modules/\n');
    pushed('pnpm-lock.yaml', 'lockfileVersion: 9\n');
    mkdirSync(join(h.repo, 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(join(h.repo, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;\n');
  }

  it('runs the install in the seeded worktree, from its own lockfile, before the batch opens', async () => {
    withPnpmProject();
    const batch = await startedOne(h.addTask('Alpha'));
    expect(batch.state).toBe('OPEN');
    expect(h.pnpm.calls()).toEqual([
      `${realpathSync(pathOf(batch))} | install --frozen-lockfile --ignore-scripts --ignore-pnpmfile --store-dir ${h.pnpm.bin} --modules-dir node_modules --virtual-store-dir node_modules/.pnpm`,
    ]);
    const logged = h.logs.lines().find((line) => line['msg'] === 'worktree dependencies installed');
    expect(logged).toMatchObject({ batchId: batch.id });
  });

  describe('a pnpm package whose lockfile is below the repo root', () => {
    const PACKAGE = 'amps/frontend';
    const installLine = (path: string): string =>
      `${realpathSync(path)}/${PACKAGE} | install --frozen-lockfile --ignore-scripts --ignore-pnpmfile --store-dir ${h.pnpm.bin} --modules-dir node_modules --virtual-store-dir node_modules/.pnpm`;
    const packageLogs = (): Record<string, unknown>[] =>
      h.logs.lines().filter((line) => line['msg'] === 'worktree package dependencies');

    function withPackage(): void {
      pushed('.gitignore', 'node_modules/\n');
      pushed(`${PACKAGE}/pnpm-lock.yaml`, 'lockfileVersion: 9\n');
      mkdirSync(join(h.repo, PACKAGE, 'node_modules', 'pkg'), { recursive: true });
      writeFileSync(join(h.repo, PACKAGE, 'node_modules', 'pkg', 'index.js'), 'builder own\n');
    }

    it('installs it from its own folder when the seed is taken, and names the package in the log', async () => {
      withPackage();
      const batch = await startedOne(h.addTask('Alpha'));
      expect(batch.state).toBe('OPEN');
      expect(h.pnpm.calls()).toEqual([installLine(pathOf(batch))]);
      // The builder's own install is not cloned; the install made the folder.
      expect(existsSync(join(pathOf(batch), PACKAGE, 'node_modules', 'pkg'))).toBe(false);
      expect(existsSync(join(pathOf(batch), PACKAGE, 'node_modules'))).toBe(true);
      expect(packageLogs()).toEqual([
        expect.objectContaining({ batchId: batch.id, packageDir: PACKAGE, outcome: 'installed' }),
      ]);
    });

    it('installs it when a shared lane has run, so no seed was taken', async () => {
      withPackage();
      // An unfinished shared batch: a row with no worktree path.
      h.state.write((c) =>
        insertBatch(c, { projectId: h.project.id, title: 'Shared', baseBranch: 'main' }),
      );
      const batch = await startedOne(h.addTask('Alpha'));
      expect(batch.state).toBe('OPEN');
      expect(h.pnpm.calls()).toEqual([installLine(pathOf(batch))]);
      expect(existsSync(join(pathOf(batch), PACKAGE, 'node_modules'))).toBe(true);
      expect(packageLogs()).toEqual([
        expect.objectContaining({ batchId: batch.id, packageDir: PACKAGE, outcome: 'installed' }),
      ]);
    });
  });

  it('runs nothing in a project that is not pnpm’s', async () => {
    pushed('.gitignore', 'node_modules/\n');
    mkdirSync(join(h.repo, 'node_modules'), { recursive: true });
    const batch = await startedOne(h.addTask('Alpha'));
    expect(batch.state).toBe('OPEN');
    expect(h.pnpm.calls()).toEqual([]);
  });

  it('refuses the cut when the install fails, naming the cause, and removes what it made', async () => {
    withPnpmProject();
    // 500 words on 100 lines, the last of them the cause.
    const noise = Array.from({ length: 99 }, (_, i) => `line ${String(i)} ${'word '.repeat(4)}`);
    h.pnpm.failWith(1, [...noise, 'CONNECT tunnel failed, response 403'].join('\n'));
    const task = h.addTask('Alpha');
    const batch = h.starter.startTask(task.id);
    const path = pathOf(batch);
    await h.jobs.idle();
    const card = h.only(h.cards());
    expect(card.title).toContain('installing its packages failed');
    expect(card.body).toContain('CONNECT tunnel failed, response 403');
    // Only the last five lines of the output are quoted, and the log names the rest.
    expect(card.body).toContain('line 95 ');
    expect(card.body).not.toContain('line 94 ');
    expect(card.body).toContain('Full log: ');
    expect(card.body.length).toBeLessThanOrEqual(1200);
    expect(card.body).toContain('registry');
    expect(card.body).toContain(
      'pnpm install --frozen-lockfile --ignore-scripts --ignore-pnpmfile',
    );
    expect(card.detail).toMatchObject({ taskIds: [task.id] });
    expect(listBatches(h.store.db).filter((b) => b.id === batch.id)).toEqual([]);
    expect(existsSync(path)).toBe(false);
    expect(worktrees()).toHaveLength(1);
    expect(branches10db()).toEqual([]);
  });

  it('asks about a host the sandbox blocked the install from, naming the install and the file that needs the host', async () => {
    withPnpmProject();
    // The project's pnpm-lock.yaml named the host when it was added; the builder removed it since.
    allowFoundHosts(h.state, h.project.id, [
      { host: 'registry.npmjs.org', file: 'pnpm-lock.yaml' },
    ]);
    removeNetworkHost(h.state, h.project.id, 'registry.npmjs.org');
    h.pnpm.blockedFrom('registry.npmjs.org');

    h.starter.startTask(h.addTask('Alpha').id);
    await h.jobs.idle();

    const host = h.only(h.cards().filter((c) => c.title === 'Let tasks reach registry.npmjs.org?'));
    const brief = JSON.stringify(host.detail?.['brief']);
    expect(host.body).toBe('registry.npmjs.org');
    expect(brief).toContain("The install failed because 10db's network rules blocked this host.");
    expect(brief).toContain(`Ran install (${INSTALL_SUMMARY})`);
    expect(brief).toContain("The project's pnpm-lock.yaml needs registry.npmjs.org");
    expect(host.recommendation).toBe('Allow for the project');
    expect(host.targets).toEqual([]);
    // The cut's own card ends with what the install's output says: the install, not a gate, was blocked.
    const refused = h.only(
      h.cards().filter((c) => c.title.includes('installing its packages failed')),
    );
    expect(refused.body).toContain('The install was blocked from reaching registry.npmjs.org');
    expect(refused.body).not.toContain('SandboxDebug');
    expect(refused.body).not.toMatch(/the gate was blocked|run the gate again/i);
  });
});

describe('a new copy’s node_modules from a template', () => {
  const VERSION = '10.0.0';
  const LEFT_PAD_LOCKFILE =
    'importers:\n  .:\n    dependencies:\n      left-pad:\n        specifier: 1.3.0\n        version: 1.3.0\n';

  beforeEach(() => {
    h.close();
    h = createDeliveryHarness(
      { workspaceMode: 'worktree' },
      { trigger: false, pnpmVersion: VERSION },
    );
    pushed('.gitignore', 'node_modules/\n');
    pushed('pnpm-lock.yaml', LEFT_PAD_LOCKFILE);
    // The builder's own install in Your folder, which no copy gets.
    mkdirSync(join(h.repo, 'node_modules', 'builders-own'), { recursive: true });
    h.pnpm.makes({ 'node_modules/left-pad/index.js': 'module.exports = 1;\n' });
  });

  const root = (): string => templatesRoot(h.dataDir);

  it('installs once per lockfile: the next copy clones the first one’s install', async () => {
    const first = await startedOne(h.addTask('Alpha'));
    expect(first.state).toBe('OPEN');
    expect(h.pnpm.calls()).toHaveLength(1);
    expect(existsSync(join(pathOf(first), 'node_modules', 'builders-own'))).toBe(false);
    const key = templateKey(pathOf(first), VERSION);
    expect(readdirSync(root())).toEqual([key]);

    const second = await startedOne(h.addTask('Beta'));
    expect(second.state).toBe('OPEN');
    expect(h.pnpm.calls()).toHaveLength(1);
    expect(readFileSync(join(pathOf(second), 'node_modules/left-pad/index.js'), 'utf8')).toBe(
      'module.exports = 1;\n',
    );
    expect(existsSync(join(pathOf(second), 'node_modules', 'builders-own'))).toBe(false);
    expect(readdirSync(root())).toEqual([key]);

    pushed('pnpm-lock.yaml', `${LEFT_PAD_LOCKFILE}# moved on\n`);
    const third = await startedOne(h.addTask('Gamma'));
    expect(h.pnpm.calls()).toHaveLength(2);
    const next = templateKey(pathOf(third), VERSION);
    expect(next).not.toBe(key);
    expect(readdirSync(root())).toContain(next);
  });

  it('removes a template no checkout uses when it cuts', async () => {
    mkdirSync(join(root(), 'f'.repeat(32), 'tree'), { recursive: true });
    await startedOne(h.addTask('Alpha'));
    expect(existsSync(join(root(), 'f'.repeat(32)))).toBe(false);
  });
});

describe('refusing a worktree cut', () => {
  it.each<{
    name: string;
    /** Sets the case up and adds the task to start. */
    arrange: (x: DeliveryHarness) => Promise<TaskDto>;
    /** Runs after the request answered and before its job ran. */
    meanwhile?: (x: DeliveryHarness, batch: BatchDto) => void;
    title: string;
    /** Whether something is left at the worktree path: only what 10db didn't make. */
    kept?: boolean;
    restore?: (x: DeliveryHarness) => void;
  }>([
    {
      name: 'no origin',
      arrange: async (x) => {
        await x.git.head(x.repo);
        x.git$('remote', 'remove', 'origin');
        return x.addTask('Alpha');
      },
      title: 'the project has no origin remote',
    },
    {
      name: 'origin is not GitHub',
      arrange: async (x) => {
        x.git$('remote', 'set-url', 'origin', 'https://gitlab.com/acme/widgets.git');
        await x.git.head(x.repo);
        return x.addTask('Alpha');
      },
      title: "origin isn't on github.com",
    },
    {
      name: 'the base branch is missing on origin',
      arrange: (x) => {
        x.state.write((c) => patchProject(c, x.project.id, { baseBranch: 'nope' }));
        return Promise.resolve(x.addTask('Alpha'));
      },
      title: "10db couldn't reach origin",
    },
    {
      name: 'gh is signed out',
      arrange: (x) => {
        x.gh.auth = 'signed_out';
        return Promise.resolve(x.addTask('Alpha'));
      },
      title: "GitHub isn't signed in",
    },
    {
      name: 'gh is not installed',
      arrange: (x) => {
        x.gh.auth = 'not_installed';
        return Promise.resolve(x.addTask('Alpha'));
      },
      title: "the GitHub tool isn't installed",
    },
    {
      name: "a dependency's batch was abandoned",
      arrange: (x) => {
        // Made in the database only, so the git state the row checks holds nothing of it.
        const dep = x.addTask('Dep', { areas: ['ui'] });
        const abandoned = x.state.write((c) => {
          const b = insertBatch(c, { projectId: x.project.id, title: 'Dep', baseBranch: 'main' });
          return transitionBatch(c, b.id, {
            to: 'OPEN',
            patch: { branch: '10db/dep-0a1b2c3d', baseSha: 'a'.repeat(40), repo: 'acme/widgets' },
          });
        });
        const ws = x.state.write((c) =>
          insertWorkstream(c, dep.id, {
            first: { model: 'claude-sonnet-5-5', effort: 'medium' },
            batchId: abandoned.id,
          }),
        );
        x.settle(ws.id, 'DONE');
        x.state.write((c) => transitionBatch(c, abandoned.id, { to: 'ABANDONED' }));
        return Promise.resolve(x.addTask('Alpha', { dependsOn: [dep.id] }));
      },
      title: "the code they need isn't on the main branch yet",
    },
    {
      name: 'the base tree uses filters',
      arrange: (x) => {
        x.commit('.gitattributes', '*.bin filter=lfs diff=lfs merge=lfs -text\n');
        x.git$('push', '-q', 'origin', 'main');
        return Promise.resolve(x.addTask('Alpha'));
      },
      title: 'uses git filters',
    },
    {
      name: 'the worktree path exists',
      arrange: (x) => Promise.resolve(x.addTask('Alpha')),
      meanwhile: (_x, batch) => {
        mkdirSync(pathOf(batch), { recursive: true });
      },
      title: 'already exists',
      kept: true,
    },
    {
      name: "the seed can't be read",
      arrange: (x) => {
        x.commit('.gitignore', 'node_modules/\n');
        x.git$('push', '-q', 'origin', 'main');
        mkdirSync(join(x.repo, 'node_modules', 'locked'), { recursive: true });
        chmodSync(join(x.repo, 'node_modules', 'locked'), 0o000);
        return Promise.resolve(x.addTask('Alpha'));
      },
      title: "10db couldn't set up its copy",
      restore: (x) => {
        chmodSync(join(x.repo, 'node_modules', 'locked'), 0o700);
      },
    },
  ])(
    'refuses when $name: a card, the row gone, the task startable, nothing made left',
    async ({ arrange, meanwhile, title, kept = false, restore }) => {
      const task = await arrange(h);
      try {
        const batch = h.only(
          h.starter.startBatch(h.project.id, { title: task.title, taskIds: [task.id] }),
        );
        const path = pathOf(batch);
        meanwhile?.(h, batch);
        await h.jobs.idle();
        expect(h.cards().map((c) => c.title)).toEqual([expect.stringContaining(title)]);
        expect(h.only(h.cards()).detail).toMatchObject({ taskIds: [task.id] });
        expect(listBatches(h.store.db).filter((b) => b.id === batch.id)).toEqual([]);
        const ws = h.only(listWorkstreams(h.store.db, {}).filter((w) => w.taskId === task.id));
        expect(ws).toMatchObject({ state: 'CANCELLED', batchId: null });
        expect(worktrees()).toHaveLength(1);
        expect(existsSync(path)).toBe(kept);
        expect(branches10db()).toEqual([]);
        expect(h.starter.startTask(task.id).state).toBe('CUTTING');
        await h.jobs.idle();
      } finally {
        restore?.(h);
      }
    },
  );

  it('a shutdown mid-cut leaves the CUTTING row for recovery', async () => {
    const ssh = hangingSsh(30);
    h.close();
    h = createDeliveryHarness(
      { workspaceMode: 'worktree' },
      { trigger: false, networkEnv: ssh.env },
    );
    // Before the daemon first sees the checkout, which records origin's URLs: the fetch goes over
    // ssh, whose ssh is the hanging stand-in.
    h.git$('remote', 'set-url', 'origin', 'git@github.com:acme/widgets.git');
    try {
      const batch = h.starter.startTask(h.addTask('Alpha').id);
      await ssh.childPid();
      await h.jobs.stop();
      expect(getBatch(h.store.db, batch.id).state).toBe('CUTTING');
      expect(worktrees()).toHaveLength(1);
      expect(existsSync(pathOf(batch))).toBe(false);
      expect(branches10db()).toEqual([]);
      expect(h.cards()).toEqual([]);
    } finally {
      ssh.cleanup();
    }
  });
});

describe('fix tasks in worktree mode', () => {
  it('a fix task with batchId joins an OPEN worktree batch', async () => {
    const alpha = h.addTask('Alpha');
    const batch = await startedOne(alpha);
    const fix = h.addTask('Fix', { areas: ['ui'] });
    const answered = h.starter.startBatch(h.project.id, {
      title: 'Fix',
      taskIds: [fix.id],
      batchId: batch.id,
    });
    expect(answered.map((b) => b.id)).toEqual([batch.id]);
    await h.jobs.idle();
    expect(listWorkstreams(h.store.db, { batchId: batch.id }).map((w) => w.taskId)).toEqual([
      alpha.id,
      fix.id,
    ]);
    expect(listBatches(h.store.db)).toHaveLength(1);
    expect(locked()).toHaveLength(1);
    expect(h.ticks.count).toBe(2);
    expect(h.cards()).toEqual([]);
  });

  it('adds nothing and raises a card when the worktree left the batch branch', async () => {
    const batch = await startedOne(h.addTask('Alpha'));
    gitIn(pathOf(batch), 'switch', '-q', '--detach');
    const fix = h.addTask('Fix', { areas: ['ui'] });
    h.starter.startBatch(h.project.id, { title: 'Fix', taskIds: [fix.id], batchId: batch.id });
    await h.jobs.idle();
    expect(listWorkstreams(h.store.db, { batchId: batch.id }).map((w) => w.taskId)).not.toContain(
      fix.id,
    );
    const card = h.only(h.cards());
    expect(card.body).toContain(
      `folder is on a detached HEAD, and the work's branch is ${batch.branch ?? ''}`,
    );
    expect(card.body).toContain(pathOf(batch));
  });

  it('refuses a batchId that names no batch', () => {
    const fix = h.addTask('Fix', { areas: ['ui'] });
    expect(() =>
      h.starter.startBatch(h.project.id, {
        title: 'Fix',
        taskIds: [fix.id],
        batchId: mintId('Batch'),
      }),
    ).toThrow(ConflictError);
  });

  it("refuses a batchId of another project's batch", async () => {
    await startedOne(h.addTask('Alpha'));
    const elsewhere = seedProject(h.store, {
      repoPath: `${h.repo}-other`,
      delivery: 'pull_request',
      prTitlePrefix: 'fix',
    });
    const other = h.state.write((c) => {
      const b = insertBatch(c, { projectId: elsewhere.id, title: 'x', baseBranch: 'main' });
      return transitionBatch(c, b.id, { to: 'OPEN' });
    });
    const fix = h.addTask('Fix', { areas: ['ui'] });
    expect(() =>
      h.starter.startBatch(h.project.id, { title: 'Fix', taskIds: [fix.id], batchId: other.id }),
    ).toThrow(ConflictError);
  });
});
