import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readAppPreviewHealth } from '../app-preview-health';
import { createAppStart } from '../app-start';
import {
  AppCommandIntent,
  AppPreviewHealthState,
  AppUrl,
  CommandRunPlace,
  SignInCheckState,
  WorkspaceMode,
  WorkstreamState,
  type ProjectPatch,
  type TaskId,
} from '@10db/contracts';
import {
  findOpenByFoldKey,
  getBatch,
  getProject,
  getTask,
  listWorkstreams,
  patchProject,
} from '@10db/db';
import { expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { FakeCamera } from '../../test/fake-camera';
import { picturesOver } from '../../test/pictures-over';
import { waitFor } from '../../test/fixtures';
import { ManualClock } from '../clock';
import {
  clearPictureSignInCard,
  pictureSignInFoldKey,
  raisePictureSignInCard,
  savedSignInCard,
  settleEndedSignInSetup,
  signInSetupTaskOf,
} from '../inbox';
import { silentLogger } from '../log';
import { ShotOutcome } from './camera';
import {
  createCommandRecorder,
  createSignInReporter,
  keepSignInProof,
  lastCommandRuns,
} from './index';
import { signInBasis, signInRecordOf, SignInWhere } from './sign-in-record';
import { createGateRunner } from '../verify';

let h: DeliveryHarness;
const MIN = 60_000;

/**
 * The service on a project whose dev login is `command`. Its start-up check is the first check: the project
 * has its login before the service starts, so that check runs and fails at once.
 */
async function runChecks(
  command: string,
  camera: FakeCamera,
  dockerAnswers: () => Promise<boolean | null> = () => Promise.resolve(null),
  patch: ProjectPatch = {},
) {
  h = createDeliveryHarness({});
  h.state.write((w) =>
    patchProject(w, h.project.id, {
      appUrl: AppUrl.parse('http://127.0.0.1:8801'),
      devLoginCommand: command,
      ...patch,
    }),
  );
  const clock = new ManualClock();
  const started: TaskId[] = [];
  const cards = { state: h.ctx.state, inbox: h.inbox };
  const signInReporter = createSignInReporter({ state: h.ctx.state, now: () => clock.now() });
  const pictures = picturesOver(h, camera, {
    clock,
    signIn: {
      now: () => clock.now().getTime(),
      ran: createCommandRecorder(h.ctx.state, silentLogger),
    },
    appAnswers: () => Promise.resolve(true),
    signInReporter,
    signInRepair: {
      dockerAnswers,
      start: (taskId) => started.push(taskId),
    },
    // As the daemon wires it.
    onSignIn: (report) => {
      if (report.problem === null) clearPictureSignInCard(cards, report.projectId);
      else raisePictureSignInCard(cards, { ...report, problem: report.problem });
    },
  });
  const record = () => signInRecordOf(h.state.db, h.project.id);
  await waitFor(() => record() ?? false);
  /** One more check, `MIN * minutes` on. */
  const checkAfter = async (minutes: number) => {
    clock.advance(minutes * MIN);
    return pictures.checkSignIn(h.project.id);
  };
  const card = () =>
    findOpenByFoldKey(h.state.db, h.project.id, pictureSignInFoldKey(h.project.id));
  const healthSentence = () => readAppPreviewHealth(h.state.db, h.project.id).sentence;
  return {
    record,
    card,
    cards,
    clock,
    started,
    checkAfter,
    healthSentence,
    pictures,
    signInReporter,
  };
}

// The same failing check was once counted twice.
it('counts a failed check once and starts one repair after the same failure repeats', async () => {
  const { record, card, started, checkAfter, healthSentence } = await runChecks(
    'echo "$(date +%T) container 3f9a1c0b77de: no such table"; exit 3',
    new FakeCamera(),
  );
  expect(record()?.repeats).toBe(1);
  expect(started).toEqual([]);
  expect(healthSentence()).toBe('Sign-in fails: The dev login command failed (exit 3).');
  await waitFor(() => card() ?? false);
  expect(card()?.body).toContain(healthSentence());

  await checkAfter(10);
  expect(record()?.repeats).toBe(2);
  expect(started).toHaveLength(1);
  // The setting-up card names the task, and its task is open.
  expect(signInSetupTaskOf(h.state.db, h.project.id)).toBe(started[0]);
  expect(card()?.body).toContain(healthSentence());

  await checkAfter(10);
  expect(record()?.repeats).toBe(3);
  expect(started).toHaveLength(1);
});

// The repair once always took the project's folder, and stopped there on the builder's uncommitted work.
it("repairs in a copy of its own where the project's copies run its app", async () => {
  const { started, checkAfter } = await runChecks('exit 3', new FakeCamera(), undefined, {
    appStartCommand: 'make up',
    copiesRunApp: true,
  });
  await checkAfter(10);
  expect(started.map((id) => getTask(h.state.db, id).workspaceMode)).toEqual([
    WorkspaceMode.Worktree,
  ]);
});

// The start command was once run in the builder's folder, where the copy's name is empty, and called broken.
it('says nothing of an app the folder does not run, when only a copy can start it', async () => {
  h = createDeliveryHarness({});
  const appUrl = AppUrl.parse('http://127.0.0.1:8801');
  const ran = join(h.dataDir, 'ran');
  const appStartCommand = `echo start >> '${ran}'; docker compose -p "$TENDB_COPY_NAME" up -d`;
  h.state.write((w) =>
    patchProject(w, h.project.id, {
      appUrl,
      appStartCommand,
      copiesRunApp: true,
      devLoginCommand: `echo login >> '${ran}'; exit 3`,
    }),
  );
  const record = createCommandRecorder(h.ctx.state, silentLogger);
  // What an earlier start left behind says nothing either.
  record(h.project.id, AppCommandIntent.Start, appStartCommand, {
    ok: false,
    where: CommandRunPlace.Folder,
    problem: 'the command exited 1',
    output: '',
    appUrl,
  });
  const down = () => Promise.resolve(false);
  const clock = new ManualClock();
  const appStart = createAppStart({
    state: h.state,
    inbox: h.inbox,
    gate: createGateRunner({ sandbox: null, logger: silentLogger }),
    dataDir: h.dataDir,
    clock,
    logger: silentLogger,
    sessionEnv: () => ({ PATH: '/usr/bin:/bin' }),
    rules: () => [],
    checkouts: () => [h.repo],
    dockerSockets: () => [],
    usesDocker: down,
    answers: down,
    ran: record,
  });
  const pictures = picturesOver(h, new FakeCamera(), {
    clock,
    signIn: { now: () => clock.now().getTime(), ran: record },
    ensureApp: (projectId, signal) => appStart.ensureUp(projectId, signal),
    appAnswers: down,
  });
  expect((await pictures.checkSignIn(h.project.id)).state).toBe(SignInCheckState.Unchecked);
  expect(existsSync(ran)).toBe(false);
  expect(readAppPreviewHealth(h.state.db, h.project.id).state).toBe(
    AppPreviewHealthState.Unchecked,
  );
});

// A login saved from its task's branch once failed in the folder, which lacked the branch, and was called unsaved.
it('waits for a login proven in a copy to reach the folder, and fails it only from there', async () => {
  const command = 'sh dev-login.sh';
  const { card, cards, checkAfter, pictures, record, signInReporter, started } = await runChecks(
    command,
    new FakeCamera(),
    undefined,
    { appStartCommand: 'make up', copiesRunApp: true },
  );
  await checkAfter(10);
  const taskId = h.only(started);
  const batch = h.starter.startTask(taskId);
  await h.jobs.idle();
  const run = h.only(listWorkstreams(h.state.db, { batchId: batch.id }));
  const { branch, worktreePath } = getBatch(h.state.db, batch.id);
  if (branch === null || worktreePath === null) throw new Error('no copy of its own');
  writeFileSync(join(worktreePath, 'dev-login.sh'), 'echo "$TENDB_APP_URL/login?t=abc"\n');
  h.gitAt(worktreePath, 'add', 'dev-login.sh');
  h.gitAt(worktreePath, 'commit', '-m', 'sign in');

  // What a save does, as the daemon wires it. The command's text is as it was, so no change of it starts a check.
  const sha = await h.git.head(worktreePath);
  h.state.write((w) => {
    keepSignInProof(w, h.project.id, { taskId, sha, command });
  });
  savedSignInCard(cards, h.project.id);
  signInReporter.succeeded(h.project.id, SignInWhere.Any);
  pictures.recheckSignIn(h.project.id, true);

  // The folder has no such script yet: neither its checks nor the run's end say the login failed.
  for (const minutes of [10, 20])
    expect((await checkAfter(minutes)).state).toBe(SignInCheckState.Unchecked);
  h.settle(run.id, WorkstreamState.Done);
  settleEndedSignInSetup(cards, taskId, WorkstreamState.Done);
  expect(card()?.title).toContain('is saved and waits to land');
  expect(record()).toBeNull();
  expect(started).toHaveLength(1);

  h.git$('merge', '--no-ff', '-m', 'land it', branch);
  expect((await checkAfter(10)).state).toBe(SignInCheckState.SignedIn);
  expect(card()).toBeUndefined();

  h.commit('dev-login.sh', 'exit 3\n');
  expect((await checkAfter(10)).state).toBe(SignInCheckState.Failed);
  expect(record()?.repeats).toBe(1);
  expect(card()?.title).toContain("can't sign in");
});

// The repair could once never start for a login that signs in and lands elsewhere.
it('counts a sign-in that works but lands elsewhere', async () => {
  const camera = new FakeCamera();
  camera.outcomes = [ShotOutcome.Elsewhere, ShotOutcome.Elsewhere];
  const { record, card, started, checkAfter, healthSentence } = await runChecks(
    'echo http://127.0.0.1:8801/login?t=abc',
    camera,
  );
  expect(record()?.repeats).toBe(1);

  await checkAfter(10);
  expect(record()?.repeats).toBe(2);
  expect(started).toHaveLength(1);
  expect(card()?.body).toContain(healthSentence());
});

// A check that a commit landed during could once be credited to the wrong commit.
it('credits a check that a commit lands during to what it started on', async () => {
  const camera = new FakeCamera();
  let midCheck: () => void = () => undefined;
  camera.signIn = () => {
    midCheck();
    return Promise.reject(new Error('the page refused it'));
  };
  const { record, checkAfter } = await runChecks('echo http://127.0.0.1:8801/login?t=abc', camera);
  const project = () => getProject(h.state.db, h.project.id);
  const before = project();
  const startedOn = h.git$('rev-parse', 'HEAD');
  midCheck = () => {
    h.commit('landed');
    h.state.write((w) => patchProject(w, h.project.id, { appStartCommand: 'make up' }));
  };
  await checkAfter(10);
  expect(record()?.basis).toBe(signInBasis(before));
  expect(lastCommandRuns(h.state.db, project()).signIn?.sha).toBe(startedOn);

  // A run that started at an address the project has since left does not speak for the new one.
  h.state.write((w) =>
    patchProject(w, h.project.id, { appUrl: AppUrl.parse('http://127.0.0.1:8802') }),
  );
  createCommandRecorder(h.ctx.state, silentLogger)(
    h.project.id,
    AppCommandIntent.SignIn,
    before.devLoginCommand ?? '',
    { ok: true, where: 'folder', problem: null, output: '', appUrl: before.appUrl },
  );
  expect(lastCommandRuns(h.state.db, project()).signIn).toBeNull();
  expect(lastCommandRuns(h.state.db, before).signIn?.ok).toBe(true);
});

// A throwing stack probe once escaped all error handling.
it('reports the check as failed when probing the stack throws', async () => {
  const { card, started, checkAfter } = await runChecks('exit 3', new FakeCamera(), () =>
    Promise.reject(new Error('the docker probe broke')),
  );
  const check = await checkAfter(10);
  expect(check.state).toBe(SignInCheckState.Failed);
  expect(card()).toBeDefined();
  expect(started).toEqual([]);
});

// A working sign-in once left its failure behind.
it('clears the failure once the login works, and rechecks a leftover card within the hour', async () => {
  const camera = new FakeCamera();
  camera.outcomes = [ShotOutcome.Elsewhere, ShotOutcome.Overlay];
  const { record, card, cards, clock, checkAfter } = await runChecks(
    'echo http://127.0.0.1:8801/login?t=abc',
    camera,
  );
  await waitFor(() => card() ?? false);

  const check = await checkAfter(10);
  expect(check.state).toBe(SignInCheckState.Unchecked);
  expect(record()).toBeNull();
  expect(card()).toBeUndefined();

  const raise = (more: { fingerprint?: string; refused?: string }) => {
    raisePictureSignInCard(cards, {
      projectId: h.project.id,
      problem: 'left over',
      exitCode: null,
      output: '',
      ...more,
    });
  };
  // Why a repair could not start stays with that failure and leaves with it.
  raise({ fingerprint: 'one', refused: 'the daily ceiling' });
  raise({ fingerprint: 'one' });
  expect(card()?.body).toContain('the daily ceiling');
  raise({ fingerprint: 'another' });
  expect(card()?.body).not.toContain('the daily ceiling');

  clock.advance(60 * MIN);
  await waitFor(() => card() === undefined);
});
