import { ProjectId } from '@10db/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ManualClock } from '../clock';
import { silentLogger } from '../log';
import {
  SIGN_IN_CHECK_EVERY_MS,
  SIGN_IN_FAILING_RECHECK_MS,
  startSignInSchedule,
} from './sign-in-schedule';

// Value: protects=a project's sign-in is checked at start, on a change and every day, and every hour
// while it is failing with no setup task open, only while it has an app address and a dev login; fails_when=a trigger
// is dropped, the hourly recheck runs with nothing failing or a setup task open, or never runs, or a project with nothing to sign
// in to is checked; why_new=the card a failed sign-in raises closes itself through these triggers;
// no_claim=the check itself or the card, which the daemon's HTTP test covers.

const WITH_LOGIN = {
  id: ProjectId.parse('prj_01a21647-9af3-7313-80f1-d3445266457d'),
  appUrl: 'http://localhost:5173',
  devLoginCommand: 'echo x',
  archivedAt: null,
} as const;
const WITHOUT_LOGIN = {
  ...WITH_LOGIN,
  id: ProjectId.parse('prj_01a21647-9af3-7313-80f1-d3445266457e'),
  devLoginCommand: null,
} as const;

describe('the sign-in schedule', () => {
  it('checks at start, when a project changes and every day, and stands down for a project with no login', async () => {
    const clock = new ManualClock();
    const checked: string[] = [];
    const stood: string[] = [];
    const projects = [WITH_LOGIN, WITHOUT_LOGIN];
    const schedule = startSignInSchedule({
      clock,
      logger: silentLogger,
      ready: Promise.resolve(),
      projects: () => projects,
      project: (id) => projects.find((p) => p.id === id) ?? WITH_LOGIN,
      check: (id, fresh) => {
        checked.push(`${id.slice(-1)}${fresh ? ' fresh' : ''}`);
        return Promise.resolve();
      },
      nothingToCheck: (id) => {
        stood.push(id.slice(-1));
      },
      failing: () => false,
      setupOpen: () => false,
    });
    await vi.waitFor(
      () => {
        expect(checked).toEqual(['d']);
      },
      { timeout: 20_000 },
    );

    schedule.changed(WITH_LOGIN.id);
    schedule.changed(WITHOUT_LOGIN.id);
    expect(checked).toEqual(['d', 'd fresh']);
    expect(stood).toEqual(['e']);

    // The day's timer and the card's timer are set once the start's check ends.
    await vi.waitFor(
      () => {
        expect(clock.pendingTimers()).toBe(2);
      },
      { timeout: 20_000 },
    );
    clock.advance(SIGN_IN_CHECK_EVERY_MS);
    await vi.waitFor(
      () => {
        expect(checked).toEqual(['d', 'd fresh', 'd']);
      },
      { timeout: 20_000 },
    );

    schedule.stop();
    clock.advance(SIGN_IN_CHECK_EVERY_MS);
    expect(checked).toHaveLength(3);
  });

  it('checks again every hour only while the sign-in is failing and no setup task is open', async () => {
    const clock = new ManualClock();
    const checked: string[] = [];
    let failing = false;
    let setupOpen = false;
    const schedule = startSignInSchedule({
      clock,
      logger: silentLogger,
      ready: Promise.resolve(),
      projects: () => [WITH_LOGIN, WITHOUT_LOGIN],
      project: () => WITH_LOGIN,
      check: (id, fresh) => {
        checked.push(`${id.slice(-1)}${fresh ? ' fresh' : ''}`);
        return Promise.resolve();
      },
      nothingToCheck: () => undefined,
      failing: () => failing,
      setupOpen: () => setupOpen,
    });
    await vi.waitFor(
      () => {
        expect(checked).toEqual(['d']);
      },
      { timeout: 20_000 },
    );
    // The next tick is set once each pass ends; the daily timer is the other.
    const hour = async (): Promise<void> => {
      await vi.waitFor(
        () => {
          expect(clock.pendingTimers()).toBe(2);
        },
        { timeout: 20_000 },
      );
      clock.advance(SIGN_IN_FAILING_RECHECK_MS);
      await Promise.resolve();
    };

    // Nothing failing: only the daily check runs.
    await hour();
    expect(checked).toEqual(['d']);

    failing = true;
    await hour();
    await vi.waitFor(
      () => {
        expect(checked).toEqual(['d', 'd']);
      },
      { timeout: 20_000 },
    );

    // A setup task open: the task's own check saves the login, so none runs by the hour or by recheck().
    setupOpen = true;
    await hour();
    schedule.recheck(WITH_LOGIN.id);
    expect(checked).toEqual(['d', 'd']);

    // A change in the code rechecks a failing sign-in at once, and never as a fresh check.
    setupOpen = false;
    schedule.recheck(WITH_LOGIN.id);
    expect(checked).toEqual(['d', 'd', 'd']);
    schedule.stop();
  });
});
