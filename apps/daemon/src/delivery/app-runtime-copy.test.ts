import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AppTargetKind,
  AppOpenHow,
  CopyStep,
  HoldFor,
  VerifyThrough,
  WorkstreamState,
  CopyId,
  parseProjectFile,
  composeProjectFor,
  GuestAdapter,
  ReviewGenerationState,
  ReviewLabel,
  mintId,
} from '@10db/contracts';
import {
  endReviewLink,
  getBatch,
  getLocalCopy,
  insertReviewLink,
  insertSkipFollowUp,
  listAppSettings,
  listWorkstreams,
  patchLocalCopy,
  patchTask,
  patchProject,
  setAppSetting,
  setProjectFile,
  setReviewGeneration,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GateRequest } from '../verify';
import { ManualClock } from '../clock';
import { copyAppRuntime } from '../../test/copy-app-runtime';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { tempDir } from '../../test/fixtures';
import { COPY_JOURNAL_PREFIX } from './copy-journal';
import { madeWorktreeRoot, worktreePathFor } from './worktree-path';
import { runtimeAppFor } from '../lane-browser';
import type { StackContainer } from '../sandbox';

let h: DeliveryHarness;
let torn: string;
beforeEach(() => {
  torn = join(tempDir('torn').path, 'copy');
  h = createDeliveryHarness(
    {
      delivery: 'local',
      localCopies: true,
      appStartCommand: 'echo http://127.0.0.1:9999',
      copiesRunApp: true,
      devLoginCommand: null,
      copyTeardownCommand: `printf %s "$TENDB_COPY_ID" > '${torn}'`,
      defaultRigor: 'standard',
    },
    { trigger: false },
  );
});
afterEach(() => {
  h.close();
});

const worktrees = (): string[] =>
  [...h.git$('worktree', 'list', '--porcelain').matchAll(/^worktree (.+)$/gm)].map(
    (m) => m[1] ?? '',
  );

// Value: protects=a copy's own start, setup and teardown read the env files its commit tracks (Compose reads the
// root .env) and never an untracked one; fails_when=the runtime hands its commands no readable env file, so
// Compose dies on "operation not permitted"; why_new=sandbox: an escaped bug (Work It Out's proof of a project
// with a tracked .env failed at start); no_claim=a real sandbox lets the file through.
describe('the env files of a copy that its commands may read', () => {
  it('names the tracked .env to the start and the teardown, and not an untracked one', async () => {
    h.commit('.env', 'A=1\n');
    const seen: GateRequest[] = [];
    const runtime = copyAppRuntime(h, () => Promise.reject(new Error('no sign-in here')), {
      onGate: (request) => {
        seen.push(request);
        // An untracked secret in the copy, as a seeded or written one would be.
        writeFileSync(join(request.project.repoPath, '.env.local'), 'SECRET=1\n');
      },
    });
    const target = { kind: AppTargetKind.Onboarding, projectId: h.project.id } as const;
    const held = await runtime.hold(
      target,
      { through: VerifyThrough.App, holdFor: HoldFor.Work, forRun: null },
      new AbortController().signal,
    );
    if (!held.ok) throw new Error(held.problem);
    expect(existsSync(join(held.lease.copy.folder, '.env.local'))).toBe(true);
    held.lease.release();
    await runtime.retire(target);

    const start = seen.find((request) => request.command === 'echo http://127.0.0.1:9999');
    const teardown = seen.find((request) => request.command.startsWith('printf'));
    expect(start?.dotEnvReadable).toEqual(['.env']);
    expect(teardown?.dotEnvReadable).toEqual(['.env']);
  });
});

// Value: protects=a made copy whose stack could not be removed is retried by the runtime's sweep; fails_when=a
// kept retire leaves the dead entry registered, so the sweep takes the copy for a live one and skips it; why_new=
// recovery (retiring a copy), an escaped bug from M7 (#1551); no_claim=real Docker removes the stack.
describe('a made copy kept by a failed stack removal', () => {
  it('is no longer held by the runtime, so its sweep retires it', async () => {
    let refuses = true;
    let folder = '';
    const stack = {
      copyStacks: {
        containersOf: () =>
          Promise.resolve({
            engineDown: false,
            containers: [
              {
                id: 'web',
                socket: '/var/run/docker.sock',
                project: 'p',
                service: 'proxy',
                workingDir: folder,
                running: true,
                ports: [],
              },
            ],
          }),
        stackOnPort: () => Promise.resolve([]),
      },
      composeEngine: {
        containersOf: (socket: string, project: string) =>
          Promise.resolve([
            {
              id: 'web',
              names: ['/web'],
              image: 'app',
              binds: [],
              composeDir: folder,
              composeProject: project,
              socket,
            },
          ]),
        removeContainer: () => (refuses ? Promise.reject(new Error('refused')) : Promise.resolve()),
        networksOf: () => Promise.resolve([]),
        removeNetwork: () => Promise.resolve(),
        volumesOf: () => Promise.resolve([]),
        removeVolume: () => Promise.resolve(),
      },
    };
    const runtime = copyAppRuntime({ ...h, ctx: { ...h.ctx, ...stack } }, () =>
      Promise.reject(new Error('no sign-in here')),
    );
    const target = { kind: AppTargetKind.Onboarding, projectId: h.project.id } as const;
    const held = await runtime.hold(
      target,
      { through: VerifyThrough.App, holdFor: HoldFor.Work, forRun: null },
      new AbortController().signal,
    );
    if (!held.ok) throw new Error(held.problem);
    folder = held.lease.copy.folder;
    held.lease.release();
    // Only a project with a copy profile has a stack to remove.
    h.store.write((w) => {
      setProjectFile(
        w,
        h.project.id,
        parseProjectFile(
          JSON.stringify({
            actions: {},
            copy: {
              compose: { files: ['compose.yml'], web: { service: 'proxy', port: 80 } },
              teardown: { name: 'Drop', command: 'true' },
            },
          }),
        ),
      );
    });

    expect(await runtime.retire(target)).toBeNull();
    expect(existsSync(folder)).toBe(true);

    refuses = false;
    await runtime.sweep();

    expect(existsSync(folder)).toBe(false);
    expect(listAppSettings(h.store.db, COPY_JOURNAL_PREFIX)).toEqual([]);
  });
});

describe('the app runtime over real worktrees', () => {
  it('cuts a task with no standing copy at its branch tip, waits out a hold before it quiesces, and sweeps a left test copy', async () => {
    const runtime = copyAppRuntime(h, () => Promise.reject(new Error('no sign-in here')));

    // A task whose copy has been retired, but whose branch stands.
    const task = h.addTask('Alpha');
    h.store.write((w) => patchTask(w, task.id, { workspaceMode: 'worktree' }));
    const batch = h.starter.startTask(task.id);
    await h.jobs.idle();
    const [run] = listWorkstreams(h.store.db, { batchId: batch.id });
    if (!run) throw new Error('no workstream');
    h.settle(run.id, WorkstreamState.Done);
    const copy = getLocalCopy(h.store.db, batch.id);
    if (copy === null) throw new Error('no local copy');
    h.store.write((w) => {
      patchLocalCopy(w, batch.id, { step: CopyStep.Retired });
    });
    const { branch, worktreePath } = getBatch(h.store.db, batch.id);
    if (branch === null || worktreePath === null) throw new Error('no branch');
    // The branch is ahead of the folder's own HEAD, so a copy cut anywhere else shows.
    h.gitAt(worktreePath, 'commit', '--allow-empty', '-m', 'the task work');
    const tip = h.git$('rev-parse', branch).trim();
    const target = { kind: AppTargetKind.Task, taskId: task.id } as const;
    const options = { through: VerifyThrough.App, holdFor: HoldFor.Work, forRun: null } as const;

    // It runs in a copy of its own, cut at the branch's tip.
    const held = await runtime.hold(target, options, new AbortController().signal);
    if (!held.ok) throw new Error(held.problem);
    const { lease } = held;
    expect(lease.copy.copyId).not.toBe(copy.copyId);
    expect(h.gitAt(lease.copy.folder, 'rev-parse', 'HEAD').trim()).toBe(tip);
    expect(worktrees()).toContain(lease.copy.folder);

    // Quiescing it waits for the hold, then refuses new ones until it is resumed.
    const quiesced = runtime.quiesce(lease.copy.copyId);
    let done = false;
    void quiesced.then(() => {
      done = true;
    });
    // Lets every continuation that is ready run, so a quiesce that did not wait would be done by now.
    await new Promise((resolve) => setImmediate(resolve));
    expect(done).toBe(false);
    lease.release();
    await quiesced;
    const refused = await runtime.hold(target, options, new AbortController().signal);
    expect(refused.ok).toBe(false);
    runtime.resume(lease.copy.copyId);
    const again = await runtime.hold(target, options, new AbortController().signal);
    expect(again.ok).toBe(true);
    if (again.ok) again.lease.release();
    await runtime.retire(target);
    expect(worktrees()).not.toContain(lease.copy.folder);

    // A landed task's branch is gone with its copy: it is cut at the commit it landed as.
    h.git$('worktree', 'remove', '--force', '--force', worktreePath);
    h.git$('branch', '-D', branch);
    h.store.write((w) => {
      patchLocalCopy(w, batch.id, { candidate: tip });
    });
    const landed = await runtime.hold(target, options, new AbortController().signal);
    if (!landed.ok) throw new Error(landed.problem);
    expect(h.gitAt(landed.lease.copy.folder, 'rev-parse', 'HEAD').trim()).toBe(tip);
    landed.lease.release();
    await runtime.retire(target);

    // Two tasks share their batch's standing copy. One leaving it does not drop the other's app.
    const first = h.addTask('First');
    const second = h.addTask('Second');
    for (const one of [first, second])
      h.store.write((w) => patchTask(w, one.id, { workspaceMode: 'worktree' }));
    const pair = h.starter.startTask(first.id);
    await h.jobs.idle();
    const [firstRun] = listWorkstreams(h.store.db, { batchId: pair.id });
    if (!firstRun) throw new Error('no workstream');
    h.settle(firstRun.id, WorkstreamState.Done);
    // A follow-up joins the open copy's batch, and so shares its copy.
    h.store.write((w) => {
      insertSkipFollowUp(w, {
        taskId: second.id,
        sourceWorkstreamId: firstRun.id,
        sourceBatchId: pair.id,
      });
    });
    h.starter.startBatch(h.project.id, { title: 'x', taskIds: [second.id], batchId: pair.id });
    await h.jobs.idle();
    const shared = getLocalCopy(h.store.db, pair.id);
    if (shared === null) throw new Error('no shared copy');
    const ofFirst = { kind: AppTargetKind.Task, taskId: first.id } as const;
    const ofSecond = { kind: AppTargetKind.Task, taskId: second.id } as const;
    const a = await runtime.hold(ofFirst, options, new AbortController().signal);
    const b = await runtime.hold(ofSecond, options, new AbortController().signal);
    if (!a.ok || !b.ok) throw new Error('the shared copy did not run');
    expect(b.lease.copy.copyId).toBe(shared.copyId);
    a.lease.release();
    b.lease.release();
    // The copy stops being the first task's: its next hold cuts a copy of its own.
    h.store.write((w) => {
      patchLocalCopy(w, pair.id, { step: CopyStep.Retired });
    });
    const cutAgain = await runtime.hold(ofFirst, options, new AbortController().signal);
    if (!cutAgain.ok) throw new Error(cutAgain.problem);
    expect(runtime.appUrlOf(shared.copyId)).not.toBeNull();
    cutAgain.lease.release();
    // Delivery's quiesce finds the shared copy's app and stops it before any teardown.
    await runtime.quiesce(shared.copyId);
    expect(runtime.appUrlOf(shared.copyId)).toBeNull();
    runtime.resume(shared.copyId);
    await runtime.retire(ofFirst);

    // A test copy an older daemon left, under its project's own journal key, is torn down and removed.
    const leftId = CopyId.parse('abcdef012345');
    const leftBranch = '10db/try-012345';
    const leftPath = worktreePathFor(madeWorktreeRoot(h.worktreeRoot), h.project, leftBranch);
    h.git$(
      'worktree',
      'add',
      '--lock',
      '--reason',
      `10db try_${leftId}`,
      '-b',
      leftBranch,
      leftPath,
      'HEAD',
    );
    h.store.write((w) => {
      setAppSetting(w, `try-copy:${h.project.id}`, {
        copyId: leftId,
        copyName: 'left-copy',
        branch: leftBranch,
        path: leftPath,
        teardownCommand: `printf %s "$TENDB_COPY_ID" > '${torn}'`,
        port: 9100,
      });
    });

    await runtime.sweep();

    expect(readFileSync(torn, 'utf8')).toBe(leftId);
    expect(existsSync(leftPath)).toBe(false);
    expect(h.git$('branch', '--list', leftBranch)).toBe('');
  });
});

/** A new link's app at `sha`. */
function shareOf(sha: string) {
  const { link, generation } = h.store.write((w) =>
    insertReviewLink(w, {
      projectId: h.project.id,
      passId: mintId('Pass'),
      taskId: mintId('Task'),
      route: '/',
      name: 'Sam',
      stakeholderId: null,
      label: ReviewLabel.parse('abcdefghaaaaaaaaaaaaaaaaaa'),
      hostname: 'abcdefghaaaaaaaaaaaaaaaaaa.review.test',
      secretHash: 'ab'.repeat(32),
      url: 'https://x.example/#secret',
      passwordSet: false,
      commands: { browserHosts: [] },
      adapter: GuestAdapter.parse({}),
      expiresAt: '2027-12-05T00:00:00.000Z',
    }),
  ).value;
  return {
    kind: AppTargetKind.Share,
    projectId: h.project.id,
    linkId: link.id,
    generation: generation.number,
    sha,
  } as const;
}

// Value: protects=people outside who open a shared app reach only committed work: no file the builder left out of
// git, and no host the project's own runs may reach; fails_when=a share's copy is filled as a lane's is, or its app
// starts with the project's rules; why_new=core: security, sending data out; no_claim=the sandbox holds the rules.
it("fills a share's copy from its commit alone, and starts its app with none of the project's rules", async () => {
  h.commit('.gitignore', 'uploads/\n.env\n');
  h.commit('.worktreeinclude', '.env\n');
  h.git$('push', '-q', 'origin', 'main');
  h.store.write((w) => patchProject(w, h.project.id, { worktreeSeed: ['uploads'] }));
  mkdirSync(join(h.repo, 'uploads'));
  writeFileSync(join(h.repo, 'uploads', 'contract.pdf'), 'private');
  writeFileSync(join(h.repo, '.env'), 'KEY=1\n');
  const seen: GateRequest[] = [];
  const allowed = [{ toolName: 'SandboxNetworkAccess', pattern: 'registry.npmjs.org' }];
  const runtime = copyAppRuntime(h, () => Promise.reject(new Error('no sign-in here')), {
    rules: () => allowed,
    onGate: (request) => {
      seen.push(request);
    },
  });
  const options = { through: VerifyThrough.App, holdFor: HoldFor.Work, forRun: null } as const;
  const holdOf = async (target: Parameters<typeof runtime.hold>[0]) => {
    const held = await runtime.hold(target, options, new AbortController().signal);
    if (!held.ok) throw new Error(held.problem);
    held.lease.release();
    return {
      files: ['uploads', '.env', '.gitignore'].filter((name) =>
        existsSync(join(held.lease.copy.folder, name)),
      ),
      rules: seen.at(-1)?.rules,
    };
  };

  // The builder's own copy brings both along, and its app may reach the project's hosts.
  const own = { kind: AppTargetKind.Onboarding, projectId: h.project.id } as const;
  expect(await holdOf(own)).toEqual({ files: ['uploads', '.env', '.gitignore'], rules: allowed });
  const share = shareOf(h.git$('rev-parse', 'HEAD').trim());
  expect(await holdOf(share)).toEqual({ files: ['.gitignore'], rules: [] });
  await runtime.retire(own);
  await runtime.retire(share);
});

// Value: protects=what reviewers did in a shared app lasts through a restart of 10db, and nothing of a share is left
// once its link has ended; fails_when=the start-up sweep removes a live share's copy or keeps an ended one's, or the
// next daemon cuts a second copy; why_new=core: recovery and data loss (made copies were never kept before);
// no_claim=a real app's own data survives its processes being ended.
describe("a share's copy across a restart", () => {
  it('is run again where it is while its link is live, and removed once the link has ended', async () => {
    const noSignIn = () => Promise.reject(new Error('no sign-in here'));
    const target = shareOf(h.git$('rev-parse', 'HEAD').trim());
    const options = { through: VerifyThrough.App, holdFor: HoldFor.Builder, forRun: null } as const;
    const signal = new AbortController().signal;

    const first = copyAppRuntime(h, noSignIn);
    const held = await first.hold(target, options, signal);
    if (!held.ok) throw new Error(held.problem);
    const { copy } = held.lease;
    h.store.write((w) => {
      setReviewGeneration(w, target.linkId, target.generation, {
        state: ReviewGenerationState.Live,
      });
    });
    writeFileSync(join(copy.folder, 'saved-by-a-reviewer.txt'), 'kept');
    // The daemon stops with the link up, so nothing releases or retires the copy.
    first.stopAll();

    const second = copyAppRuntime(h, noSignIn);
    await second.sweep();
    const again = await second.hold(target, options, signal);
    if (!again.ok) throw new Error(again.problem);
    expect(again.lease.copy).toEqual(copy);
    expect(readFileSync(join(copy.folder, 'saved-by-a-reviewer.txt'), 'utf8')).toBe('kept');
    second.stopAll();

    // Ended while no daemon ran its app: the next start tears its copy down.
    h.store.write((w) => endReviewLink(w, target.linkId));
    const third = copyAppRuntime(h, noSignIn);
    await third.sweep();
    expect(readFileSync(torn, 'utf8')).toBe(copy.copyId);
    expect(existsSync(copy.folder)).toBe(false);
    expect(listAppSettings(h.store.db, COPY_JOURNAL_PREFIX)).toEqual([]);
  });
});

// Value: protects=a signed-in QA lease stays bound to the one Compose container publication captured by its
// runtime launch; fails_when=a replacement container, another project, an ambiguous publisher or a released
// lease can reuse the proof; why_new=core: sign-in session isolation; no_claim=the real engine or app answers.
it('binds a task lease to the exact Compose publisher captured by its launch', async () => {
  h.close();
  h = createDeliveryHarness(
    {
      delivery: 'local',
      localCopies: true,
      copiesRunApp: true,
      sandboxDocker: true,
      defaultRigor: 'careful',
      appStartCommand: 'make up',
      devLoginCommand: 'make dev-login',
      copyTeardownCommand: 'true',
    },
    { trigger: false },
  );
  h.store.write((w) => {
    patchProject(w, h.project.id, {
      sandboxDocker: true,
      copiesRunApp: true,
      appStartCommand: 'make up',
      devLoginCommand: 'make dev-login',
      copyTeardownCommand: 'true',
    });
    setProjectFile(
      w,
      h.project.id,
      parseProjectFile(
        JSON.stringify({
          actions: {
            app: { name: 'Start', command: 'make up' },
            signIn: { name: 'Sign in', command: 'make dev-login' },
            teardown: { name: 'Drop', command: 'true' },
          },
        }),
      ),
    );
  });
  const task = h.addTask('Publisher proof', { workspaceMode: 'worktree' });
  h.starter.startTask(task.id);
  await h.jobs.idle();
  const target = { kind: AppTargetKind.Task, taskId: task.id } as const;

  let current: StackContainer[] = [];
  let printedOrigin: 'assigned' | 'alias' = 'assigned';
  let lateAnswers = 0;
  let holdPortRead = false;
  let portReadEntered: (() => void) | null = null;
  let allowPortRead = (): void => undefined;
  const stacks = {
    containersOf: (project: string) =>
      Promise.resolve({
        engineDown: false,
        containers: current.filter((container) => container.project === project),
      }),
    stackOnPort: async (port: number) => {
      if (holdPortRead) {
        portReadEntered?.();
        await new Promise<void>((resolve) => {
          allowPortRead = resolve;
        });
      }
      return current.filter((container) =>
        container.ports.some((published) => published.publicPort === port),
      );
    },
  };
  const clock = new ManualClock();
  const runtime = copyAppRuntime(h, () => Promise.resolve({ cookies: [], origins: [] }), {
    clock,
    stacks,
    answers: () => {
      if (lateAnswers === 0) return Promise.resolve(true);
      lateAnswers -= 1;
      return Promise.resolve(false);
    },
    wrapGate: (inner) => ({
      run: async (request) => {
        if (request.command === 'make dev-login')
          return inner.run({ ...request, command: 'echo "$TENDB_APP_URL/dev-login"' });
        if (request.command !== 'make up') return inner.run(request);
        const copyId = request.copyId;
        const port = request.appPort;
        if (copyId === null || copyId === undefined || port === undefined)
          throw new Error('the copy start named no place');
        const publisher: StackContainer = {
          id: '0123456789abcdef'.repeat(4),
          socket: '/engine.sock',
          project: composeProjectFor(copyId, null),
          service: 'proxy',
          workingDir: request.project.repoPath,
          running: true,
          ports: [
            {
              ip: '127.0.0.1',
              privatePort: 80,
              publicPort: port,
              protocol: 'tcp',
            },
          ],
        };
        current = [publisher];
        const printed = printedOrigin === 'alias' ? `http://localhost:${String(port)}\n` : '';
        writeFileSync(request.logPath, printed);
        return {
          exitCode: 0,
          durationMs: 1,
          tail: printed,
          logPath: request.logPath,
          timedOut: false,
          aborted: false,
          blockedHosts: [],
        };
      },
    }),
  });
  const held = await runtime.hold(
    target,
    { through: VerifyThrough.App, holdFor: HoldFor.Work, forRun: null },
    new AbortController().signal,
  );
  if (!held.ok) throw new Error(held.problem);
  const proof = held.lease.holdsPublisher;
  expect(proof).toBeTypeOf('function');
  expect(runtimeAppFor(held.lease)).toMatchObject({ port: held.lease.port });
  await expect(proof?.()).resolves.toBe(true);

  // Two answers a busy Mac gives too late are not an app that ended: another holder takes nothing from this one.
  lateAnswers = 2;
  const beside = await runtime.hold(
    target,
    { through: VerifyThrough.App, holdFor: HoldFor.Work, forRun: null },
    new AbortController().signal,
  );
  if (!beside.ok) throw new Error(beside.problem);
  expect(lateAnswers).toBe(0);
  await expect(proof?.()).resolves.toBe(true);
  beside.lease.release();

  const file = join(h.dataDir, 'browser', h.project.id, `copy-${held.lease.copy.copyId}.json`);
  expect(existsSync(file)).toBe(false);
  const preview = await runtime.open(target, AppOpenHow.Preview, new AbortController().signal);
  expect(preview).toMatchObject({ ok: true, signedIn: true });
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ cookies: [], origins: [] });

  holdPortRead = true;
  const entered = new Promise<void>((resolve) => {
    portReadEntered = resolve;
  });
  const waiting = proof?.();
  await entered;
  held.lease.release();
  allowPortRead();
  await expect(waiting).resolves.toBe(false);

  holdPortRead = false;
  const permitted = await runtime.hold(
    target,
    { through: VerifyThrough.App, holdFor: HoldFor.Work, forRun: null },
    new AbortController().signal,
  );
  if (!permitted.ok) throw new Error(permitted.problem);
  const currentProof = permitted.lease.holdsPublisher;
  expect(currentProof).toBeTypeOf('function');
  holdPortRead = true;
  const pending = new Promise<void>((resolve) => {
    portReadEntered = resolve;
  });
  const checked = currentProof?.();
  await pending;
  h.store.write((w) => patchProject(w, h.project.id, { sandboxDocker: false }));
  allowPortRead();
  holdPortRead = false;
  await expect(checked).resolves.toBe(false);
  h.store.write((w) => patchProject(w, h.project.id, { sandboxDocker: true }));
  await expect(currentProof?.()).resolves.toBe(false);
  permitted.lease.release();
  clock.advance(151_000);
  await runtime.stop(target);
  printedOrigin = 'alias';
  const mismatched = await runtime.hold(
    target,
    { through: VerifyThrough.App, holdFor: HoldFor.Work, forRun: null },
    new AbortController().signal,
  );
  if (!mismatched.ok) throw new Error(mismatched.problem);
  expect(mismatched.lease.holdsPublisher).toBeUndefined();
  expect(mismatched.lease.publisherRefused).toBe(true);
  expect(runtimeAppFor(mismatched.lease)).toMatchObject({ publisherRefused: true });
  mismatched.lease.release();
  const refused = await runtime.open(target, AppOpenHow.Preview, new AbortController().signal);
  expect(refused).toMatchObject({ ok: true, signedIn: false });
  expect(existsSync(file)).toBe(false);
  const openedMismatch = await runtime.open(
    target,
    AppOpenHow.Browser,
    new AbortController().signal,
  );
  expect(openedMismatch).toMatchObject({
    ok: true,
    signedIn: false,
    signedOutBecause: "10db no longer holds the copy's app",
  });

  clock.advance(151_000);
  await runtime.stop(target);
  printedOrigin = 'assigned';
  holdPortRead = true;
  const captureEntered = new Promise<void>((resolve) => {
    portReadEntered = resolve;
  });
  const opening = runtime.open(target, AppOpenHow.Browser, new AbortController().signal);
  await captureEntered;
  runtime.stopAll();
  allowPortRead();
  await expect(opening).resolves.toMatchObject({ ok: false });
  expect(runtime.appUrlOf(held.lease.copy.copyId)).toBeNull();
});
