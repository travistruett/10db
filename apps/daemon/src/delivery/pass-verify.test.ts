import { AppUrl, PassCopyState, VerifyStep } from '@10db/contracts';
import { getPass, patchProject } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { waitFor } from '../../test/fixtures';
import { silentLogger } from '../log';
import type { PageCamera, SignInDeps } from '../pictures';
import { createPassApps, type PassStart, type RunningPassApps } from '../preview';
import { createGateRunner } from '../verify';
import { createPassCopyRuns, openPass, type PassCopyRuns } from './index';

let h: DeliveryHarness;
afterEach(() => {
  h.close();
});

const noPage = (): Promise<never> => Promise.reject(new Error('boom'));

/** A pass's apps over the harness: the real gate runs the dev login and the app command, the page answers. */
function passAppsOver(camera: Pick<PageCamera, 'shoot'>, admitted: PassStart[]): RunningPassApps {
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
  };
  return createPassApps({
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
  });
}

function copyRuns(apps: RunningPassApps): PassCopyRuns {
  return createPassCopyRuns(h.ctx, {
    apps,
    setup: { run: () => Promise.resolve({ kind: 'stopped' }) },
  });
}

describe("a pass's copy is ready once its app answers", () => {
  it('stays ready with the sign-in verdict, checks again on Try Again without a new start, writes a verdict when the check throws, and checks after a restart', async () => {
    h = createDeliveryHarness({
      areas: [{ name: 'settings', globs: ['src/settings/**'], role: 'page', route: '/settings' }],
    });
    h.state.write((w) =>
      patchProject(w, h.project.id, {
        appUrl: AppUrl.parse('http://127.0.0.1:41234'),
        previewCommand: 'exec sleep 600 # PORT',
        devLoginCommand: 'exit 2',
        sandboxLoopback: true,
      }),
    );
    h.teammatePush('main', 'src/notes.md', 'notes\n');
    const task = h.addTask('Settings: work', { areas: ['settings'] });
    const admitted: PassStart[] = [];
    const apps = passAppsOver({ shoot: noPage }, admitted);
    const runs = copyRuns(apps);
    const opened = await openPass(
      h.ctx,
      { projectId: h.project.id, name: 'Settings pass', taskIds: [task.id] },
      { leaseMs: 60_000, putBack: () => Promise.resolve({ applied: [], left: [] }), copies: runs },
    );
    const passId = opened.pass.id;
    const verdictOf = () => getPass(h.store.db, passId).copy.verdict;
    await waitFor(() => verdictOf() !== null);

    // A login that exits 2 leaves the copy ready, names the step and the copy's own commit, and times the phase.
    const blocked = getPass(h.store.db, passId);
    expect(blocked.copy.state).toBe(PassCopyState.Ready);
    expect(blocked.copy.verdict?.failed).toBe(VerifyStep.SignInCommand);
    expect(blocked.copy.verdict?.problem).toBe('The dev login command failed (exit 2)');
    expect(blocked.copy.verdict?.exitCode).toBe(2);
    expect(blocked.copy.verdict?.sha).toBe(
      h.git$('-C', blocked.copy.folder ?? '', 'rev-parse', 'HEAD'),
    );
    expect(blocked.copy.phaseAt).not.toBeNull();
    expect(admitted).toHaveLength(1);

    // Try Again checks again, and the app is not started again.
    h.state.write((w) => patchProject(w, h.project.id, { devLoginCommand: null }));
    runs.verify(passId);
    await waitFor(() => verdictOf()?.failed === VerifyStep.Picture);
    // The page could not be loaded at all: the check's own throw is still a verdict, in words.
    expect(verdictOf()?.problem).toBe('The check stopped: boom');
    expect(admitted).toHaveLength(1);
    expect(apps.verifying(passId)).toBe(false);

    // A daemon that restarts checks every ready pass again.
    await apps.stop(passId);
    const again = passAppsOver({ shoot: noPage }, admitted);
    h.state.write((w) => patchProject(w, h.project.id, { devLoginCommand: 'exit 2' }));
    copyRuns(again).verify(passId);
    await waitFor(() => verdictOf()?.failed === VerifyStep.SignInCommand);
    expect(admitted).toHaveLength(2);
    await again.stopAll();
  });
});
