import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OnboardingState, OnboardingWhy, ProjectFileActions } from '@10db/contracts';
import { getAppSetting, listAppSettings } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyAppRuntime } from '../../test/copy-app-runtime';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { FakeCamera } from '../../test/fake-camera';
import { tempDir } from '../../test/fixtures';
import { silentLogger } from '../log';
import { createOnboarding, createProver, leftoversOf } from './index';
import { onboardingRef } from './branch';
import { readRecord } from './run-record';

let h: DeliveryHarness;
let notes: string;
beforeEach(() => {
  ended.length = 0;
  notes = tempDir('onboarding-notes').path;
  h = createDeliveryHarness({ delivery: 'local' }, { trigger: false });
  // What origin's base holds is what Notice reads: a file with a setup and an app, a Makefile with a teardown.
  h.teammatePush(
    'main',
    '10db.json',
    JSON.stringify({
      actions: {
        setup: { name: 'Set up', command: `echo ran >> '${notes}/setup.log'` },
        app: { name: 'Start the app', command: 'make up' },
      },
    }),
  );
  h.teammatePush(
    'main',
    'Makefile',
    [
      'up:',
      '\t@echo "$$COMPOSE_PROJECT_NAME" > "$(CURDIR)/.compose-name"',
      '\t@echo http://127.0.0.1:$$PORT',
      'copy-teardown:',
      `\t@printf %s "$$COMPOSE_PROJECT_NAME" > '${notes}/torn'`,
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

/** Services over the harness's store, as one daemon start builds them. */
/** What each daemon told of the runs that ended: told after the picture and the ref are kept. */
const ended: string[] = [];

function daemon(camera: FakeCamera) {
  const runtime = copyAppRuntime(h, () => Promise.reject(new Error('no sign-in here')), { camera });
  const onboarding = createOnboarding({
    state: h.state,
    git: h.git,
    clock: h.ctx.clock,
    logger: silentLogger,
    dataDir: h.dataDir,
    ended: (_projectId, run) => {
      if (run !== null) ended.push(run.state);
    },
    runtime,
    prover: createProver({
      runtime,
      // The Mac's processes are not ours: nothing is listening and nothing works in the copy.
      leftovers: (copy) => leftoversOf({ lsof: () => Promise.resolve('') }, copy),
      stacks: () => ({ before: () => Promise.resolve(), after: () => Promise.resolve(null) }),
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
    // Every command ran with its copy's name as the compose project name, the teardown's too.
    expect(existsSync(join(notes, 'torn'))).toBe(true);
    expect(readFileSync(join(notes, 'torn'), 'utf8')).toBe(run.proof?.copyName);

    camera.release();
    await first.onboarding.stop();
  });
});
