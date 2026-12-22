import {
  handOffTo,
  routeUrl,
  StoryFailure,
  type StoryStep,
  type StoryStepResult,
  type StoryTarget,
} from '@10db/contracts';
import type { Locator, Page } from 'playwright-core';
import type { Clock } from '../clock';
import type { Logger } from '../log';
import type { StoryFrame, StoryInput } from './camera';
import { keptRoute, landedRoute } from './kept-route';
import { shotOutcome, type PageLoad } from './shot-outcome';
import { maskedProse } from './sign-in-output';
import { captionBarHtml, outlineHtml, zoomWindow, type Box } from './story-frames';

// Plays an agent's story on a page the camera has loaded: each step acts on one element named by role,
// label, text or test id (never a selector), lands only on a page area, passes the outbound scan, and
// on a replay is drawn as a zoomed frame with the target outlined and its caption in a bar. Agent text
// reaches the page only as a Playwright `fill` value and as escaped text inside 10db's overlay HTML.
// A step's `why` is a StoryFailure key; an error's message is only logged, masked.

/** The steps of a story share this long, from the first step's start. */
export const STORY_DEADLINE_MS = 20_000;
/** One step's own bound, shared by the wait for its target and the action on it. */
export const STEP_TIMEOUT_MS = 5_000;
const LOAD_TIMEOUT_MS = 30_000;
/** How long a page gets to quiet down after a step; a page still busy is not a failure. */
export const STEP_SETTLE_MS = 3_000;

/** What the camera gives the player: its own settle and load, so the player never reaches into the camera. */
export interface StoryHost {
  /** The response of the most recent main-frame navigation, including an app redirect. */
  documentFailed?(): boolean;
  /** Waits up to `budgetMs` for the page to go quiet. */
  settle(budgetMs: number): Promise<void>;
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

function locate(page: Page, target: StoryTarget): Locator {
  if ('role' in target) return page.getByRole(target.role, { name: target.name, exact: true });
  if ('label' in target) return page.getByLabel(target.label, { exact: true });
  if ('text' in target) return page.getByText(target.text, { exact: true });
  return page.getByTestId(target.testId);
}

/**
 * The text a page shows, from its aria snapshot: the snapshot's `/url:` lines are link targets, which the
 * frames never draw, and every route in them reads as a file path to the outbound scan.
 */
export function shownText(aria: string): string {
  return aria.replace(/^\s*- \/url:.*$/gm, '');
}

/** The step's target, when it has one. */
function targetOf(step: StoryStep): StoryTarget | null {
  return step.action === 'goto' ? null : (step.target ?? null);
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
 * One frame: the window of the viewport with the target outlined and the caption bar over it, drawn
 * within `timeout`. A frame that cannot be drawn ends the story with its own key, never as a step
 * that matched nothing.
 */
async function drawFrame(
  page: Page,
  input: { readonly n: number | null; readonly of: number; readonly caption: string },
  box: Box | null,
  window: Box,
  timeout: number,
): Promise<StoryFrame> {
  const overlays = [];
  try {
    if (box !== null) overlays.push(await page.screencast.showOverlay(outlineHtml(box)));
    overlays.push(
      await page.screencast.showOverlay(captionBarHtml({ ...input, window, target: box })),
    );
    const png = await page.screenshot({
      type: 'png',
      clip: window,
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
      timeout,
    });
    return { png: new Uint8Array(png), caption: input.caption };
  } catch (error) {
    throw new StepFailure(
      error instanceof Error && error.name === 'TimeoutError'
        ? StoryFailure.TimedOut
        : StoryFailure.NotDrawn,
    );
  } finally {
    for (const overlay of overlays) await overlay.dispose().catch(() => undefined);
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
  let last: { readonly box: Box | null; readonly window: Box; readonly caption: string } | null =
    null;
  // Navigation can leave an apparently quiet loading screen until the next control arrives.
  // Use that step's existing wait before drawing the preceding action, without acting twice.
  let pendingFrame: (() => Promise<void>) | null = null;
  const settleStep = () =>
    host.settle(Math.min(STEP_SETTLE_MS, Math.max(0, until - clock.now().getTime())));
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
    const locator = target === null ? null : locate(page, target);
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
      } else if (locator !== null) {
        let stepUntil = clock.now().getTime() + timeout;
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
            (await locator.count()) === 0
          )
            return stopped(n, StoryFailure.NoMatch);
          throw error;
        }
        input.signal.throwIfAborted();
        if (pendingFrame !== null) {
          const started = clock.now().getTime();
          try {
            // This is still the preceding action's result, including any late sensitive text.
            await checkedRoute();
            await pendingFrame();
          } catch (error) {
            input.signal.throwIfAborted();
            return stopped(n - 1, kindOf(error));
          }
          pendingFrame = null;
          // Charge drawing time to the story and preserve the action's remaining time.
          stepUntil = Math.min(until, stepUntil + (clock.now().getTime() - started));
        }
        await checkedRoute();
        const matches = await locator.count();
        if (matches === 0) return stopped(n, StoryFailure.NoMatch);
        if (matches > 1) return stopped(n, StoryFailure.ManyMatched);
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
      await settleStep();
      const landed = await checkedRoute();
      const draw = async () => {
        let box: Box | null = null;
        const drawLeft = until - clock.now().getTime();
        if (drawLeft <= 0) throw new StepFailure(StoryFailure.TimedOut);
        const drawTimeout = Math.min(STEP_TIMEOUT_MS, drawLeft);
        // A step that removed its own target has nothing to outline, and measuring it would wait for it.
        if (locator !== null && step.action !== 'goto' && (await locator.first().isVisible()))
          box = await boxOf(locator, drawTimeout);
        await checkedRoute();
        const window = zoomWindow(box, input.viewport);
        const frame = await drawFrame(
          page,
          { n, of: total, caption: step.caption },
          box,
          window,
          drawTimeout,
        );
        await checkedRoute();
        frames.push(frame);
        return { box, window, caption: step.caption };
      };
      results.push({ step: n, ok: true, landed, why: null });
      if (input.frames) {
        const next = input.steps[index + 1];
        const nextTarget = next === undefined || step.action === 'wait_for' ? null : targetOf(next);
        if (nextTarget !== null && !(await locate(page, nextTarget).first().isVisible())) {
          pendingFrame = async () => {
            // A late control can appear before its data. Settle that new screen before scanning it.
            await settleStep();
            results[index] = { step: n, ok: true, landed: await checkedRoute(), why: null };
            await draw();
          };
        } else last = await draw();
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
  const awaited = end?.action === 'wait_for' ? locate(page, end.target) : null;
  if (awaited !== null || last !== null) {
    try {
      const left = until - clock.now().getTime();
      if (left <= 0) return stopped(total, StoryFailure.TimedOut);
      const timeout = Math.min(STEP_TIMEOUT_MS, left);
      const found = awaited === null ? null : await awaitedBox(page, input, awaited, timeout);
      await checkedRoute();
      // Frames are on: the result frame is the page as it is now, scanned before it is drawn.
      if (last !== null) {
        const result = await drawFrame(
          page,
          { n: null, of: total, caption: last.caption },
          found ?? last.box,
          found === null ? last.window : zoomWindow(found, input.viewport),
          timeout,
        );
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
