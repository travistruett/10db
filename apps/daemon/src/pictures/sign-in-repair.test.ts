import { readAppPreviewHealth } from '../app-preview-health';
import { AppCommandIntent, AppUrl, SignInCheckState, type TaskId } from '@10db/contracts';
import { findOpenByFoldKey, getProject, patchProject } from '@10db/db';
import { afterEach, expect, it } from 'vitest';
import { copyAppRuntime } from '../../test/copy-app-runtime';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { FakeCamera } from '../../test/fake-camera';
import { waitFor } from '../../test/fixtures';
import { ManualClock } from '../clock';
import {
  clearPictureSignInCard,
  pictureSignInFoldKey,
  raisePictureSignInCard,
  signInSetupTaskOf,
} from '../inbox';
import { silentLogger } from '../log';
import { createGateRunner } from '../verify';
import { ShotOutcome } from './camera';
import {
  createCommandRecorder,
  createSignInReporter,
  lastCommandRuns,
  startPictures,
} from './index';
import { signInBasis, signInRecordOf } from './sign-in-record';

let h: DeliveryHarness;
afterEach(() => {
  h.close();
});

const MIN = 60_000;

/**
 * The service on a project whose dev login is `command`. Its start-up check is the first check: the project
 * has its login before the service starts, so that check runs and fails at once.
 */
async function runChecks(
  command: string,
  camera: FakeCamera,
  dockerAnswers: () => Promise<boolean | null> = () => Promise.resolve(null),
) {
  h = createDeliveryHarness({});
  h.state.write((w) =>
    patchProject(w, h.project.id, {
      appUrl: AppUrl.parse('http://127.0.0.1:8801'),
      devLoginCommand: command,
    }),
  );
  const clock = new ManualClock();
  const started: TaskId[] = [];
  const cards = { state: h.ctx.state, inbox: h.inbox };
  const pictures = startPictures({
    state: h.ctx.state,
    bus: h.bus,
    camera,
    appRuntime: copyAppRuntime(h, () => Promise.reject(new Error('no sign-in here'))),
    daemonPort: Promise.resolve(8800),
    prepareBrowser: () => undefined,
    git: h.git,
    signIn: {
      gate: createGateRunner({ sandbox: null, logger: silentLogger }),
      dataDir: h.dataDir,
      now: () => clock.now().getTime(),
      sessionEnv: () => ({}),
      rules: () => [],
      checkouts: () => [],
      answers: () => Promise.resolve(true),
      stacks: {
        containersOf: () => Promise.resolve({ containers: [], engineDown: false }),
        stackOnPort: () => Promise.resolve([]),
      },
      copyName: () => null,
      statusAt: () => Promise.resolve(200),
      ran: createCommandRecorder(h.ctx.state, silentLogger),
    },
    appAnswers: () => Promise.resolve(true),
    appPreviewHealth: (projectId) => readAppPreviewHealth(h.ctx.state.db, projectId),
    signInReporter: createSignInReporter({ state: h.ctx.state, now: () => clock.now() }),
    signInRepair: {
      dockerAnswers,
      start: (taskId) => started.push(taskId),
    },
    // As the daemon wires it.
    onSignIn: (report) => {
      if (report.problem === null) clearPictureSignInCard(cards, report.projectId);
      else raisePictureSignInCard(cards, { ...report, problem: report.problem });
    },
    dataDir: h.dataDir,
    clock,
    logger: silentLogger,
    devUi: null,
    picturesNeed: () => null,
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
  return { record, card, cards, clock, started, checkAfter, healthSentence };
}

// Value: protects=a sign-in that fails the same way is counted once per check and starts exactly one
// repair task, never two, and none once one is open; fails_when=a check's inner and final failure both
// count, a repeat inside ten minutes starts a repair, or a third failure starts another;
// why_new=core: recovery, and the double count was an escaped plan-review finding;
// no_claim=the repair task itself runs, or the card reads well.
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

// Value: protects=a sign-in that works but lands on the wrong page still counts toward a repair;
// fails_when=the check's own sign-in clears the failure record before the page loads, so the count
// restarts at one every check; why_new=escaped bug: code review found the repair could never start
// for a login that signs in and lands elsewhere; no_claim=the repair task itself runs.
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

// Value: protects=a check's result is credited to the commit and settings it started on;
// fails_when=the run or the failure record reads the project when it is written, so a commit landing
// mid-check is credited with the result; why_new=escaped bug: code review of the merged health line;
// no_claim=a pass's copy failure, which is dated by when its verdict arrives.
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

// Value: protects=a failed check is counted and reported even when the stack cannot be probed;
// fails_when=a throwing probe ends the check with no card; why_new=escaped bug: code review of the
// merged repair found the probe outside any error handling; no_claim=which probe throws in real use.
it('reports the check as failed when probing the stack throws', async () => {
  const { card, started, checkAfter } = await runChecks('exit 3', new FakeCamera(), () =>
    Promise.reject(new Error('the docker probe broke')),
  );
  const check = await checkAfter(10);
  expect(check.state).toBe(SignInCheckState.Failed);
  expect(card()).toBeDefined();
  expect(started).toEqual([]);
});

// Value: protects=a sign-in that works again leaves no failure behind; fails_when=a check that signs
// in but cannot judge its page keeps the record and card, or a card with no record waits a day;
// why_new=escaped bug: both reached main with the repair; no_claim=a copy's failure is cleared.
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
