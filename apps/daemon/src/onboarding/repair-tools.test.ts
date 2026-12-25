import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OnboardingState, OnboardingWhy } from '@10db/contracts';
import { latestWorkstreamOf, openOnboardingTasks } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyAppRuntime } from '../../test/copy-app-runtime';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { FakeCamera } from '../../test/fake-camera';
import { recoverBatches } from '../delivery';
import { createFolderHold } from '../folder-hold';
import { silentLogger } from '../log';
import { systemProcesses } from '../recovery';
import { onboardingRef } from './branch';
import { createOnboarding, createProver, createRunHosts, createRepair, leftoversOf } from './index';
import { readRecord, writeRecord } from './run-record';

let h: DeliveryHarness;

const fileWith = (setup: string, app = 'make up'): string =>
  JSON.stringify({
    actions: {
      setup: { name: 'Set up', command: setup },
      app: { name: 'Start the app', command: app },
    },
  });

const MAKEFILE = ['up:', '\t@echo http://127.0.0.1:$$PORT', 'copy-teardown:', '\t@true', ''].join(
  '\n',
);

beforeEach(() => {
  h = createDeliveryHarness({ delivery: 'local' }, { trigger: false });
  // The base's file fails at its setup; the Makefile gives the app a start.
  h.teammatePush('main', '10db.json', fileWith('exit 3'));
  h.teammatePush('main', 'Makefile', MAKEFILE);
  h.git$('fetch', 'origin');
});
afterEach(() => {
  h.close();
});

/** Services over the harness's store, as one daemon start builds them; the session's lane is not run. */
function daemon() {
  const runtime = copyAppRuntime(h, () => Promise.reject(new Error('no sign-in here')), {
    camera: new FakeCamera(),
  });
  const repair = createRepair({
    state: h.state,
    git: h.git,
    runner: { cancel: () => Promise.resolve() },
    accounts: { pauseOf: () => null },
    waitOf: () => undefined,
    onWorkQueued: () => undefined,
    worktreeRoot: h.worktreeRoot,
    clock: h.ctx.clock,
    logger: silentLogger,
  });
  return createOnboarding({
    state: h.state,
    git: h.git,
    clock: h.ctx.clock,
    logger: silentLogger,
    dataDir: h.dataDir,
    repair,
    delivery: {
      gh: h.gh,
      folderHold: createFolderHold({ state: h.state, bus: h.bus }),
      networkEnv: () => h.ctx.networkEnv(),
      limits: h.ctx.limits,
    },
    runtime,
    prover: createProver({
      runHosts: createRunHosts(),
      baseHas: () => Promise.resolve(() => false),
      runtime,
      leftovers: (copy) => leftoversOf({ lsof: () => Promise.resolve('') }, copy),
      clock: h.ctx.clock,
    }),
  });
}

async function until(read: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (!read()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const stateOf = (): string | undefined => readRecord(h.store.db, h.project.id)?.state;

/** Commits `files` on the session's branch, in its own worktree. */
function commitInLane(lane: string, files: Record<string, string>): string {
  for (const [path, text] of Object.entries(files)) writeFileSync(join(lane, path), text);
  h.gitAt(lane, 'add', ...Object.keys(files));
  h.gitAt(lane, 'commit', '-q', '-m', 'work out the app');
  return h.gitAt(lane, 'rev-parse', 'HEAD');
}

describe('prove_app on a repair session', () => {
  it('refuses a branch that is not ready to prove, and a pass keeps the commit it proved', async () => {
    const onboarding = daemon();
    onboarding.start(h.project.id, OnboardingWhy.WorkItOut, { repair: true });
    await until(() => stateOf() === OnboardingState.Repairing, 'the session to begin');
    const record = readRecord(h.store.db, h.project.id);
    const taskId = record?.repair?.taskId;
    if (taskId === undefined) throw new Error('no session');
    await until(
      () => latestWorkstreamOf(h.store.db, taskId) !== undefined,
      'the session to be cut',
    );
    const lane = h.worktreeRoot;
    const folder = (): string => {
      const out = h
        .git$('worktree', 'list', '--porcelain')
        .split('\n')
        .filter((l) => l.startsWith('worktree '))
        .map((l) => l.slice('worktree '.length))
        .find((path) => path.startsWith(lane));
      if (out === undefined) throw new Error('no lane worktree');
      return out;
    };
    const at = folder();
    const refused = (answer: string): string => {
      expect(stateOf()).toBe(OnboardingState.Repairing);
      return answer;
    };

    // A dirty tree is refused: only a commit is proved.
    writeFileSync(join(at, 'notes.txt'), 'wip\n');
    expect(refused(await onboarding.proveLane(taskId))).toContain('Commit first');
    h.gitAt(at, 'add', 'notes.txt');
    h.gitAt(at, 'commit', '-q', '-m', 'notes');

    // A 10db.json that doesn't parse is refused.
    commitInLane(at, { '10db.json': '{ nope' });
    expect(refused(await onboarding.proveLane(taskId))).toContain('does not parse');

    // A recipe that drops the copy's own name is refused by the fixed-name guard, which reads HEAD.
    commitInLane(at, {
      '10db.json': fileWith('true'),
      Makefile: 'up:\n\tdocker compose up -d\ncopy-teardown:\n\t@true\n',
      'compose.yaml': 'name: infra\nservices:\n  web:\n    image: x\n    ports: ["8800:80"]\n',
    });
    expect(refused(await onboarding.proveLane(taskId))).toContain('would take over your own');

    // A HEAD that does not descend from the run's sha is refused.
    h.gitAt(at, 'checkout', '-q', '--orphan', 'elsewhere');
    commitInLane(at, { 'other.txt': 'x\n' });
    expect(refused(await onboarding.proveLane(taskId))).toContain('does not descend');
    h.gitAt(at, 'checkout', '-q', '10db/work-out-app');

    // A commit whose start took a stack over is not proved again until something on the branch changes.
    h.gitAt(at, 'rm', '-q', 'compose.yaml');
    h.gitAt(at, 'commit', '-q', '-m', 'drop the stack');
    const run = readRecord(h.store.db, h.project.id);
    if (run === null) throw new Error('no run');
    h.state.write((w) => {
      writeRecord(w, { ...run, tookOverAt: h.gitAt(at, 'rev-parse', 'HEAD') });
    });
    expect(refused(await onboarding.proveLane(taskId))).toContain('Nothing has changed since');

    // A pass moves the onboarding ref to the commit it proved, records it, and ends the session.
    const head = commitInLane(at, { '10db.json': fileWith('true'), Makefile: MAKEFILE });
    expect(await onboarding.proveLane(taskId)).toContain('Proved');
    expect(stateOf()).toBe(OnboardingState.Proved);
    expect(h.git$('rev-parse', onboardingRef(h.project.id))).toBe(head);
    expect(readRecord(h.store.db, h.project.id)?.branchChanges).toContain('10db.json');
    await until(() => !existsSync(at), 'the session to end');
    // A restart's recovery, which sweeps abandoned branches, leaves the session's branch and its edits alone.
    await recoverBatches({
      folderHold: h.ctx.folderHold,
      jobs: h.jobs,
      state: h.state,
      git: h.git,
      inbox: h.inbox,
      processes: systemProcesses,
      shipper: h.shipper,
      starter: h.starter,
      logger: silentLogger,
      worktrees: { ctx: h.ctx, root: h.worktreeRoot },
    });
    expect(h.git$('rev-parse', '10db/work-out-app')).toBe(head);
    expect(openOnboardingTasks(h.store.db, h.project.id)).toEqual([]);
    await onboarding.stop();
  });
});
