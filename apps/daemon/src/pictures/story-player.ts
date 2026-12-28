import {
  handOffTo,
  routeUrl,
  StoryFailure,
  type StoryStep,
  type StoryStepResult,
  type StoryTarget,
  keptRoute,
} from '@10db/contracts';
import type { Locator, Page } from 'playwright-core';
import type { Clock } from '../clock';
import type { Logger } from '../log';
import type { StoryFrame, StoryInput } from './camera';
import { landedRoute } from './kept-route';
import { saysLoading, type SettleReason } from './page-ready';
import { shotOutcome, type PageLoad } from './shot-outcome';
import { maskedProse } from './sign-in-output';
import { outlineHtml, zoomWindow, type Box } from './story-frames';

// Plays an agent's story on a page the camera has loaded: each step acts on one element named by role,
// label, text or test id (never a selector), lands only on a page area, passes the outbound scan, and
// on a replay is drawn as a zoomed frame with the target outlined. A click or a key press on a target is
// drawn before it acts, so its frame shows the control about to be used; every other step is drawn after.
// Agent text reaches the page only as a Playwright `fill` value: the camera draws the captions elsewhere.
// A step's `why` is a StoryFailure key; an error's message is only logged, masked.

/** The steps of a story share this long, from the first step's start. */
export const STORY_DEADLINE_MS = 45_000;
/** One step's own bound, shared by the wait for its target and the action on it. */
export const STEP_TIMEOUT_MS = 5_000;
const LOAD_TIMEOUT_MS = 30_000;
/** How long a page gets to quiet down after a step. */
export const STEP_SETTLE_MS = 3_000;
/** How much longer a page that still says it is loading gets, so no frame shows a spinner that would end. */
export const LOADING_SETTLE_MS = 8_000;
/** What a step waits on a page that ran a whole wait out without loading anything: a dot that never stops. */
export const RESTLESS_SETTLE_MS = 1_000;

/** What the camera gives the player: its own settle and load, so the player never reaches into the camera. */
export interface StoryHost {
  /** The response of the most recent main-frame navigation, including an app redirect. */
  documentFailed?(): boolean;
  /** Waits up to `budgetMs` for the page to go quiet, and answers why it did not; null when it did. */
  settle(budgetMs: number): Promise<SettleReason | null>;
  /** Whether the project's own ready selector is showing, which outranks a loading marker that never ends. */
  readyDeclared?(): Promise<boolean>;
  /** Loads `url`, within `budgetMs`, and reads how it went. */
  load(url: string, budgetMs: number): Promise<PageLoad>;
  readonly logger: Logger;
}

export interface StoryRun {
  readonly ok: boolean;
  readonly steps: readonly StoryStepResult[];
  /** A replay that played every step: the result frame first, then one per step. Else empty. */
  readonly frames: readonly StoryFrame[];
  readonly why: StoryFailure | null;
}

/** The address of `route` on the app, handed the dev UI's token when the app is 10db's own. */
export function storyUrl(
  input: Pick<StoryInput, 'appUrl' | 'devUi'>,
  route: string,
): string | null {
  const routed = routeUrl(input.appUrl, route);
  if (routed === null) return null;
  return input.devUi === null
    ? routed
    : handOffTo(routed, new URL(input.appUrl).origin, input.devUi);
}

/**
 * The elements a target names, shown or hidden. An app may keep a hidden copy of a control (a phone menu
 * beside the desktop one), so a step acts on `shown`.
 */
function locate(page: Page, target: StoryTarget): Locator {
  if ('role' in target) return page.getByRole(target.role, { name: target.name, exact: true });
  if ('label' in target) return page.getByLabel(target.label, { exact: true });
  if ('text' in target) return page.getByText(target.text, { exact: true });
  return page.getByTestId(target.testId);
}

/** The ones of `locator` a person can see: what a step finds, counts and acts on. */
const shown = (locator: Locator): Locator => locator.filter({ visible: true });

/**
 * The text a page shows, from its aria snapshot: the snapshot's `/url:` lines are link targets, which the
 * frames never draw, and every route in them reads as a file path to the outbound scan.
 */
export function shownText(aria: string): string {
  return aria.replace(/^\s*- \/url:.*$/gm, '');
}

/** What the result frame takes from the last step drawn: its caption, and its window when nothing is outlined. */
interface DrawnStep {
  readonly window: Box;
  readonly caption: string;
}

/** The step's target, when it has one. */
function targetOf(step: StoryStep): StoryTarget | null {
  return step.action === 'goto' ? null : (step.target ?? null);
}

/** Whether the step's frame is drawn before it acts: once a control is pressed it may be gone. */
function drawnFirst(step: StoryStep): boolean {
  return step.action === 'click' || (step.action === 'press' && step.target !== undefined);
}

/** Thrown inside a step to end the story with a key. */
class StepFailure extends Error {
  override readonly name = 'StepFailure';
  readonly why: StoryFailure;
  constructor(why: StoryFailure) {
    super(why);
    this.why = why;
  }
}

/** The fixed kind of an error an action threw: a timeout, else a target that would not take the action. */
function kindOf(error: unknown): StoryFailure {
  if (error instanceof StepFailure) return error.why;
  return error instanceof Error && error.name === 'TimeoutError'
    ? StoryFailure.TimedOut
    : StoryFailure.NoMatch;
}

/** The target's box in viewport coordinates, measured now; null when it has none or is gone. */
async function boxOf(locator: Locator, timeout: number): Promise<Box | null> {
  try {
    await locator.scrollIntoViewIfNeeded({ timeout });
    return await locator.boundingBox({ timeout });
  } catch {
    return null;
  }
}

/**
 * One frame: the window of the viewport with the target outlined, drawn within `timeout`. A frame that
 * cannot be drawn ends the story with its own key, never as a step that matched nothing.
 */
async function drawFrame(
  page: Page,
  caption: string,
  box: Box | null,
  window: Box,
  timeout: number,
): Promise<StoryFrame> {
  const outline = box === null ? null : outlineHtml(box);
  let overlay: Awaited<ReturnType<Page['screencast']['showOverlay']>> | null = null;
  try {
    if (outline !== null) overlay = await page.screencast.showOverlay(outline);
    const png = await page.screenshot({
      type: 'png',
      clip: window,
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
      timeout,
    });
    return { png: new Uint8Array(png), caption };
  } catch (error) {
    throw new StepFailure(
      error instanceof Error && error.name === 'TimeoutError'
        ? StoryFailure.TimedOut
        : StoryFailure.NotDrawn,
    );
  } finally {
    await overlay?.dispose().catch(() => undefined);
  }
}

/**
 * What a story's last `wait_for` named, looked for again on the page the result shows: still on a page
 * area, one element and visible. Answers its box, measured now.
 */
async function awaitedBox(
  page: Page,
  input: Pick<StoryInput, 'appUrl' | 'areaRoutes'>,
  locator: Locator,
  timeout: number,
): Promise<Box> {
  if (landedRoute(input.appUrl, page.url(), input.areaRoutes) === null)
    throw new StepFailure(StoryFailure.LandedOff);
  const matches = await locator.count();
  if (matches > 1) throw new StepFailure(StoryFailure.ManyMatched);
  if (matches === 0 || !(await locator.isVisible())) throw new StepFailure(StoryFailure.NoMatch);
  const box = await boxOf(locator, timeout);
  if (box === null) throw new StepFailure(StoryFailure.NotDrawn);
  return box;
}

/**
 * Plays `input.steps` on `page`, which has loaded the story's first page. Answers the steps reached; a
 * step that fails, lands off a page area or is flagged ends the story there with no frames. A story that
 * ends on `wait_for` fails too when what it named is not on the page once the steps are done.
 */
export async function runSteps(
  page: Page,
  input: StoryInput,
  clock: Clock,
  host: StoryHost,
): Promise<StoryRun> {
  const until = clock.now().getTime() + STORY_DEADLINE_MS;
  const results: StoryStepResult[] = [];
  const frames: StoryFrame[] = [];
  const total = input.steps.length;
  let last: DrawnStep | null = null;
  // Navigation can leave an apparently quiet loading screen until the next control arrives.
  // Use that step's existing wait before drawing the preceding action, without acting twice.
  let pendingFrame: (() => Promise<void>) | null = null;
  let restless = false;
  let neverLoads = false;
  // A wait that ran out once will run out on every step, so later steps wait less for the same page.
  const settleStep = async (): Promise<SettleReason | null> => {
    const within = (ms: number): Promise<SettleReason | null> =>
      host.settle(Math.min(ms, Math.max(0, until - clock.now().getTime())));
    let reason = await within(restless ? RESTLESS_SETTLE_MS : STEP_SETTLE_MS);
    if (saysLoading(reason) && !neverLoads) reason = await within(LOADING_SETTLE_MS);
    neverLoads = saysLoading(reason);
    restless = reason !== null && !neverLoads;
    return reason;
  };
  const checkedRoute = async (): Promise<string> => {
    if (host.documentFailed?.()) throw new StepFailure(StoryFailure.NotLoaded);
    const landed = landedRoute(input.appUrl, page.url(), input.areaRoutes);
    if (landed === null) throw new StepFailure(StoryFailure.LandedOff);
    const left = until - clock.now().getTime();
    if (left <= 0) throw new StepFailure(StoryFailure.TimedOut);
    const aria = await page
      .locator('body')
      .ariaSnapshot({ timeout: Math.min(STEP_TIMEOUT_MS, left) });
    if (input.flagged(shownText(aria))) throw new StepFailure(StoryFailure.Flagged);
    return landed;
  };
  const stopped = (step: number, why: StoryFailure): StoryRun => {
    results.splice(step - 1, results.length, { step, ok: false, landed: null, why });
    return { ok: false, steps: results, frames: [], why };
  };

  const draw = async (step: StoryStep, locator: Locator | null): Promise<DrawnStep> => {
    const drawLeft = until - clock.now().getTime();
    if (drawLeft <= 0) throw new StepFailure(StoryFailure.TimedOut);
    const drawTimeout = Math.min(STEP_TIMEOUT_MS, drawLeft);
    // A step that removed its own target has nothing to outline, and measuring it would wait for it.
    const box =
      locator !== null && (await locator.first().isVisible())
        ? await boxOf(locator.first(), drawTimeout)
        : null;
    await checkedRoute();
    const window = zoomWindow(box, input.viewport);
    frames.push(await drawFrame(page, step.caption, box, window, drawTimeout));
    await checkedRoute();
    return { window, caption: step.caption };
  };

  for (const [index, step] of input.steps.entries()) {
    const n = index + 1;
    input.signal.throwIfAborted();
    const left = until - clock.now().getTime();
    if (left <= 0) return stopped(n, StoryFailure.TimedOut);
    const timeout = Math.min(STEP_TIMEOUT_MS, left);
    // Text that must not leave the Mac never reaches the page.
    const value = 'value' in step ? step.value : '';
    if (input.flagged(step.caption) || input.flagged(value))
      return stopped(n, StoryFailure.Flagged);
    const target = targetOf(step);
    const named = target === null ? null : locate(page, target);
    const locator = named === null ? null : shown(named);
    try {
      if (step.action === 'goto') {
        const kept = keptRoute(input.areaRoutes, step.route);
        const url = kept === null ? null : storyUrl(input, kept);
        if (kept === null || url === null) return stopped(n, StoryFailure.LandedOff);
        // A dev server compiling a route on its first visit takes longer than a step's budget.
        const loaded = await host.load(url, Math.min(LOAD_TIMEOUT_MS, left));
        if (shotOutcome(input.appUrl, kept, loaded).outcome !== 'clean') {
          return stopped(
            n,
            clock.now().getTime() >= until ? StoryFailure.TimedOut : StoryFailure.NotLoaded,
          );
        }
      } else if (named !== null && locator !== null) {
        let stepUntil = clock.now().getTime() + timeout;
        const arrivesLate = !(await locator.first().isVisible());
        // A premounted control can stay hidden behind a skeleton. Share the wait with the action.
        try {
          await locator.first().waitFor({ state: 'visible', timeout });
        } catch (error) {
          input.signal.throwIfAborted();
          // A missing action target and a timed-out wait_for are distinct failures.
          if (
            step.action !== 'wait_for' &&
            kindOf(error) === StoryFailure.TimedOut &&
            clock.now().getTime() < until &&
            (await named.count()) === 0
          )
            return stopped(n, StoryFailure.NoMatch);
          throw error;
        }
        input.signal.throwIfAborted();
        const started = clock.now().getTime();
        // A late control can appear before its data: the screen it came with settles before it is drawn.
        if (arrivesLate) await settleStep();
        if (pendingFrame !== null) {
          try {
            // This is still the preceding action's result, including any late sensitive text.
            await checkedRoute();
            await pendingFrame();
          } catch (error) {
            input.signal.throwIfAborted();
            return stopped(n - 1, kindOf(error));
          }
          pendingFrame = null;
        }
        await checkedRoute();
        const matches = await locator.count();
        if (matches === 0) return stopped(n, StoryFailure.NoMatch);
        if (matches > 1) return stopped(n, StoryFailure.ManyMatched);
        if (input.frames && drawnFirst(step)) last = await draw(step, locator);
        // Charge settling and drawing to the story and preserve the action's remaining time.
        stepUntil = Math.min(until, stepUntil + (clock.now().getTime() - started));
        if (step.action !== 'wait_for') {
          // What the wait left of the step. Playwright reads a timeout of 0 as no timeout at all.
          const rest = stepUntil - clock.now().getTime();
          if (rest <= 0) return stopped(n, StoryFailure.TimedOut);
          if (step.action === 'click') await locator.click({ timeout: rest });
          else if (step.action === 'fill') await locator.fill(step.value, { timeout: rest });
          else if (step.action === 'select')
            await locator.selectOption(step.value, { timeout: rest });
          else await locator.press(step.key, { timeout: rest });
        }
      } else if (step.action === 'press') {
        await checkedRoute();
        await page.keyboard.press(step.key);
      }
      const unsettled = await settleStep();
      const landed = await checkedRoute();
      results.push({ step: n, ok: true, landed, why: null });
      const next = input.steps[index + 1];
      // The end of a story is what it is for: a page still loading there never becomes a picture.
      if (next === undefined && saysLoading(unsettled) && !(await host.readyDeclared?.()))
        return stopped(n, StoryFailure.StillLoading);
      if (input.frames && !drawnFirst(step)) {
        const nextTarget = next === undefined || step.action === 'wait_for' ? null : targetOf(next);
        if (nextTarget !== null && !(await shown(locate(page, nextTarget)).first().isVisible())) {
          pendingFrame = async () => {
            results[index] = { step: n, ok: true, landed: await checkedRoute(), why: null };
            await draw(step, locator);
          };
        } else last = await draw(step, locator);
      }
    } catch (error) {
      // An abort is the caller's, not a failed step.
      input.signal.throwIfAborted();
      host.logger.info(
        { step: n, action: step.action, error: maskedProse(String(error)) },
        'a story step failed',
      );
      return stopped(n, kindOf(error));
    }
  }

  const end = input.steps.at(-1);
  const endTarget = end === undefined ? null : targetOf(end);
  const ending = endTarget === null ? null : shown(locate(page, endTarget));
  const awaited = end?.action === 'wait_for' ? ending : null;
  if (awaited !== null || last !== null) {
    try {
      const left = until - clock.now().getTime();
      if (left <= 0) return stopped(total, StoryFailure.TimedOut);
      const timeout = Math.min(STEP_TIMEOUT_MS, left);
      const found = awaited === null ? null : await awaitedBox(page, input, awaited, timeout);
      await checkedRoute();
      // Frames are on: the result frame is the page as it is now, scanned before it is drawn.
      if (last !== null) {
        const box =
          found ??
          (ending !== null && (await ending.first().isVisible())
            ? await boxOf(ending.first(), timeout)
            : null);
        const window = box === null ? last.window : zoomWindow(box, input.viewport);
        const result = await drawFrame(page, last.caption, box, window, timeout);
        await checkedRoute();
        frames.unshift(result);
      }
    } catch (error) {
      input.signal.throwIfAborted();
      host.logger.info({ error: maskedProse(String(error)) }, 'a story result failed');
      return stopped(total, kindOf(error));
    }
  }
  return { ok: true, steps: results, frames, why: null };
}
