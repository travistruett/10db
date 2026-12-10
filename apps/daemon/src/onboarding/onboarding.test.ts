import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OnboardingState, OnboardingWhy, ProjectFileActions } from '@10db/contracts';
import { getAppSetting, listAppSettings, listPermissionRules } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyAppRuntime } from '../../test/copy-app-runtime';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { FakeCamera } from '../../test/fake-camera';
import { tempDir } from '../../test/fixtures';
import { createFolderHold } from '../folder-hold';
import {
  allowHostsForBuilder,
  allowNetworkHost,
  keepSetupHosts,
  listNetworkHosts,
  removedNetworkHosts,
  removeNetworkHost,
} from '../permissions';
import type { GateRunner } from '../verify';
import type { Repair } from './repair';
import { silentLogger } from '../log';
import { baseHasFile, createOnboarding, createProver, createRunHosts, leftoversOf } from './index';
import { onboardingRef } from './branch';
import { readRecord } from './run-record';

let h: DeliveryHarness;
let notes: string;
/** The base's 10db.json, with `setup` as its setup command. */
function seedFile(setup: string): void {
  h.teammatePush(
    'main',
    '10db.json',
    JSON.stringify({
      actions: {
        setup: { name: 'Set up', command: setup },
        app: { name: 'Start the app', command: 'make up' },
      },
    }),
  );
}

beforeEach(() => {
  ended.length = 0;
  notes = tempDir('onboarding-notes').path;
  h = createDeliveryHarness({ delivery: 'local' }, { trigger: false });
  // What origin's base holds is what Notice reads: a file with a setup and an app, a Makefile with a teardown.
  seedFile(`echo ran >> '${notes}/setup.log'`);
  h.teammatePush(
    'main',
    'Makefile',
    [
      'up:',
      '\t@echo http://127.0.0.1:$$PORT',
      'copy-teardown:',
      `\t@echo torn > '${notes}/torn'`,
      '',
    ].join('\n'),
  );
  h.git$('fetch', 'origin');
});
afterEach(() => {
  h.close();
});

const worktrees = (): string[] =>
  [...h.git$('worktree', 'list', '--porcelain').matchAll(/^worktree (.+)$/gm)].map(
    (m) => m[1] ?? '',
  );

/** What each daemon told of the runs that ended: told after the picture and the ref are kept. */
const ended: string[] = [];

/**
 * Stands in for the sandbox's proxy: a command that names one of the `hosts` fails, refused it, unless the
 * run's rules allow the host. Everything else runs as it is.
 */
function sandboxRefusing(inner: GateRunner, hosts: string[]): GateRunner {
  return {
    run: async (request) => {
      const refused = hosts.filter(
        (host) =>
          request.command.includes(host) &&
          !request.rules.some(
            (rule) => rule.toolName === 'SandboxNetworkAccess' && rule.pattern === host,
          ),
      );
      if (refused.length === 0) return inner.run(request);
      return {
        blockedHosts: refused,
        exitCode: 3,
        durationMs: 1,
        tail: '',
        logPath: request.logPath,
        timedOut: false,
        aborted: false,
      };
    },
  };
}

/** Services over the harness's store, as one daemon start builds them. */
function daemon(
  camera: FakeCamera,
  takenOver: string | null = null,
  refused: string[] = [],
  repair?: Repair,
) {
  const runHosts = createRunHosts();
  const runtime = copyAppRuntime(h, () => Promise.reject(new Error('no sign-in here')), {
    camera,
    wrapGate: (inner) => runHosts.gate(sandboxRefusing(inner, refused)),
  });
  const onboarding = createOnboarding({
    state: h.state,
    git: h.git,
    clock: h.ctx.clock,
    logger: silentLogger,
    dataDir: h.dataDir,
    delivery: {
      gh: h.gh,
      folderHold: createFolderHold({ state: h.state, bus: h.bus }),
      networkEnv: () => h.ctx.networkEnv(),
      limits: h.ctx.limits,
    },
    ended: (_projectId, run) => {
      if (run !== null) ended.push(run.state);
    },
    runtime,
    ...(repair === undefined ? {} : { repair }),
    prover: createProver({
      runHosts,
      baseHas: (project) => baseHasFile(h.git, project),
      removedHosts: (projectId) => removedNetworkHosts(h.store.db, projectId),
      runtime,
      // The Mac's processes are not ours: nothing is listening and nothing works in the copy.
      leftovers: (copy) => leftoversOf({ lsof: () => Promise.resolve('') }, copy),
      stacks: () => ({ before: () => Promise.resolve(), after: () => Promise.resolve(takenOver) }),
      clock: h.ctx.clock,
    }),
  });
  return { runtime, onboarding };
}

async function until(read: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (!read()) {
    if (Date.now() > deadline)
      throw new Error(
        `timed out waiting for ${what}: ${JSON.stringify(readRecord(h.store.db, h.project.id))}`,
      );
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const stateOf = (): string | undefined => readRecord(h.store.db, h.project.id)?.state;

describe('Prove through the real runtime and a real repository', () => {
  it('proves a draft in a made copy, keeps it on its ref, leaves nothing, and proves again after a restart', async () => {
    // A daemon that dies while its proof waits on the first page's picture.
    const camera = new FakeCamera();
    camera.hold();
    const first = daemon(camera);
    first.onboarding.start(h.project.id, OnboardingWhy.AddProject, { repair: false });
    await until(() => camera.holding, 'the first page to be shot');
    expect(stateOf()).toBe(OnboardingState.Proving);
    expect(worktrees()).toHaveLength(2);

    // The next daemon sweeps the copy the dead one journalled, and picks the run up where it was.
    const second = daemon(camera);
    await second.runtime.sweep();
    expect(worktrees()).toHaveLength(1);
    expect(listAppSettings(h.store.db, 'app-copy:')).toHaveLength(0);
    await second.onboarding.recover();
    await until(() => ended.includes(OnboardingState.Proved), 'the proof');

    const run = second.onboarding.get(h.project.id);
    if (run === null) throw new Error('no run');
    expect(run.proof?.worked.cleanUp).toBe('nothing left after teardown');
    // The ref holds the draft the copy ran, on the base, as the one file.
    const onRef = JSON.parse(h.git$('show', `${onboardingRef(h.project.id)}:10db.json`)) as {
      actions: unknown;
    };
    expect(ProjectFileActions.parse(onRef.actions)).toEqual(run.draft);
    expect(run.draft.teardown?.command).toBe('make copy-teardown');
    expect(run.branchChanges).toEqual(['10db.json']);
    // The picture is the builder's alone, and the copy and its journal are gone.
    expect(second.onboarding.picture(h.project.id)).not.toBeNull();
    expect(worktrees()).toHaveLength(1);
    expect(listAppSettings(h.store.db, 'app-copy:')).toHaveLength(0);
    // The setup ran once in each cut, as a draft's: no run of it is kept as the project's own.
    expect(readFileSync(join(notes, 'setup.log'), 'utf8').trim().split('\n')).toHaveLength(2);
    expect(getAppSetting(h.store.db, `command-run:${h.project.id}:setup`)).toBeUndefined();
    // The teardown ran in the copy.
    expect(existsSync(join(notes, 'torn'))).toBe(true);

    camera.release();
    await first.onboarding.stop();
  });

  it('fails a setup on its own row and still tears down what it started', async () => {
    seedFile(`echo started > '${notes}/db'; exit 3`);
    h.git$('fetch', 'origin');
    const { onboarding } = daemon(new FakeCamera());
    onboarding.start(h.project.id, OnboardingWhy.AddProject, { repair: false });
    await until(() => ended.includes(OnboardingState.Failed), 'the failure');

    const run = onboarding.get(h.project.id);
    expect(run?.failure?.step).toBe('setup');
    expect(run?.rows.find((row) => row.step === 'setup')?.state).toBe('failed');
    // The setup had started something, so the copy's teardown ran, and the copy is gone.
    expect(existsSync(join(notes, 'db'))).toBe(true);
    expect(existsSync(join(notes, 'torn'))).toBe(true);
    expect(worktrees()).toHaveLength(1);
  });

  it('says an app was set up before once it has proved, whatever a later setup does', async () => {
    const { onboarding } = daemon(new FakeCamera());
    const setUpBefore = (): boolean | undefined =>
      onboarding.statuses().find((status) => status.projectId === h.project.id)?.setUpBefore;
    const setUp = async (command: string, end: OnboardingState): Promise<void> => {
      seedFile(command);
      h.git$('fetch', 'origin');
      ended.length = 0;
      onboarding.start(h.project.id, OnboardingWhy.WorkItOut, { repair: false });
      await until(() => ended.includes(end), `a run that ends ${end}`);
    };

    await setUp('exit 3', OnboardingState.Failed);
    expect(setUpBefore()).toBe(false);
    await setUp('true', OnboardingState.Proved);
    expect(setUpBefore()).toBe(true);
    // Set Up Again starts a fresh record: after it fails, and while the next one runs, the fact stays.
    await setUp('exit 3', OnboardingState.Failed);
    expect(setUpBefore()).toBe(true);
    onboarding.start(h.project.id, OnboardingWhy.WorkItOut, { repair: false });
    expect(setUpBefore()).toBe(true);
    await onboarding.halt(h.project.id);
  });

  it('removes a copy whose start took over a stack without running its teardown', async () => {
    const { onboarding } = daemon(new FakeCamera(), 'infra');
    onboarding.start(h.project.id, OnboardingWhy.AddProject, { repair: false });
    await until(() => ended.includes(OnboardingState.Failed), 'the failure');

    const run = onboarding.get(h.project.id);
    expect(run?.failure?.step).toBe('copy');
    expect(run?.failure?.sentence).toContain('took over your infra stack');
    // The teardown would resolve to the builder's own stack: it never ran, and the copy is still removed.
    expect(existsSync(join(notes, 'torn'))).toBe(false);
    expect(worktrees()).toHaveLength(1);
    expect(readRecord(h.store.db, h.project.id)?.tookOver).toBe(true);
  });
});

describe('A copy refused a host', () => {
  const HUB = 'registry-1.docker.io';

  it('allows the public download for this run only and proves again, storing no rule', async () => {
    seedFile(`echo pulling ${HUB}`);
    h.teammatePush('main', 'Dockerfile', 'FROM node\n');
    h.git$('fetch', 'origin');
    const { onboarding } = daemon(new FakeCamera(), null, [HUB]);
    onboarding.start(h.project.id, OnboardingWhy.AddProject, { repair: false });
    await until(() => ended.includes(OnboardingState.Proved), 'the proof');

    const run = onboarding.get(h.project.id);
    expect(run?.runHosts.map((host) => host.host)).toContain(HUB);
    expect(run?.runHosts.every((host) => host.family === 'Docker Hub')).toBe(true);
    // The allowance lasted the run: no stored rule names it.
    expect(listPermissionRules(h.store.db, h.project.id, null)).toEqual([]);
  });

  it('fails a host no family covers at once: named for the button, never allowed, never sent to a repair', async () => {
    // This machine is no host a project can be given, so no button is offered for it.
    seedFile('echo pulling evil.example.com localhost');
    h.git$('fetch', 'origin');
    let began = 0;
    // The setup session is a model lane, the boundary: it only counts that one was asked for.
    const repair: Repair = {
      blocked: () => null,
      begin: () => {
        began += 1;
        throw new Error('no session in this test');
      },
      steps: () => [],
      wait: () => null,
      end: () => Promise.resolve(),
      over: () => Promise.resolve({ kind: 'ended' }),
    };
    const { onboarding } = daemon(
      new FakeCamera(),
      null,
      ['evil.example.com', 'localhost'],
      repair,
    );
    onboarding.start(h.project.id, OnboardingWhy.AddProject, { repair: true });
    await until(() => ended.includes(OnboardingState.Failed), 'the failure');

    const run = onboarding.get(h.project.id);
    expect(run?.failure?.blockedHosts).toEqual(['evil.example.com']);
    expect(run?.runHosts).toEqual([]);
    expect(began).toBe(0);
    expect(listPermissionRules(h.store.db, h.project.id, null)).toEqual([]);
  });

  it('never re-allows a host the builder removed, and shows the failure with it named', async () => {
    seedFile(`echo pulling ${HUB}`);
    h.teammatePush('main', 'Dockerfile', 'FROM node\n');
    h.git$('fetch', 'origin');
    allowNetworkHost(h.state, h.project.id, HUB);
    removeNetworkHost(h.state, h.project.id, HUB);
    const { onboarding } = daemon(new FakeCamera(), null, [HUB]);
    onboarding.start(h.project.id, OnboardingWhy.AddProject, { repair: false });
    await until(() => ended.includes(OnboardingState.Failed), 'the failure');

    const run = onboarding.get(h.project.id);
    expect(run?.failure?.blockedHosts).toEqual([HUB]);
    expect(run?.runHosts.map((host) => host.host)).not.toContain(HUB);
    // The round's line does not stay on the row that failed.
    expect(run?.rows.find((row) => row.step === 'setup')?.lastLine).toBe('');
    // The round's line does not stay on the row that failed.
    expect(run?.rows.find((row) => row.step === 'setup')?.lastLine).toBe('');
  });

  it('keeps a proved run’s hosts as setup rules, and the builder’s Allow as builder rules that clear a removal', () => {
    allowNetworkHost(h.state, h.project.id, HUB);
    removeNetworkHost(h.state, h.project.id, HUB);
    expect(removedNetworkHosts(h.store.db, h.project.id)).toEqual([HUB]);
    // Commit's keep skips a host the builder removed.
    keepSetupHosts(h.state, h.project.id, [HUB, 'auth.docker.io']);
    expect(listNetworkHosts(h.store.db, h.project.id).map((e) => [e.host, e.source.kind])).toEqual([
      ['auth.docker.io', 'setup'],
    ]);
    // The builder's own Allow is theirs, and brings the host back.
    allowHostsForBuilder(h.state, h.project.id, [HUB]);
    expect(removedNetworkHosts(h.store.db, h.project.id)).toEqual([]);
    expect(
      listNetworkHosts(h.store.db, h.project.id).find((e) => e.host === HUB)?.source.kind,
    ).toBe('builder');
  });
});
