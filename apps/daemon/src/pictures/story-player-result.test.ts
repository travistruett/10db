import { AppUrl, StoryFailure, type StoryStep } from '@10db/contracts';
import type { Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { silentLogger } from '../log';
import { runSteps } from './story-player';

const APP = 'http://127.0.0.1:4000';

/** Screens by name: the controls each one shows, and the screen a click on a control leads to. */
type Screens = Readonly<Record<string, Readonly<Record<string, string>>>>;

/**
 * The browser as the player drives it. Like Playwright, a box asked of a control the page no longer
 * shows waits out its whole timeout, and a wait for a control the page draws later (`late`, in ms after
 * it is first waited for) ends when it is drawn or when the wait's time is up.
 */
function browser(screens: Screens, clock: ManualClock, late: Record<string, number> = {}) {
  const state = { shown: screens['list'] ?? {} };
  const show = (name: string): void => {
    state.shown = screens[name] ?? {};
  };
  const clicks: { name: string; timeout: number }[] = [];
  const locator = (name: string) => {
    const self = {
      first: () => self,
      count: () => Promise.resolve(name in state.shown ? 1 : 0),
      isVisible: () => Promise.resolve(name in state.shown),
      waitFor: ({ timeout }: { timeout: number }) => {
        const delay = late[name];
        if (delay === undefined) return Promise.resolve();
        clock.advance(Math.min(delay, timeout));
        if (delay > timeout) return Promise.reject(new Error('timed out'));
        state.shown = { ...state.shown, [name]: name };
        return Promise.resolve();
      },
      click: ({ timeout }: { timeout: number }) => {
        clicks.push({ name, timeout });
        show(state.shown[name] ?? '');
        return Promise.resolve();
      },
      scrollIntoViewIfNeeded: ({ timeout }: { timeout: number }) => {
        if (name in state.shown) return Promise.resolve();
        clock.advance(timeout);
        return Promise.reject(new Error('timed out'));
      },
      boundingBox: () => Promise.resolve({ x: 10, y: 10, width: 100, height: 20 }),
    };
    return self;
  };
  const page = {
    getByRole: (_role: string, { name }: { name: string }) => locator(name),
    locator: () => ({ ariaSnapshot: () => Promise.resolve('- main') }),
    url: () => `${APP}/accounts`,
    screencast: { showOverlay: () => Promise.resolve({ dispose: () => Promise.resolve() }) },
    screenshot: () => Promise.resolve(Buffer.from('png')),
  };
  return { show, page, clicks };
}

function play(
  app: ReturnType<typeof browser>,
  clock: ManualClock,
  steps: StoryStep[],
  { frames = true, settle = () => undefined }: { frames?: boolean; settle?: () => void } = {},
) {
  return runSteps(
    // The player's browser boundary: only what these steps touch is faked.
    app.page as unknown as Page,
    {
      appUrl: AppUrl.parse(APP),
      route: '/accounts',
      steps,
      areaRoutes: ['/accounts'],
      viewport: { width: 1440, height: 900 },
      theme: 'default',
      storageState: null,
      devUi: null,
      frames,
      flagged: () => false,
      signal: new AbortController().signal,
    },
    clock,
    {
      settle: () => {
        settle();
        return Promise.resolve();
      },
      load: () => Promise.reject(new Error('no step loads a page')),
      logger: silentLogger,
    },
  );
}

const click = (name: string): StoryStep => ({
  action: 'click',
  target: { role: 'button', name },
  caption: name,
});
const waitFor = (name: string): StoryStep => ({
  action: 'wait_for',
  target: { role: 'textbox', name },
  caption: `The ${name} field`,
});

// Value: protects=a story's picture shows the state it waited for, and reaches a state behind several
// screens; fails_when=a resting page is drawn after the target left, or each click that navigates spends
// five seconds looking for the control it removed; why_new=escaped bug: a resting page stood for the
// change; no_claim=Playwright finds and measures the elements (the live case).
describe('a story’s result', () => {
  it('reaches an editor behind four clicks that each remove their control', async () => {
    const clock = new ManualClock();
    const app = browser(
      {
        list: { Ada: 'detail' },
        detail: { Billing: 'tab' },
        tab: { 'Edit plan': 'editor' },
        editor: { Rename: 'renaming' },
        renaming: { 'Plan name': 'renaming' },
      },
      clock,
    );
    const run = await play(app, clock, [
      click('Ada'),
      click('Billing'),
      click('Edit plan'),
      click('Rename'),
      waitFor('Plan name'),
    ]);
    expect(run).toMatchObject({ ok: true, why: null });
    // The result frame, then one a step.
    expect(run.frames).toHaveLength(6);
  });

  // Value: protects=a story acts on a control the next page draws late, once, within one step's time;
  // fails_when=the wait for a target is shorter than the step, or wait and action each get a whole step;
  // why_new=escaped bug: a tab drawn while its page first compiled matched nothing and no frame was kept;
  // no_claim=Playwright's own wait (the live case).
  it('clicks a control drawn late, once, with what is left of the step', async () => {
    const clock = new ManualClock();
    const app = browser({ list: { Ada: 'detail' }, detail: {}, docs: {} }, clock, {
      Documents: 3_400,
    });
    const run = await play(app, clock, [click('Ada'), click('Documents')]);
    expect(run).toMatchObject({ ok: true, why: null });
    expect(run.frames).toHaveLength(3);
    expect(app.clicks).toEqual([
      { name: 'Ada', timeout: 5_000 },
      { name: 'Documents', timeout: 1_600 },
    ]);
  });

  // A rehearsal keeps no frames and fails the same way, so QA hears of it while it can still correct.
  it.each([{ frames: true }, { frames: false }])(
    'fails when the waited-for control is gone once the page is quiet (frames: $frames)',
    async ({ frames }) => {
      const clock = new ManualClock();
      const app = browser({ list: { 'Plan name': 'list' }, gone: {} }, clock);
      const run = await play(app, clock, [waitFor('Plan name')], {
        frames,
        settle: () => {
          app.show('gone');
        },
      });
      const why = StoryFailure.NoMatch;
      expect(run).toMatchObject({ ok: false, why, frames: [] });
      expect(run.steps).toEqual([{ step: 1, ok: false, landed: null, why }]);
    },
  );
});
