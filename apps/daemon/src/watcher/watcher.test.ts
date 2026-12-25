import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import {
  BuilderOwns,
  ConflictError,
  GUARDRAIL_DIFF_DETAIL,
  GuardrailDiffDetail,
  SkipKind,
  SkipSource,
  TaskStatus,
  WorkstreamState,
  type BatchId,
  type InboxItemDto,
  type ProjectDto,
  type TaskDto,
  type WorkstreamDto,
  type WorkstreamId,
  DecisionRule,
  mintId,
} from '@10db/contracts';
import {
  acquireClaims,
  insertPass,
  setRuleAsking,
  claimRequestsForTask,
  copyHazardNames,
  createTestStore,
  endSession,
  insertBatch,
  insertSession,
  insertTask,
  insertWorkstream,
  listInbox,
  getProject,
  patchWorkstream,
  patchBatch,
  patchProject,
  transitionBatch,
  releaseClaims,
  seedProject,
  recordSkip,
  setTaskStatus,
  transitionWorkstream,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { noticesPosted } from '../../test/notices-posted';
import {
  createTempRepo,
  homeOutsideTemp,
  isolatedGitEnv,
  seedWorkstream,
  tempDir,
  type TempDir,
  waitFor,
  waitForAsync,
} from '../../test/fixtures';
import { ManualClock, systemClock } from '../clock';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { createGit } from '../git';
import {
  BY_ANSWER,
  CardTier,
  createGuardrailAnswers,
  createInboxService,
  decidedByBuilder,
  stampFile,
  trustedWrites,
  type InboxService,
} from '../inbox';
import { silentLogger, type Logger } from '../log';
import { createWatcher, systemWatch, type WatchFn, type Watcher } from './index';

interface FakeWatch {
  readonly watch: WatchFn;
  readonly open: Map<string, { onChange(rel: string): void; onError(error: Error): void }>;
  readonly closed: string[];
}

function fakeWatch(): FakeWatch {
  const open = new Map<string, { onChange(rel: string): void; onError(error: Error): void }>();
  const closed: string[] = [];
  return {
    open,
    closed,
    watch: (root, onChange, onError) => {
      open.set(root, { onChange, onError });
      return {
        close() {
          open.delete(root);
          closed.push(root);
        },
      };
    },
  };
}

let close: () => void;
let base: ReturnType<typeof createTestStore>['store'];
let state: StateStore;
let inbox: InboxService;
let repo: { path: string; cleanup(): void };
let home: { path: string; cleanup(): void };
let project: ProjectDto;
let clock: ManualClock;
let logged: { obj: Record<string, unknown>; msg: string | undefined }[];
let fake: FakeWatch;
let watcher: Watcher;

beforeEach(() => {
  ({ store: base, close } = createTestStore());
  const bus = createEventBus();
  state = createStateStore(base, bus);
  home = homeOutsideTemp('watcher-home');
  const guardrailAnswers = createGuardrailAnswers({
    state,
    git: createGit(),
    clock: systemClock,
    home: home.path,
    logger: silentLogger,
  });
  inbox = createInboxService({
    state,
    onParkedAnswer: () => undefined,
    onFlagAnswerInWrite: (ctx, item, answer) => guardrailAnswers.onAnswer(ctx, item, answer),
  });
  repo = createTempRepo();
  project = seedProject(base, { repoPath: repo.path });
  clock = new ManualClock();
  fake = fakeWatch();
  logged = [];
  const recording: Logger = {
    ...silentLogger,
    info: (obj, msg) => logged.push({ obj: obj as Record<string, unknown>, msg }),
  };
  watcher = createWatcher({
    state,
    bus,
    inbox,
    git: createGit(),
    logger: recording,
    clock,
    watch: fake.watch,
    batchMs: 500,
    // These tests are about what a write cards, not when: a stray cards at its first batch.
    strayWaitMs: 0,
  });
});
afterEach(() => {
  watcher.stop();
  close();
  repo.cleanup();
  home.cleanup();
});

/** Claims the task's areas and moves the workstream to RUNNING, as the scheduler and runner would. */
function running(title = 'Alpha', areas = ['api']): { task: TaskDto; workstream: WorkstreamDto } {
  const seeded = seedWorkstream(base, { project, title, areas });
  state.write((ctx) => {
    acquireClaims(ctx, {
      projectId: project.id,
      workstreamId: seeded.workstream.id,
      requests: claimRequestsForTask(seeded.task, project),
      leaseExpiresAt: '2999-01-01T00:00:00.000Z',
    });
    transitionWorkstream(ctx, seeded.workstream.id, { to: WorkstreamState.Starting, fence: null });
    transitionWorkstream(ctx, seeded.workstream.id, { to: WorkstreamState.Running, fence: null });
  });
  return seeded;
}

const openFlags = (): InboxItemDto[] =>
  listInbox(base.db, { states: ['OPEN'] }).filter((i) => i.kind === 'flag');
// A stamped card ends its body with the short stamp of the version it shows; most tests are about the rest.
const VERSION_LINE = /\nVersion [0-9a-f]{12}$/;
// The block that says what the file is for follows the card's own lines.
const EXPLANATION = /\n\nWhat it is: [\s\S]*?(?=\nVersion [0-9a-f]{12}$|$)/;
const flags = (): InboxItemDto[] =>
  openFlags().map((i) => ({
    ...i,
    body: i.body.replace(EXPLANATION, '').replace(VERSION_LINE, ''),
  }));
// A write outside every claim to a path that is no guardrail asks nothing: it is a notice in Activity.
const strayNotices = () => noticesPosted(base.db).filter((n) => n.key.startsWith('stray-write:'));
const noticedPaths = (): string[] => strayNotices().map((n) => n.body.split('\n')[0] ?? '');
const emit = (rel: string) => {
  fake.open.get(repo.path)?.onChange(rel);
};
const touch = (rel: string) => {
  mkdirSync(dirname(join(repo.path, rel)), { recursive: true });
  writeFileSync(join(repo.path, rel), 'x');
};
const commitAll = (rel: string, text: string): void => {
  mkdirSync(dirname(join(repo.path, rel)), { recursive: true });
  writeFileSync(join(repo.path, rel), text);
  execFileSync('git', ['add', rel], { cwd: repo.path, env: isolatedGitEnv() });
  execFileSync('git', ['commit', '-q', '-m', `Add ${rel}`], {
    cwd: repo.path,
    env: isolatedGitEnv(),
  });
};

describe('watcher', () => {
  // Value: protects=a batch of any size is checked and its stray writes still card or are told;
  // fails_when=a long path list is put on one git command line again, dropping the whole batch;
  // why_new=escaped bug: "watcher batch failed: spawn E2BIG" when node_modules was cloned or deleted;
  // no_claim=how long such a batch takes
  it('checks a batch too long for one command line and still cards the guardrail write in it', async () => {
    running();
    watcher.sync();
    // Past ARG_MAX on macOS and Linux.
    for (let i = 0; i < 50_000; i += 1) emit(`node_modules/${'x'.repeat(100)}/${String(i)}.js`);
    touch('docs/AGENTS.md');
    touch('docs/new.md');
    emit('docs/AGENTS.md');
    emit('docs/new.md');
    await watcher.flush();

    expect(flags().map((f) => f.body)).toEqual(['docs/AGENTS.md']);
    expect(noticedPaths()).toEqual(['docs/new.md']);
  });

  // Value: protects=a single stray card closing when its lane gets the covering claim; fails_when=the card's
  // "Written while" line keeps it from matching; why_new=claims, audit bug 107; no_claim=a card a failed
  // run left, which stays open
  it('closes a stray card written during a pass once its lane holds a claim covering the path', async () => {
    // A pass in Your folder, whose lane is working.
    const { task, workstream } = state.write((ctx) => {
      const task = insertTask(ctx, project.id, {
        title: 'Alpha',
        acceptanceCriteria: ['x'],
        areas: ['api'],
      });
      const { batch } = insertPass(ctx, {
        id: mintId('Pass'),
        projectId: project.id,
        name: 'Polish',
        pageCap: 4,
        returnBranch: 'main',
        startSha: 'a'.repeat(40),
        copyId: null,
        copyState: 'gone',
        teardownCommand: null,
        teardownSha: null,
        branch: '10db/polish-abc123',
        baseBranch: 'main',
        repo: null,
        taskIds: [task.id],
      });
      const workstream = insertWorkstream(ctx, task.id, {
        batchId: batch.id,
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
      return { task, workstream };
    });
    state.write((ctx) => {
      acquireClaims(ctx, {
        projectId: project.id,
        workstreamId: workstream.id,
        requests: claimRequestsForTask(task, project),
        leaseExpiresAt: '2999-01-01T00:00:00.000Z',
      });
      transitionWorkstream(ctx, workstream.id, { to: WorkstreamState.Starting, fence: null });
      transitionWorkstream(ctx, workstream.id, { to: WorkstreamState.Running, fence: null });
      setRuleAsking(ctx, project.id, DecisionRule.StrayWrite, true);
    });
    watcher.sync();
    touch('src/ui/new.ts');
    emit('src/ui/new.ts');
    clock.advance(500);
    await watcher.flush();
    expect(flags().map((f) => f.body)).toEqual(['src/ui/new.ts\nWritten while Alpha was working']);

    state.write((ctx) => {
      acquireClaims(ctx, {
        projectId: project.id,
        workstreamId: workstream.id,
        requests: [{ kind: 'area', name: 'ui' }],
        leaseExpiresAt: '2999-01-01T00:00:00.000Z',
      });
    });

    await waitForAsync(async () => {
      await watcher.flush();
      return openFlags().length === 0;
    });
  });

  // Value: protects=a write outside every claim to a path that is no guardrail is a notice in Activity,
  // told once, and raises no card, while a guardrail path (agent instructions) still raises its card;
  // fails_when=a stray to an ordinary path cards the builder again, or a guardrail path goes quiet;
  // why_new=escaped bug: 58 stray-write cards were answered with a choice that changed nothing;
  // no_claim=the notice says nothing of who wrote the path beyond the lanes working
  it('tells a write outside every claim to an ordinary path once as a notice and raises no card, but cards a guardrail path', async () => {
    const { workstream } = running();
    watcher.sync();
    touch('src/api/fine.ts');
    touch('docs/stray.md');
    touch('docs/AGENTS.md');
    touch('.github/workflows/x.yml');
    emit('src/api/fine.ts');
    emit('docs/stray.md');
    emit('docs/stray.md');
    emit('docs/AGENTS.md');
    emit('.github/workflows/x.yml');
    clock.advance(500);
    await watcher.flush();
    emit('docs/stray.md');
    await watcher.flush();

    expect(noticedPaths()).toEqual(['docs/stray.md']);
    expect(strayNotices()[0]).toMatchObject({
      line: 'A write outside every claim: docs/stray.md',
      projectId: project.id,
    });
    const open = flags();
    expect(open).toHaveLength(2);
    // Agent instructions keep the card they had: the builder's, with Trust This Version and no diff.
    const instructions = open.find((card) => card.body === 'docs/AGENTS.md');
    expect(instructions).toMatchObject({
      title: 'A file changed that no task was working on',
      targets: [{ workstreamId: workstream.id, sessionId: null }],
    });
    expect(instructions?.detail).toMatchObject({
      path: 'docs/AGENTS.md',
      candidates: [workstream.id],
    });
    expect(instructions?.detail).not.toHaveProperty('guardrailDiff');
    expect(instructions?.options.map((o) => o.label)).toEqual(['Trust This Version', 'Dismiss']);
    // A path on the guardrail list is a card with the file's text, and Keep or Revert.
    const guarded = open.find((card) => card.body === '.github/workflows/x.yml');
    expect(guarded).toMatchObject({
      title: 'A task changed your CI workflows. Keep the change?',
      targets: [{ workstreamId: workstream.id, sessionId: null }],
    });
    expect(guarded?.detail).toMatchObject({ path: '.github/workflows/x.yml' });
    const written = GuardrailDiffDetail.parse(guarded?.detail?.[GUARDRAIL_DIFF_DETAIL]);
    expect(written).toMatchObject({ shown: 'text', isNew: true, cut: false });
    expect(written.shown === 'text' ? written.text : '').toContain('+x');
    expect(guarded?.options.map((o) => o.label)).toEqual(['Keep', 'Revert']);
  });

  // Value: protects=a stray write onto a guardrail path is a builder card with its diff, and Revert puts the
  // committed file back or keeps a verified copy before removing an untracked one; fails_when=the card loses
  // its diff, Revert leaves the lane's edit in place, or removes an untracked file with no copy kept;
  // why_new=permissions and data loss (the watcher's guardrail card, a removal); no_claim=the held pull
  // request, or paths outside the list
  it('shows a tracked guardrail file as a diff, and Revert restores it from HEAD or keeps a copy of an untracked one first', async () => {
    commitAll('.github/workflows/ci.yml', 'on: push\n');
    running();
    watcher.sync();
    writeFileSync(join(repo.path, '.github/workflows/ci.yml'), 'on: pull_request\n');
    touch('.github/workflows/new.yml');
    emit('.github/workflows/ci.yml');
    emit('.github/workflows/new.yml');
    clock.advance(500);
    await watcher.flush();

    const tracked = flags().find((card) => card.body === '.github/workflows/ci.yml');
    const shown = GuardrailDiffDetail.parse(tracked?.detail?.[GUARDRAIL_DIFF_DETAIL]);
    expect(shown).toMatchObject({ shown: 'text', isNew: false });
    expect(shown.shown === 'text' ? shown.text : '').toMatch(/-on: push\n\+on: pull_request/);
    const untracked = flags().find((card) => card.body === '.github/workflows/new.yml');
    if (tracked === undefined || untracked === undefined) throw new Error('both cards raise');

    inbox.answer(tracked.id, { choice: 'Revert' });
    inbox.answer(untracked.id, { choice: 'Revert' });
    await waitFor(() => !existsSync(join(repo.path, '.github/workflows/new.yml')));
    // The restore may replace the file, so a read in between finds it missing: wait past that.
    await waitFor(() => {
      try {
        return readFileSync(join(repo.path, '.github/workflows/ci.yml'), 'utf8') === 'on: push\n';
      } catch {
        return undefined;
      }
    });
    // The removed file's bytes are kept under the home, in a folder named for when and what they were.
    const kept = join(home.path, '.10db', 'kept', project.id);
    const [stamped = ''] = readdirSync(kept);
    expect(stamped).toMatch(/^\d{8}T\d{6}Z-[0-9a-f]{12}$/);
    expect(readFileSync(join(kept, stamped, '.github/workflows/new.yml'), 'utf8')).toBe('x');
    // The card's answer says what was done, and names the kept path.
    const answered = await waitFor(() => {
      const card = listInbox(base.db, { states: ['RESOLVED'] }).find((c) => c.id === untracked.id);
      return card?.answer?.note?.includes(kept) === true ? card : undefined;
    });
    expect(answered.answer?.note).toContain('.github/workflows/new.yml');
  });

  // Value: protects=an ordinary write outside every claim is told only once it has outlasted the wait, and a
  // sensitive one is carded at once; fails_when=a stray that settles within the wait is still told, or the
  // wait holds back a sensitive path's card; why_new=claims (core): six copy cards for make api-client's
  // generated files each closed by themselves within two minutes; no_claim=the step end tells what still waits
  it("holds an ordinary write outside every claim for the wait and tells it only if it hasn't settled, while a sensitive write cards at once", async () => {
    watcher.stop();
    watcher = createWatcher({
      state,
      inbox,
      git: createGit(),
      logger: silentLogger,
      clock,
      watch: fake.watch,
      batchMs: 500,
    });
    running();
    watcher.sync();
    for (const rel of ['docs/stray.md', 'docs/settled.md', '.mcp.json']) {
      touch(rel);
      emit(rel);
    }
    clock.advance(500);
    await watcher.flush();
    expect(flags().map((c) => c.body)).toEqual(['.mcp.json']);
    expect(noticedPaths()).toEqual([]);

    // One of the writes is committed within the wait, which settles it.
    execFileSync('git', ['add', 'docs/settled.md'], { cwd: repo.path, env: isolatedGitEnv() });
    execFileSync('git', ['commit', '-q', '-m', 'Add settled.md'], {
      cwd: repo.path,
      env: isolatedGitEnv(),
    });
    // The production wait is three minutes from the batch that first saw the write.
    clock.advance(3 * 60_000 - 1_000);
    await watcher.flush();
    expect(flags()).toHaveLength(1);
    expect(noticedPaths()).toEqual([]);
    // The batch that reads the held write again fails, as git can't read the checkout: the write still
    // waits, and is read again after another wait.
    const gitDir = join(repo.path, '.git');
    chmodSync(gitDir, 0o000);
    try {
      clock.advance(1_000);
      await watcher.flush();
    } finally {
      chmodSync(gitDir, 0o755);
    }
    expect(flags()).toHaveLength(1);
    clock.advance(3 * 60_000);
    await watcher.flush();
    expect(flags().map((c) => c.body)).toEqual(['.mcp.json']);
    expect(noticedPaths()).toEqual(['docs/stray.md']);
  });

  // Value: protects=a stray notice names the run that left the file; fails_when=a failed run's leftover is pinned
  // on whichever lanes are running; why_new=escaped bug: a Diagnostic run's .proof file carded two other lanes;
  // no_claim=a run that never named the file is found
  it('names the failed run whose skipped call named a leftover file, not the lanes running now', async () => {
    running();
    const left = seedWorkstream(base, { project, title: 'Diagnostic', areas: ['api'] });
    const named = ['docs/notes.md.proof', 'docs/later.md'];
    base.write((ctx) => {
      transitionWorkstream(ctx, left.workstream.id, { to: WorkstreamState.Starting, fence: null });
      transitionWorkstream(ctx, left.workstream.id, { to: WorkstreamState.Running, fence: null });
      transitionWorkstream(ctx, left.workstream.id, { to: WorkstreamState.Failed, fence: null });
      named.forEach((rel, i) =>
        recordSkip(ctx, {
          workstreamId: left.workstream.id,
          sessionId: null,
          toolName: 'apply_patch',
          toolUseId: `call-${String(i)}`,
          callKey: null,
          summary: `Delete ${repo.path}/${rel}.`,
          kind: SkipKind.Classifier,
          limit: null,
          reason: 'deletes a file',
          source: SkipSource.TendbJudge,
        }),
      );
    });
    watcher.sync();
    const hour = 3600;
    const now = Date.now() / 1000;
    for (const [rel, at] of [
      ['docs/notes.md.proof', now - hour],
      ['docs/notes.md', now - hour],
      // Written after the run failed: a running lane's write, whatever the run said.
      ['docs/later.md', now + hour],
    ] as const) {
      touch(rel);
      utimesSync(join(repo.path, rel), at, at);
      emit(rel);
    }
    await watcher.flush();

    // The one notice names the leftover's run; a path the run named only as part of a longer name, or
    // wrote after failing, is not its.
    const lines = strayNotices().flatMap((n) => n.body.split('\n'));
    expect(lines).toContain('docs/notes.md.proof');
    expect(lines).toContain('Left by the failed run of "Diagnostic", which named it');
    expect(lines.filter((line) => line.startsWith('Left by'))).toHaveLength(1);
    expect(lines.indexOf('Left by the failed run of "Diagnostic", which named it')).toBe(
      lines.indexOf('docs/notes.md.proof') + 1,
    );
    expect(lines).toContain('docs/notes.md');
    expect(lines).toContain('docs/later.md');
    expect(flags()).toEqual([]);
  });

  describe('a stray card with nothing left to do', () => {
    // The card an earlier daemon raised for an ordinary path, which is a notice now: it still closes.
    const raiseStray = (rel: string, workstreamId: WorkstreamId) => {
      watcher.sync();
      touch(rel);
      inbox.flag({
        projectId: project.id,
        workstreamId,
        tier: CardTier.Ask,
        urgency: 'high',
        closesWhen: BY_ANSWER,
        decision: decidedByBuilder(BuilderOwns.Guardrails),
        title: 'Write outside every claim',
        body: rel,
        detail: { path: rel, candidates: [workstreamId] },
        foldKey: `stray-write:${project.id}:${rel}`,
      });
      expect(flags()).toHaveLength(1);
    };
    const commit = (rel: string) => {
      execFileSync('git', ['add', rel], { cwd: repo.path, env: isolatedGitEnv() });
      execFileSync('git', ['commit', '-q', '-m', `Add ${rel}`], {
        cwd: repo.path,
        env: isolatedGitEnv(),
      });
    };

    it('closes once its path is committed and clean or no unfinished task could own it, but not while a lane could', async () => {
      const { task, workstream } = running();
      raiseStray('docs/stray.md', workstream.id);
      expect(await watcher.resolveSettledStrays()).toBe(0);
      commit('docs/stray.md');
      expect(await watcher.resolveSettledStrays()).toBe(1);
      expect(flags()).toEqual([]);

      raiseStray('docs/other.md', workstream.id);
      base.write((ctx) => {
        transitionWorkstream(ctx, workstream.id, { to: WorkstreamState.Failed, fence: null });
      });
      // A failed run of an open task can be retried, so it could still own the write.
      expect(await watcher.resolveSettledStrays()).toBe(0);
      expect(flags()).toHaveLength(1);
      base.write((ctx) => {
        setTaskStatus(ctx, task.id, TaskStatus.Cancelled);
      });
      expect(await watcher.resolveSettledStrays()).toBe(1);
    });

    it('stays open for a guardrail path, committed or not, until the builder answers', async () => {
      const { workstream } = running();
      raiseStray('docs/AGENTS.md', workstream.id);
      commit('docs/AGENTS.md');
      expect(await watcher.resolveSettledStrays()).toBe(0);
      expect(flags()).toHaveLength(1);
    });
  });

  it('tells a write under a nested node_modules that git reports', async () => {
    running();
    watcher.sync();
    touch('src/node_modules/index.js');
    emit('src/node_modules/index.js');
    await watcher.flush();
    expect(noticedPaths()).toEqual(['src/node_modules/index.js']);
  });

  it.each([
    '.git/info/exclude',
    '.git/hooks/pre-commit',
    '.git/config',
    '.git/modules/lib/hooks/pre-commit',
    '.git/modules/lib/config',
    '.git/worktrees/feat/config',
    '.git/HOOKS/pre-commit',
  ])('flags a write to %s', async (rel) => {
    running();
    watcher.sync();
    touch(rel);
    emit(rel);
    emit('.git/index');
    emit('.git/refs/heads/main');
    // A submodule's gc output raises nothing.
    touch('.git/modules/lib/info/refs');
    emit('.git/modules/lib/info/refs');
    touch('.git/modules/lib/objects/info/packs');
    emit('.git/modules/lib/objects/info/packs');
    await watcher.flush();
    expect(flags().map((f) => f.body.split('\n')[0])).toEqual([rel]);
  });

  it('never runs a core.fsmonitor script from the repository config', async () => {
    running();
    const scripts = tempDir('fsmonitor').path;
    const marker = join(scripts, 'ran');
    const script = join(scripts, 'hook.sh');
    writeFileSync(script, `#!/bin/sh\ntouch '${marker}'\n`);
    chmodSync(script, 0o755);
    execFileSync('git', ['config', 'core.fsmonitor', script], {
      cwd: repo.path,
      env: isolatedGitEnv(),
    });
    watcher.sync();
    touch('docs/a.md');
    emit('docs/a.md');
    await watcher.flush();
    expect(noticedPaths()).toEqual(['docs/a.md']);
    expect(existsSync(marker)).toBe(false);
  });

  it('flags a gitignored sensitive file but not an ordinary ignored one', async () => {
    running();
    writeFileSync(join(repo.path, '.gitignore'), 'dist/\n.env\n.claude/\nscratch/\n');
    touch('dist/x.js');
    touch('.env');
    touch('.claude/settings.local.json');
    touch('scratch/s/source/.env.example');
    watcher.sync();
    emit('dist/x.js');
    emit('.env');
    emit('scratch/s/source/.env.example');
    emit('.claude/settings.local.json');
    emit('.claude/gone.json');
    await watcher.flush();
    expect(
      flags()
        .map((f) => f.body)
        .sort(),
    ).toEqual(['.claude/settings.local.json', '.env']);
  });

  describe('a sensitive file a commit brought in', () => {
    /** Commits `rel` as a lane's commit-tool call does: the file arrives tracked, and the worktree equals HEAD. */
    const commitFile = (rel: string) => {
      touch(rel);
      execFileSync('git', ['add', rel], { cwd: repo.path, env: isolatedGitEnv() });
      execFileSync('git', ['commit', '-q', '-m', `Add ${rel}`], {
        cwd: repo.path,
        env: isolatedGitEnv(),
      });
    };

    it.each(['apps/daemon/.env.local', '.mcp.json', '.claude/settings.json'])(
      'still flags %s that a lane commits before its batch runs, since no base brought it',
      async (rel) => {
        running();
        watcher.sync();
        commitFile(rel);
        emit(rel);
        await watcher.flush();
        expect(flags().map((f) => f.body.split('\n')[0])).toEqual([rel]);
      },
    );

    it('still flags that file once a lane edits it', async () => {
      running();
      commitFile('apps/daemon/.env.local');
      watcher.sync();
      writeFileSync(join(repo.path, 'apps/daemon/.env.local'), 'KEY=lane');
      emit('apps/daemon/.env.local');
      await watcher.flush();
      expect(flags().map((f) => f.body)).toEqual(['apps/daemon/.env.local']);
    });

    it('still flags a lane that deletes it', async () => {
      running();
      commitFile('apps/daemon/.env.local');
      watcher.sync();
      rmSync(join(repo.path, 'apps/daemon/.env.local'));
      emit('apps/daemon/.env.local');
      await watcher.flush();
      expect(flags()).toHaveLength(1);
    });

    it('still flags a new .env.local the lane wrote that no commit holds', async () => {
      running();
      watcher.sync();
      touch('apps/daemon/.env.local');
      emit('apps/daemon/.env.local');
      await watcher.flush();
      expect(flags().map((f) => f.body)).toEqual(['apps/daemon/.env.local']);
    });
  });

  describe('a guardrail file and what is committed', () => {
    const agent = '.claude/agents/x.md';
    const rewrite = async (text: string) => {
      writeFileSync(join(repo.path, agent), text);
      emit(agent);
      await watcher.flush();
    };
    /** A running lane whose first session started at the checkout's HEAD, as the runner records it. */
    const startedHere = () => {
      commitAll(agent, 'one\n');
      const { workstream } = running();
      const baseHead = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: repo.path,
        env: isolatedGitEnv(),
        encoding: 'utf8',
      }).trim();
      state.write((ctx) => {
        patchWorkstream(ctx, workstream.id, null, { baseHead });
      });
      watcher.sync();
    };

    // Value: protects=a guardrail card opens only for content that differs from the commit, and closes once the
    // file is back to it; fails_when=a same-bytes rewrite cards again, or a restored file keeps its card;
    // why_new=escaped bug: two "A task edited your hooks" cards with nothing to show; no_claim=bulk cards
    it('raises no card for the same bytes, cards a change, and closes the card once the file is back', async () => {
      startedHere();
      await rewrite('one\n');
      expect(flags()).toEqual([]);

      await rewrite('two\n');
      expect(flags().map((f) => f.title)).toEqual(['A task changed your hooks. Keep the change?']);
      await rewrite('one\n');
      expect(flags()).toEqual([]);

      await rewrite('three\n');
      writeFileSync(join(repo.path, agent), 'one\n');
      // With no event, as after a restart.
      expect(await watcher.resolveSettledStrays()).toBe(1);
      expect(flags()).toEqual([]);
    });

    // Value: protects=a change a task committed before its batch ran still cards, with the diff from where the
    // task started; fails_when=the commit hides the change, or the card shows an empty diff or offers a Revert
    // that restores the same bytes; why_new=permissions (the guardrail card); no_claim=a finished task's commit
    it('cards a change the task committed, with its diff and no Revert, and leaves that card open', async () => {
      startedHere();
      commitAll(agent, 'two\n');
      emit(agent);
      await watcher.flush();

      const [card] = flags();
      const shown = GuardrailDiffDetail.parse(card?.detail?.[GUARDRAIL_DIFF_DETAIL]);
      expect(shown.shown === 'text' ? shown.text : '').toMatch(/-one\n\+two/);
      expect(card?.options.map((o) => o.label)).toEqual(['Keep']);
      expect(await watcher.resolveSettledStrays()).toBe(0);
      expect(flags()).toHaveLength(1);
    });
  });

  // Value: protects=a write inside another task's claim to an ordinary path is a notice in Activity naming
  // writer and holder, told once, while a guardrail path inside the claim still raises the builder's card;
  // fails_when=an ordinary claim write cards the builder again (29 in a day, all answered Keep It), or a
  // guardrail path goes quiet; why_new=escaped noise in the claims (core): 29 Keep It cards in 24 hours;
  // no_claim=sensitive paths, which the same split sends to a card
  it('tells a write inside the claim of a workstream that is not running as a notice, but cards a guardrail path', async () => {
    const a = running('Alpha', ['api']);
    const idle = seedWorkstream(base, { project, title: 'Beta', areas: ['ui'] });
    state.write((ctx) => {
      acquireClaims(ctx, {
        projectId: project.id,
        workstreamId: idle.workstream.id,
        requests: claimRequestsForTask(idle.task, project),
        leaseExpiresAt: '2999-01-01T00:00:00.000Z',
      });
    });
    watcher.sync();
    touch('src/ui/b.tsx');
    touch('src/ui/AGENTS.md');
    touch('src/api/a.ts');
    emit('src/ui/b.tsx');
    emit('src/ui/AGENTS.md');
    emit('src/api/a.ts');
    await watcher.flush();
    emit('src/ui/b.tsx');
    await watcher.flush();
    const told = noticesPosted(base.db).filter((n) => n.key.startsWith('foreign-claim-write:'));
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ line: "A write inside another task's claim: src/ui/b.tsx" });
    expect(told[0]?.body).toContain('"Alpha"');
    expect(told[0]?.body).toContain('"Beta"');
    const open = flags();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      body: 'src/ui/AGENTS.md',
      targets: [{ workstreamId: a.workstream.id, sessionId: null }],
    });
    expect(open[0]?.detail).toMatchObject({
      path: 'src/ui/AGENTS.md',
      claimedBy: [idle.workstream.id],
    });
  });

  describe('a write inside a claim is judged by who was running when it was written', () => {
    const leaveRunning = (id: WorkstreamId): void => {
      state.write((ctx) => {
        transitionWorkstream(ctx, id, { to: WorkstreamState.Verifying, fence: null });
        transitionWorkstream(ctx, id, { to: WorkstreamState.Queued, fence: null });
      });
    };
    const idleHolder = (title: string, areas: string[]) => {
      const idle = seedWorkstream(base, { project, title, areas });
      state.write((ctx) => {
        acquireClaims(ctx, {
          projectId: project.id,
          workstreamId: idle.workstream.id,
          requests: claimRequestsForTask(idle.task, project),
          leaseExpiresAt: '2999-01-01T00:00:00.000Z',
        });
      });
      return idle;
    };

    it('does not card a lane for a write in its own claim that it left running before the batch', async () => {
      const a = running('Alpha', ['api']);
      watcher.sync();
      touch('src/api/a.ts');
      emit('src/api/a.ts');
      leaveRunning(a.workstream.id);
      await watcher.flush();
      expect(flags()).toEqual([]);
    });

    it('names the lane that was running when it wrote, not the one running at the batch', async () => {
      const a = running('Alpha', ['api']);
      const idle = idleHolder('Beta', ['ui']);
      watcher.sync();
      touch('src/ui/AGENTS.md');
      emit('src/ui/AGENTS.md');
      leaveRunning(a.workstream.id);
      // Another lane that holds no claim starts after the write.
      const c = seedWorkstream(base, { project, title: 'Gamma', areas: ['api'] });
      state.write((ctx) => {
        transitionWorkstream(ctx, c.workstream.id, { to: WorkstreamState.Starting, fence: null });
        transitionWorkstream(ctx, c.workstream.id, { to: WorkstreamState.Running, fence: null });
      });
      await watcher.flush();
      const open = flags();
      expect(open).toHaveLength(1);
      expect(open[0]?.targets).toMatchObject([{ workstreamId: a.workstream.id }]);
      expect(open[0]?.detail).toMatchObject({
        path: 'src/ui/AGENTS.md',
        candidates: [a.workstream.id],
        claimedBy: [idle.workstream.id],
      });
      expect(open[0]?.detail?.['candidates']).not.toContain(c.workstream.id);
    });

    it('does not card content a lane committed on its branch, and cards any other content', async () => {
      running('Alpha', ['api']);
      const lane = idleHolder('Beta', ['ui']);
      const git = (...args: string[]): string =>
        execFileSync('git', args, { cwd: repo.path, env: isolatedGitEnv(), encoding: 'utf8' });
      const baseBranch = git('rev-parse', '--abbrev-ref', 'HEAD').trim();
      const laneBranch = '10db/lane/beta';
      state.write((ctx) => {
        patchWorkstream(ctx, lane.workstream.id, null, { laneBranch, branch: baseBranch });
      });
      // A file the lane's commits never touched still sits at its tip with the base's bytes.
      mkdirSync(join(repo.path, 'src/ui'), { recursive: true });
      writeFileSync(join(repo.path, 'src/ui/c.tsx'), 'base');
      git('add', 'src/ui/c.tsx');
      git('commit', '-q', '-m', 'base work');
      git('checkout', '-q', '-b', laneBranch);
      writeFileSync(join(repo.path, 'src/ui/b.tsx'), 'committed');
      git('add', 'src/ui/b.tsx');
      git('commit', '-q', '-m', 'lane work');
      git('checkout', '-q', baseBranch);
      writeFileSync(join(repo.path, 'src/ui/c.tsx'), 'moved on');
      git('add', 'src/ui/c.tsx');
      git('commit', '-q', '-m', 'base moves on');
      watcher.sync();

      mkdirSync(join(repo.path, 'src/ui'), { recursive: true });
      writeFileSync(join(repo.path, 'src/ui/b.tsx'), 'committed');
      emit('src/ui/b.tsx');
      await watcher.flush();
      expect(flags()).toEqual([]);

      // An ordinary path is told in Activity, so what is told is read from the notices.
      const told = () =>
        noticesPosted(base.db)
          .filter((n) => n.key.startsWith('foreign-claim-write:'))
          .map((n) => n.key.split(':').slice(2).join(':'));
      writeFileSync(join(repo.path, 'src/ui/b.tsx'), 'something else');
      emit('src/ui/b.tsx');
      await watcher.flush();
      expect(told()).toEqual(['src/ui/b.tsx']);

      // Writing back the bytes a file held where the lane forked is no lane's commit, though its tip holds them.
      writeFileSync(join(repo.path, 'src/ui/c.tsx'), 'base');
      emit('src/ui/c.tsx');
      await watcher.flush();
      expect(told()).toEqual(['src/ui/b.tsx', 'src/ui/c.tsx']);
      expect(flags()).toEqual([]);
    });
  });

  it('flags a directory moved into .git/hooks, which arrives as one rename event', async () => {
    running();
    watcher.sync();
    const staged = join(tempDir('hooks').path, 'h');
    mkdirSync(staged);
    writeFileSync(join(staged, 'pre-commit'), 'x');
    rmSync(join(repo.path, '.git', 'hooks'), { recursive: true, force: true });
    renameSync(staged, join(repo.path, '.git', 'hooks'));
    emit('.git/hooks');
    await watcher.flush();
    expect(flags().map((f) => f.body)).toEqual(['.git/hooks']);
  });

  it('flags a dangling symlink written into .git/hooks', async () => {
    running();
    watcher.sync();
    symlinkSync(join(repo.path, 'not-yet'), join(repo.path, '.git', 'hooks', 'pre-commit'));
    emit('.git/hooks/pre-commit');
    await watcher.flush();
    expect(flags().map((f) => f.body)).toEqual(['.git/hooks/pre-commit']);
  });

  // Value: protects=a run that paused on a wait, released its claims and went back to the queue keeps the
  // uncommitted files it wrote during its sessions as its own, while a write made after them is still carded;
  // fails_when=the watcher cards the paused run's own AGENTS.md note, or excuses the builder's later write;
  // why_new=escaped bug: a paused lane's own AGENTS.md note was carded as a file no task was working on;
  // no_claim=who wrote a file inside a session window, only that a session of the paused run was open then
  it('does not card a paused run’s own edits in the shared folder, but cards a write made after its sessions', async () => {
    const paused = running('Alpha', ['api']);
    const other = running('Beta', ['ui']);
    watcher.sync();
    const session = state.write((ctx) =>
      insertSession(ctx, {
        workstreamId: paused.workstream.id,
        provider: 'claude',
        model: 'sonnet',
        effort: 'medium',
        mode: 'managed',
        mcpTokenHash: 'paused-run-session',
      }),
    );
    touch('src/api/AGENTS.md');
    touch('src/api/later/AGENTS.md');
    state.write((ctx) => {
      endSession(ctx, session.id, 'step_done');
      transitionWorkstream(ctx, paused.workstream.id, {
        to: WorkstreamState.Verifying,
        fence: null,
      });
      transitionWorkstream(ctx, paused.workstream.id, { to: WorkstreamState.Queued, fence: null });
      releaseClaims(ctx, paused.workstream.id);
    });
    const from = Date.parse(session.startedAt);
    utimesSync(join(repo.path, 'src/api/AGENTS.md'), new Date(from), new Date(from));
    const after = new Date(Date.now() + 60_000);
    utimesSync(join(repo.path, 'src/api/later/AGENTS.md'), after, after);
    emit('src/api/AGENTS.md');
    emit('src/api/later/AGENTS.md');
    await watcher.flush();
    expect(flags().map((f) => f.body)).toEqual(['src/api/later/AGENTS.md']);
    // Another lane ending its step reads the same folder: the paused run's note is still not a stray.
    expect(await watcher.stepEnd(other.workstream.id)).not.toContain('src/api/AGENTS.md');
    expect(flags().map((f) => f.body)).toEqual(['src/api/later/AGENTS.md']);
  });

  it('diffs git status against the claims at the end of a step', async () => {
    const { workstream } = running();
    touch('src/api/ok.ts');
    touch('docs/stray.md');
    touch('docs/AGENTS.md');
    expect(await watcher.stepEnd(workstream.id)).toEqual(['docs/AGENTS.md', 'docs/stray.md']);
    expect(noticedPaths()).toEqual(['docs/stray.md']);
    expect(flags()).toEqual([
      expect.objectContaining({
        body: 'docs/AGENTS.md',
        targets: [{ workstreamId: workstream.id, sessionId: null }],
      }),
    ]);
    expect(flags()[0]?.detail).toMatchObject({ path: 'docs/AGENTS.md' });
  });
});

describe('watcher on the real file system', () => {
  it('sees a write through fs.watch and flags it', async () => {
    const real = createWatcher({
      state,
      inbox,
      git: createGit(),
      logger: silentLogger,
      clock: systemClock,
      watch: systemWatch,
      batchMs: 50,
      strayWaitMs: 0,
    });
    try {
      running();
      mkdirSync(join(repo.path, 'docs'), { recursive: true });
      real.sync();
      // FSEvents can take a moment to start delivering; keep writing until a flag appears.
      await waitFor(() => {
        writeFileSync(join(repo.path, 'docs', 'real.md'), String(Date.now()));
        return noticedPaths().find((path) => path === 'docs/real.md');
      }, 15_000);
    } finally {
      real.stop();
    }
  });
});

describe('worktree checkouts', () => {
  let dirs: TempDir[];
  beforeEach(() => {
    dirs = [];
  });
  afterEach(() => {
    for (const dir of dirs) dir.cleanup();
  });

  /** A real git worktree of the project's checkout, its OPEN batch and one workstream claiming `claim`. */
  function inWorktree(
    title: string,
    claim: string,
    workstreamState: WorkstreamState = WorkstreamState.Running,
    /** False launches it holding nothing, as the scheduler launches a task with no areas. */
    claimed = true,
  ) {
    const dir = tempDir('worktree');
    dirs.push(dir);
    const path = join(dir.path, 'wt');
    execFileSync('git', ['-C', repo.path, 'worktree', 'add', '-q', '-b', `b-${title}`, path], {
      env: isolatedGitEnv(),
      stdio: 'pipe',
    });
    const batch = state.write((ctx) => {
      const b = insertBatch(ctx, {
        projectId: project.id,
        title,
        baseBranch: 'main',
        worktreePath: path,
      });
      transitionBatch(ctx, b.id, { to: 'OPEN' });
      patchBatch(ctx, b.id, { branch: `b-${title}`, baseSha: 'a'.repeat(40) });
      return b;
    });
    return { path, batch, ...launchIn(batch, title, claim, workstreamState, claimed) };
  }
  /** A workstream of a new task in `batch`, launched as the scheduler launches one: its claims and STARTING in one write. */
  function launchIn(
    batch: { readonly id: BatchId },
    title: string,
    claim: string,
    workstreamState: WorkstreamState = WorkstreamState.Running,
    claimed = true,
  ) {
    const task = state.write((ctx) =>
      insertTask(ctx, project.id, { title, acceptanceCriteria: ['x'], areas: [claim] }),
    );
    const workstream = state.write((ctx) =>
      insertWorkstream(ctx, task.id, {
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
        batchId: batch.id,
      }),
    );
    state.write((ctx) => {
      acquireClaims(ctx, {
        projectId: project.id,
        workstreamId: workstream.id,
        requests: claimed ? claimRequestsForTask(task, project) : [],
        leaseExpiresAt: '2999-01-01T00:00:00.000Z',
        areaScope: batch.id,
        copyHazards: copyHazardNames(project),
      });
      transitionWorkstream(ctx, workstream.id, { to: WorkstreamState.Starting, fence: null });
      transitionWorkstream(ctx, workstream.id, { to: WorkstreamState.Running, fence: null });
      if (workstreamState !== WorkstreamState.Running)
        transitionWorkstream(ctx, workstream.id, { to: workstreamState, fence: null });
    });
    return { task, workstream };
  }
  const writeAt = (root: string, rel: string) => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), 'x');
    fake.open.get(root)?.onChange(rel);
  };

  // Value: protects=10db's own removal of a copy cards nothing it deletes, still judges what was written
  // before it, and watches the copy again when it stops; fails_when=a removal deletes a watched copy, drops
  // its pending writes, or leaves a refused one unwatched; why_new=escaped bug: 21 stray-write cards for the
  // files a copy's removal deleted; no_claim=a write made into the copy while it is removed is not seen
  it('raises nothing for what its own removal of a copy deletes, but judges the writes made before it', async () => {
    commitAll('docs/AGENTS.md', 'rules\n');
    const lane = inWorktree('Alpha', 'api');
    execFileSync(
      'git',
      ['-C', repo.path, 'worktree', 'lock', '--reason', `10db ${lane.batch.id}`, lane.path],
      { env: isolatedGitEnv(), stdio: 'pipe' },
    );
    watcher.sync();

    // A removal that does not go through, as a refused one does: the copy is watched again.
    const release = await watcher.removing(lane.path);
    expect(fake.open.has(lane.path)).toBe(false);
    release();
    expect(fake.open.has(lane.path)).toBe(true);

    const git = createGit({
      worktreeRoot: dirname(lane.path),
      onRemoving: async (path) => {
        const done = await watcher.removing(path);
        // Half-way through the removal: a file is gone, and a lane change has synced the watches.
        rmSync(join(path, 'docs/AGENTS.md'));
        watcher.sync();
        fake.open.get(lane.path)?.onChange('docs/AGENTS.md');
        await watcher.flush();
        return done;
      },
    });
    writeAt(lane.path, '.mcp.json');
    expect(await git.removeWorktree(repo.path, lane.path)).toBe('removed');
    await watcher.flush();

    expect(flags().map((f) => f.body)).toEqual([`${lane.path}: .mcp.json`]);
    expect(strayNotices()).toEqual([]);
  });

  it("judges a write in a worktree by its batch's areas", async () => {
    const a = inWorktree('Alpha', 'ui');
    const b = inWorktree('Beta', 'api');
    watcher.sync();
    writeAt(a.path, 'src/ui/x.ts');
    writeAt(b.path, 'src/ui/x.ts');
    await watcher.flush();
    expect(noticedPaths()).toEqual([`${b.path}: src/ui/x.ts`]);
    expect(flags()).toEqual([]);
  });

  it('tells each of two worktrees that write the same stray path', async () => {
    const a = inWorktree('Alpha', 'api');
    const b = inWorktree('Beta', 'api');
    watcher.sync();
    writeAt(a.path, 'docs/stray.md');
    writeAt(b.path, 'docs/stray.md');
    await watcher.flush();
    expect(noticedPaths().sort()).toEqual(
      [`${a.path}: docs/stray.md`, `${b.path}: docs/stray.md`].sort(),
    );
  });

  it("does not let a worktree batch's area claim excuse a write in the main checkout", async () => {
    running('Alpha', ['api']);
    inWorktree('Beta', 'ui');
    watcher.sync();
    touch('src/ui/x.ts');
    emit('src/ui/x.ts');
    await watcher.flush();
    expect(noticedPaths()).toEqual(['src/ui/x.ts']);
  });

  describe('a lane holding the whole-repo area in its own copy', () => {
    const SENSITIVE = ['.env.local', '.mcp.json', '.claude/settings.json'];
    beforeEach(() => {
      state.write((ctx) =>
        patchProject(ctx, project.id, { areas: [{ name: 'repo', globs: ['**'] }] }),
      );
      project = getProject(base.db, project.id);
    });

    it('still flags a write no held claim covers', async () => {
      const lane = inWorktree('Alpha', 'repo');
      const idle = inWorktree('Beta', 'repo');
      state.write((ctx) => {
        releaseClaims(ctx, lane.workstream.id);
        releaseClaims(ctx, idle.workstream.id);
      });
      watcher.sync();
      writeAt(lane.path, 'docs/stray.md');
      writeAt(idle.path, 'docs/stray.md');
      await watcher.flush();
      expect(noticedPaths().sort()).toEqual(
        [`${lane.path}: docs/stray.md`, `${idle.path}: docs/stray.md`].sort(),
      );
    });

    it('still flags sensitive paths whatever the claims say', async () => {
      const lane = inWorktree('Alpha', 'repo');
      watcher.sync();
      for (const rel of SENSITIVE) writeAt(lane.path, rel);
      await watcher.flush();
      expect(
        flags()
          .map((f) => f.body)
          .sort(),
      ).toEqual(SENSITIVE.map((rel) => `${lane.path}: ${rel}`).sort());
    });
  });

  it('flags a sensitive write at a step end even inside the workstream’s own claim', async () => {
    state.write((ctx) =>
      patchProject(ctx, project.id, { areas: [{ name: 'repo', globs: ['**'] }] }),
    );
    const lane = inWorktree('Alpha', 'repo');
    mkdirSync(join(lane.path, 'src'), { recursive: true });
    writeFileSync(join(lane.path, 'src/ok.ts'), 'x');
    writeFileSync(join(lane.path, '.mcp.json'), '{}');
    expect(await watcher.stepEnd(lane.workstream.id)).toEqual(['.mcp.json']);
    expect(flags().map((f) => f.body)).toEqual([`${lane.path}: .mcp.json`]);
  });

  it('reads the worktree at a step end, scoped to its batch', async () => {
    const a = inWorktree('Alpha', 'ui');
    inWorktree('Beta', 'api');
    mkdirSync(join(a.path, 'src/ui'), { recursive: true });
    writeFileSync(join(a.path, 'src/ui/x.ts'), 'x');
    writeFileSync(join(a.path, 'src/api.ts'), 'x');
    expect(await watcher.stepEnd(a.workstream.id)).toEqual(['src/api.ts']);
    expect(noticedPaths()).toEqual([`${a.path}: src/api.ts`]);
  });
});

describe('stray writes in .git', () => {
  const HOOK = '.git/hooks/pre-commit';
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', args, { cwd, env: isolatedGitEnv(), encoding: 'utf8' });
  const writeHook = (text: string) => {
    mkdirSync(join(repo.path, '.git/hooks'), { recursive: true });
    writeFileSync(join(repo.path, HOOK), text);
    emit(HOOK);
  };
  // A hook is on the guardrail list, so its card offers Keep, which trusts the version as Trust This Version does.
  const trust = (id: InboxItemDto['id']) => inbox.answer(id, { choice: 'Keep' });

  it('trusts a hook version once, and raises a card again for any other', async () => {
    running();
    watcher.sync();
    writeHook('#!/bin/sh\necho a\n');
    await watcher.flush();
    const [card] = flags();
    expect(card?.detail?.['sha256']).toBe(stampFile(repo.path, HOOK));
    expect(openFlags()[0]?.body).toMatch(
      new RegExp(`\\nVersion ${String(stampFile(repo.path, HOOK)).slice(0, 12)}$`),
    );
    expect(card?.options.map((o) => o.label)).toEqual(['Keep', 'Revert']);

    trust(card?.id ?? ('' as InboxItemDto['id']));
    expect(flags()).toEqual([]);
    expect(trustedWrites(base.db, project.id)).toMatchObject([{ path: HOOK }]);

    writeHook('#!/bin/sh\necho a\n');
    await watcher.flush();
    expect(flags()).toEqual([]);

    writeHook('#!/bin/sh\necho b\n');
    await watcher.flush();
    expect(flags().map((f) => f.body.split('\n')[0])).toEqual([HOOK]);
  });

  it('does not trust a hook rewritten while its card was open, and shows the new version', async () => {
    running();
    watcher.sync();
    writeHook('#!/bin/sh\necho a\n');
    await watcher.flush();
    const [card] = flags();
    // Rewritten after the card, before the watcher's next batch: the answer stamps the file itself.
    writeFileSync(join(repo.path, HOOK), '#!/bin/sh\necho b\n');
    trust(card?.id ?? ('' as InboxItemDto['id']));

    expect(trustedWrites(base.db, project.id)).toEqual([]);
    const open = flags();
    expect(open).toHaveLength(1);
    expect(open[0]?.id).not.toBe(card?.id);
    expect(open[0]?.detail?.['sha256']).toBe(stampFile(repo.path, HOOK));

    // A rewrite seen by the watcher replaces the open card with one holding the new stamp.
    writeHook('#!/bin/sh\necho c\n');
    await watcher.flush();
    expect(flags()[0]?.detail?.['sha256']).toBe(stampFile(repo.path, HOOK));
  });

  it('raises nothing for what a real worktree add and push -u write to the config', async () => {
    const origin = tempDir('origin');
    git(origin.path, 'init', '--bare', '-q');
    git(origin.path, 'config', 'receive.autogc', 'false');
    git(repo.path, 'remote', 'add', 'origin', origin.path);
    const branch = git(repo.path, 'branch', '--show-current').trim();
    running();
    watcher.sync();
    const worktrees = tempDir('worktrees');
    git(repo.path, 'worktree', 'add', '-q', join(worktrees.path, 'w'), '-b', 'feat/x');
    emit('.git/config');
    emit('.git/worktrees/w/HEAD');
    await watcher.flush();
    git(repo.path, 'push', '-q', '-u', 'origin', branch);
    emit('.git/config');
    await watcher.flush();
    expect(git(repo.path, 'config', `branch.${branch}.remote`).trim()).toBe('origin');
    expect(flags()).toEqual([]);
    worktrees.cleanup();
    origin.cleanup();
  });

  it('raises a card naming the key a real git config call changed', async () => {
    running();
    watcher.sync();
    git(repo.path, 'config', 'core.hooksPath', 'x');
    emit('.git/config');
    await watcher.flush();
    const [card] = flags();
    expect(card?.body).toContain('.git/config');
    expect(card?.body.toLowerCase()).toContain('core.hookspath');
  });

  it('names the keys of the first config change when a second write refreshes the card', async () => {
    running();
    watcher.sync();
    git(repo.path, 'config', 'core.hooksPath', 'x');
    emit('.git/config');
    await watcher.flush();
    const [first] = flags();
    git(repo.path, 'config', 'user.name', 'someone');
    emit('.git/config');
    await watcher.flush();
    const open = flags();
    expect(open).toHaveLength(1);
    expect(open[0]?.id).not.toBe(first?.id);
    expect(open[0]?.body.toLowerCase()).toContain('core.hookspath');
    expect(open[0]?.body.toLowerCase()).toContain('user.name');
  });

  it('cards a config that is a link, since it can not be read as a file', async () => {
    running();
    watcher.sync();
    const config = join(repo.path, '.git/config');
    renameSync(config, join(repo.path, '.git/config.real'));
    symlinkSync(join(repo.path, '.git/config.real'), config);
    emit('.git/config');
    await watcher.flush();
    const [card] = flags();
    expect(card?.body).toContain('Could not be read');
    expect(card?.options.map((o) => o.label) ?? []).not.toContain('Trust This Version');
  });

  it('never closes a card silently when its file became a link before the answer', async () => {
    running();
    watcher.sync();
    writeHook('#!/bin/sh\necho a\n');
    await watcher.flush();
    const [card] = flags();
    rmSync(join(repo.path, HOOK));
    symlinkSync(join(repo.path, 'README.md'), join(repo.path, HOOK));
    trust(card?.id ?? ('' as InboxItemDto['id']));
    expect(trustedWrites(base.db, project.id)).toEqual([]);
    const open = flags();
    expect(open).toHaveLength(1);
    expect(open[0]?.options.map((o) => o.label) ?? []).not.toContain('Trust This Version');
  });

  it('refuses an answer to a card whose file has since been rewritten and re-carded', async () => {
    running();
    watcher.sync();
    writeHook('#!/bin/sh\necho a\n');
    await watcher.flush();
    const [old] = flags();
    writeHook('#!/bin/sh\necho b\n');
    await watcher.flush();
    expect(() => trust(old?.id ?? ('' as InboxItemDto['id']))).toThrow(ConflictError);
    expect(trustedWrites(base.db, project.id)).toEqual([]);
  });

  it('leaves a config card open when its lane is cancelled, and still names the key afterwards', async () => {
    const lane = running();
    watcher.sync();
    git(repo.path, 'config', 'core.hooksPath', 'scripts/h');
    emit('.git/config');
    await watcher.flush();
    expect(flags()).toHaveLength(1);

    inbox.cancelForWorkstream(lane.workstream.id);
    expect(flags()).toHaveLength(1);

    git(repo.path, 'config', 'branch.main.merge', 'refs/heads/main');
    emit('.git/config');
    await watcher.flush();
    expect(flags()[0]?.body.toLowerCase()).toContain('core.hookspath');
  });

  it('cards a config key again after its card was withdrawn rather than answered', async () => {
    running();
    watcher.sync();
    git(repo.path, 'config', 'core.hooksPath', 'scripts/h');
    emit('.git/config');
    await watcher.flush();
    inbox.withdraw(flags()[0]?.id ?? ('' as InboxItemDto['id']));
    expect(flags()).toEqual([]);

    git(repo.path, 'config', 'branch.main.merge', 'refs/heads/main');
    emit('.git/config');
    await watcher.flush();
    expect(flags()[0]?.body.toLowerCase()).toContain('core.hookspath');
  });

  it('accepts a config key once its card was dismissed', async () => {
    running();
    watcher.sync();
    git(repo.path, 'config', 'core.hooksPath', 'scripts/h');
    emit('.git/config');
    await watcher.flush();
    inbox.answer(flags()[0]?.id ?? ('' as InboxItemDto['id']), { choice: 'Dismiss' });

    git(repo.path, 'config', 'branch.main.merge', 'refs/heads/main');
    emit('.git/config');
    await watcher.flush();
    expect(flags()).toEqual([]);
  });
});
