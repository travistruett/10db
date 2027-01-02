import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AppTargetKind,
  AppUrl,
  HoldFor,
  OnboardingState,
  PassCopyState,
  ProjectFileActions,
  VerifyStep,
  VerifyThrough,
} from '@10db/contracts';
import {
  getPass,
  getPassProgress,
  getProject,
  passCopyFacts,
  patchPassCopy,
  patchProject,
} from '@10db/db';
import { describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { copyAppRuntime } from '../../test/copy-app-runtime';
import { FakeCamera } from '../../test/fake-camera';
import { waitFor } from '../../test/fixtures';
import { ManualClock } from '../clock';
import { silentLogger } from '../log';
import type { PageCamera, SignInDeps } from '../pictures';
import { createPassApps, type PassStart, type RunningPassApps } from '../preview';
import { createGateRunner } from '../verify';
import { createPassCopyRuns, openPass, retryPassCopy, type PassCopyRuns } from './index';

let h: DeliveryHarness;
const noPage = (): Promise<never> => Promise.reject(new Error('boom'));

/** A pass's apps over the harness: the real gate runs the dev login and the app command, the page answers. */
function passAppsDeps(
  camera: Pick<PageCamera, 'shoot'> = { shoot: noPage },
  admitted: PassStart[] = [],
): Parameters<typeof createPassApps>[0] {
  const gate = createGateRunner({ sandbox: null, logger: silentLogger });
  const signIn: SignInDeps = {
    gate,
    camera: { signIn: noPage },
    dataDir: h.dataDir,
    now: () => Date.now(),
    sessionEnv: () => ({ PATH: '/usr/bin:/bin' }),
    rules: () => [],
    checkouts: () => [h.repo],
    answers: () => Promise.resolve(true),
    listeners: () => Promise.resolve([]),
    stacks: {
      containersOf: () => Promise.resolve({ containers: [], engineDown: false }),
      stackOnPort: () => Promise.resolve([]),
    },
    copyName: () => null,
    statusAt: () => Promise.resolve(200),
  };
  return {
    gate,
    state: h.state,
    logger: silentLogger,
    clock: h.ctx.clock,
    dataDir: h.dataDir,
    daemonPort: () => 4000,
    signIn,
    camera,
    budget: {
      admitPass: (start) => {
        admitted.push(start);
        return Promise.resolve({ ok: true });
      },
      releasePass: () => undefined,
    },
    git: h.git,
    statusAt: () => Promise.resolve(200),
    freePort: () => Promise.resolve(41234),
  };
}

function passAppsOver(camera: Pick<PageCamera, 'shoot'>, admitted: PassStart[]): RunningPassApps {
  return createPassApps(passAppsDeps(camera, admitted));
}

function copyRuns(apps: RunningPassApps): PassCopyRuns {
  return createPassCopyRuns(h.ctx, {
    apps,
    setup: { abandon: () => Promise.resolve() },
    onboarding: {
      get: () => null,
      start: () => {
        throw new Error('not worked out here');
      },
      isWorkedOut: () => true,
      passDraft: () => null,
    },
  });
}

describe("a pass's copy is ready once its app answers", () => {
  it('runs a proved file-only app without a folder address, pins its teardown and names the optional file it could not copy', async () => {
    h = createDeliveryHarness({
      areas: [{ name: 'settings', globs: ['src/settings/**'], role: 'page', route: '/settings' }],
    });
    h.teammatePush('main', '.gitignore', '.env\n');
    h.teammatePush('main', '.worktreeinclude', '.env\n');
    writeFileSync(join(h.repo, '.env'), 'KEY=1\n', { mode: 0o000 });
    const task = h.addTask('Settings: work', { areas: ['settings'] });
    const admitted: PassStart[] = [];
    const apps = passAppsOver({ shoot: noPage }, admitted);
    const draft = ProjectFileActions.parse({
      app: {
        name: 'Start',
        command: "printf 'http://127.0.0.1:41234\\n'",
      },
      teardown: { name: 'Stop', command: 'make copy-down' },
    });
    const runs = createPassCopyRuns(h.ctx, {
      apps,
      setup: { abandon: () => Promise.resolve() },
      onboarding: {
        get: () => ({ state: OnboardingState.Proved, profile: null }),
        start: () => {
          throw new Error('already proved');
        },
        isWorkedOut: () => true,
        passDraft: () => draft,
      },
    });

    const opened = await openPass(
      h.ctx,
      { projectId: h.project.id, name: 'Settings pass', taskIds: [task.id] },
      { putBack: () => Promise.resolve({ applied: [], left: [] }), copies: runs },
    );
    await waitFor(
      () => getPass(h.store.db, opened.pass.id).copy.state === PassCopyState.NeedsLocalhost,
    );
    expect(admitted).toHaveLength(0);
    expect((await apps.copyLog(opened.pass.id)).match(/Could not copy \.env/g)).toHaveLength(1);
    h.state.write((w) => patchProject(w, h.project.id, { sandboxLoopback: true }));
    retryPassCopy(h.ctx, runs, opened.pass.id);
    await waitFor(() => getPass(h.store.db, opened.pass.id).copy.verdict !== null);

    expect(admitted).toHaveLength(1);
    expect(getPass(h.store.db, opened.pass.id).copy.appUrl).toBe('http://127.0.0.1:41234');
    expect(passCopyFacts(h.store.db, opened.pass.id).teardownCommand).toBe('make copy-down');
    await apps.stopAll();
  });

  it('keeps the sign-in verdict until Try Again, checks the fixed login without a new start and remembers it on restart, tried again when it finds the app down or the page too slow', async () => {
    h = createDeliveryHarness({
      areas: [{ name: 'settings', globs: ['src/settings/**'], role: 'page', route: '/settings' }],
    });
    h.state.write((w) =>
      patchProject(w, h.project.id, {
        appUrl: AppUrl.parse('http://127.0.0.1:41234'),
        previewCommand: null,
        devLoginCommand: 'exit 2',
        sandboxLoopback: true,
      }),
    );
    h.teammatePush('main', 'package.json', JSON.stringify({ scripts: { dev: 'vite' } }));
    const task = h.addTask('Settings: work', { areas: ['settings'] });
    const admitted: PassStart[] = [];
    const served: string[] = [];
    const newer = 'newer preview # PORT';
    /** Which launches die at once. */
    const dead = new Set<number>();
    let cancelled = false;
    /** How often a check waited for the Mac to be calm; the page loads from the second time on. */
    let calms = 0;
    const camera = new FakeCamera();
    const clock = new ManualClock();
    const serve = () => {
      const deps = passAppsDeps(
        { shoot: (input) => (calms < 2 ? noPage() : camera.shoot(input)) },
        admitted,
      );
      return createPassApps({
        ...deps,
        clock,
        hold: { untilClear: () => Promise.resolve((calms += 1) > 0) },
        budget: {
          ...deps.budget,
          admitPass: (...args) =>
            cancelled
              ? Promise.resolve({ ok: false, problem: 'Not started', ask: null })
              : deps.budget.admitPass(...args),
        },
        gate: {
          run: (request) => {
            served.push(request.command);
            return deps.gate.run({
              ...request,
              command: dead.has(served.length) ? 'exit 2' : 'exec sleep 600',
            });
          },
        },
        statusAt: () => {
          // Another window saves a preview command between inferring one and seeing it answer.
          if (served.length === 1)
            h.state.write((w) => patchProject(w, h.project.id, { previewCommand: newer }));
          return Promise.resolve(dead.has(served.length) ? null : 200);
        },
      });
    };
    const apps = serve();
    const runs = copyRuns(apps);
    const opened = await openPass(
      h.ctx,
      { projectId: h.project.id, name: 'Settings pass', taskIds: [task.id] },
      { putBack: () => Promise.resolve({ applied: [], left: [] }), copies: runs },
    );
    const passId = opened.pass.id;
    const verdictOf = () => getPass(h.store.db, passId).copy.verdict;
    await waitFor(() => verdictOf() !== null);

    // A login that exits 2 leaves the copy ready, names the step and the copy's own commit, and times the phase.
    const blocked = getPass(h.store.db, passId);
    expect(blocked.copy.state).toBe(PassCopyState.Ready);
    expect(served[0]).toContain('vite');
    expect(getProject(h.store.db, h.project.id).previewCommand).toBe(newer);
    expect(blocked.copy.verdict?.failed).toBe(VerifyStep.SignInCommand);
    expect(blocked.copy.verdict?.problem).toBe('The dev login command failed (exit 2)');
    expect(blocked.copy.verdict?.exitCode).toBe(2);
    expect(blocked.copy.verdict?.sha).toBe(
      h.git$('-C', blocked.copy.folder ?? '', 'rev-parse', 'HEAD'),
    );
    expect(blocked.copy.phaseAt).not.toBeNull();
    expect(admitted).toHaveLength(1);

    // A background check stays with the pass until the builder asks to use the corrected sign-in.
    h.state.write((w) => patchProject(w, h.project.id, { devLoginCommand: null }));
    runs.verify(passId);
    await waitFor(() => !runs.active(passId));
    expect(verdictOf()?.failed).toBe(VerifyStep.SignInCommand);
    expect(verdictOf()?.problem).toBe('The dev login command failed (exit 2)');
    expect(admitted).toHaveLength(1);

    retryPassCopy(h.ctx, runs, passId);
    await waitFor(() => !runs.active(passId));
    // The page check's own throw is still a verdict. The app was not restarted.
    expect(verdictOf()?.failed).toBe(VerifyStep.Picture);
    expect(verdictOf()?.problem).toBe('The check stopped: boom. Checking again shortly.');
    expect(admitted).toHaveLength(1);

    // A daemon that restarts checks every ready pass again.
    await apps.stop(passId);
    const again = serve();
    h.state.write((w) => patchProject(w, h.project.id, { devLoginCommand: 'exit 2' }));
    const restarted = copyRuns(again);
    restarted.verify(passId);
    await waitFor(() => !restarted.active(passId));
    expect(verdictOf()?.failed).toBe(VerifyStep.Picture);
    expect(verdictOf()?.problem).toBe('The check stopped: boom. Checking again shortly.');
    expect(admitted).toHaveLength(2);
    expect(served).toEqual([served[0], served[0]]);
    expect(getProject(h.store.db, h.project.id).previewCommand).toBe(newer);
    await again.stopAll();

    // One that starts before what the app needs is up once left the preview stopped for good.
    dead.add(3);
    const early = serve();
    const resumed = copyRuns(early);
    resumed.verify(passId);
    await waitFor(() => !resumed.active(passId));
    const notices = () => getPassProgress(h.store.db, passId).notices.map((n) => n.text);
    expect(verdictOf()?.failed).toBe(VerifyStep.AppStart);
    expect(h.only(notices())).toContain('Trying again shortly.');
    clock.advance(2_000);
    await waitFor(() => verdictOf()?.failed === VerifyStep.Picture);
    expect(served).toHaveLength(4);
    expect(notices()).toEqual([]);

    // Its first page failed on a busy Mac: it is checked again with no press, each time once the Mac is calm.
    const { at } = verdictOf() ?? {};
    clock.advance(30_000);
    await waitFor(() => verdictOf()?.at !== at);
    expect(verdictOf()?.failed).toBe(VerifyStep.Picture);
    clock.advance(120_000);
    await waitFor(() => verdictOf()?.failed === null);
    expect(calms).toBe(2);
    expect(served).toHaveLength(4);

    // The builder's Cancel of a start that does not fit in memory is not undone.
    cancelled = true;
    await early.restart(passId);
    expect(notices()).toEqual(['The preview stopped: Not started.']);
    clock.advance(120_000);
    await early.stopAll();
    expect(served).toHaveLength(4);
  });

  it('fails the copy with the sentence of the budget when its start is refused, and never cuts a second copy for a pass page whose app is not up', async () => {
    h = createDeliveryHarness({
      areas: [{ name: 'settings', globs: ['src/settings/**'], role: 'page', route: '/settings' }],
    });
    h.state.write((w) =>
      patchProject(w, h.project.id, {
        appUrl: AppUrl.parse('http://127.0.0.1:41234'),
        previewCommand: 'exec sleep 600 # PORT',
        appStartCommand: 'echo http://127.0.0.1:9999',
        copiesRunApp: true,
        sandboxLoopback: true,
      }),
    );
    h.teammatePush('main', 'src/notes.md', 'notes\n');
    const task = h.addTask('Settings: work', { areas: ['settings'] });
    const refuse = { ok: false as const, problem: 'Not started: no room', ask: null };
    const apps = createPassApps({
      ...passAppsDeps(),
      budget: { admitPass: () => Promise.resolve(refuse), releasePass: () => undefined },
    });
    const runs = copyRuns(apps);
    const opened = await openPass(
      h.ctx,
      { projectId: h.project.id, name: 'Settings pass', taskIds: [task.id] },
      { putBack: () => Promise.resolve({ applied: [], left: [] }), copies: runs },
    );
    const passId = opened.pass.id;
    // The start was refused, so the copy failed at the app with the sentence.
    await waitFor(() => getPass(h.store.db, passId).copy.state === PassCopyState.Failed);
    expect(getPass(h.store.db, passId).copy.problem).toBe('Not started: no room');

    // A pass page whose pass's app is not up gets no copy of its own and no second app.
    const worktrees = h.git$('worktree', 'list', '--porcelain');
    const runtime = copyAppRuntime(h, noPage);
    const held = await runtime.hold(
      { kind: AppTargetKind.Task, taskId: task.id },
      { through: VerifyThrough.App, holdFor: HoldFor.Builder, forRun: null },
      new AbortController().signal,
    );
    expect(held.ok).toBe(false);
    expect(h.git$('worktree', 'list', '--porcelain')).toBe(worktrees);
    h.state.write((w) => patchPassCopy(w, passId, { appUrl: null }));
    expect(
      (
        await runtime.hold(
          { kind: AppTargetKind.Task, taskId: task.id },
          { through: VerifyThrough.App, holdFor: HoldFor.Builder, forRun: null },
          new AbortController().signal,
        )
      ).ok,
    ).toBe(false);
  });
});
