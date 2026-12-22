import { z } from 'zod';

// Spec ~/Agents/notes/10db/specs/2026-11-30-10db-pictures-that-show-the-change-design.md §4: a lane's
// story of steps on a changed page, rehearsed when reported and replayed as a GIF when the task is done.

const Timestamp = z.iso.datetime();

type ValueOf<T> = T[keyof T];

export const STORY_STEPS_MAX = 12;
export const STORY_CAPTION_MAX = 80;
export const STORY_VALUE_MAX = 200;

/**
 * Why a step or a replay did not show. Rows store these keys, never a sentence, so rewording a
 * sentence later never breaks a stored row.
 */
export const StoryFailure = {
  NoMatch: 'NoMatch',
  ManyMatched: 'ManyMatched',
  TimedOut: 'TimedOut',
  StillLoading: 'StillLoading',
  LandedOff: 'LandedOff',
  Flagged: 'Flagged',
  NotLoaded: 'NotLoaded',
  NotDrawn: 'NotDrawn',
  Stopped: 'Stopped',
  TooBig: 'TooBig',
  NoAfter: 'NoAfter',
  BrowserOff: 'BrowserOff',
  Superseded: 'Superseded',
} as const;
export type StoryFailure = ValueOf<typeof StoryFailure>;

/** The fixed sentence for each failure key, looked up when text is written; never an error message or page text. */
export const STORY_FAILURE_TEXT: Record<StoryFailure, string> = {
  NoMatch: "no element matched the step's target",
  ManyMatched: "more than one element matched the step's target",
  TimedOut: 'the step timed out',
  StillLoading: 'the page was still loading after the last step',
  LandedOff: 'the step landed off the page areas',
  Flagged: 'the outbound scan flagged the step or its page',
  NotLoaded: 'the page did not load',
  NotDrawn: 'a step could not be drawn',
  Stopped: 'the replay was stopped',
  TooBig: "the steps' picture was over 3 MB",
  NoAfter: 'the route had no after picture',
  BrowserOff: 'the browser is not available',
  Superseded: 'a newer story or after replaced it',
};

export const StoryRole = z.enum([
  'button',
  'link',
  'textbox',
  'searchbox',
  'checkbox',
  'radio',
  'combobox',
  'switch',
  'tab',
  'menuitem',
  'option',
  'heading',
  'row',
  'cell',
  'listitem',
  'dialog',
  'spinbutton',
  'slider',
]);

export const StoryKey = z.enum([
  'Enter',
  'Escape',
  'Tab',
  'Space',
  'Backspace',
  'Delete',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);

const targetText = (what: string) => z.string().min(1).max(STORY_VALUE_MAX).describe(what);

/** What a step acts on: by role and accessible name, label, visible text or test id; never a CSS selector. */
export const StoryTarget = z.union([
  z.strictObject({
    role: StoryRole.describe('The ARIA role of the element'),
    name: targetText("The element's accessible name"),
  }),
  z.strictObject({ label: targetText('The text of the form field label') }),
  z.strictObject({ text: targetText('Visible text the element shows') }),
  z.strictObject({ testId: targetText("The element's data-testid") }),
]);
export type StoryTarget = z.infer<typeof StoryTarget>;

const caption = z
  .string()
  .min(1)
  .max(STORY_CAPTION_MAX)
  .describe('What the builder sees this step do, such as "Type a name"; at most 80 characters.');
const target = StoryTarget.describe(
  'The element to act on, by role and accessible name, label, visible text or test id; never a CSS selector.',
);

export const StoryStep = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('click'), target, caption }),
  z.strictObject({
    action: z.literal('fill'),
    target,
    value: z.string().max(STORY_VALUE_MAX).describe('The text to type; at most 200 characters.'),
    caption,
  }),
  z.strictObject({
    action: z.literal('select'),
    target,
    value: z.string().min(1).max(STORY_VALUE_MAX).describe('The option to pick, by its label.'),
    caption,
  }),
  z.strictObject({
    action: z.literal('press'),
    target: StoryTarget.optional().describe('The element to focus first; the page when left out.'),
    key: StoryKey,
    caption,
  }),
  z.strictObject({ action: z.literal('wait_for'), target, caption }),
  z.strictObject({
    action: z.literal('goto'),
    route: z
      .string()
      .min(1)
      .max(512)
      .describe('A path on the app that is a page area, such as /people/42.'),
    caption,
  }),
]);
export type StoryStep = z.infer<typeof StoryStep>;

export const PageStory = z.strictObject({
  route: z
    .string()
    .min(1)
    .max(512)
    .describe('The route the story starts on; also named in routes.'),
  steps: z
    .array(StoryStep)
    .min(1)
    .max(STORY_STEPS_MAX)
    .describe(
      'The steps that reach the screen that changed, a tab or dialog included; the last is a wait_for naming what shows the change.',
    ),
});
export type PageStory = z.infer<typeof PageStory>;

/** One step's result: where it landed (a kept route) or why it failed. */
export const StoryStepResult = z.object({
  step: z.int().min(1),
  ok: z.boolean(),
  landed: z.string().nullable(),
  why: z.enum(StoryFailure).nullable(),
});
export type StoryStepResult = z.infer<typeof StoryStepResult>;

export const RehearsalOutcome = {
  Passed: 'passed',
  Failed: 'failed',
  NotRehearsed: 'not_rehearsed',
} as const;
export type RehearsalOutcome = ValueOf<typeof RehearsalOutcome>;

/** A rehearsal's result, kept with the story it ran (`storyAt` names that story). */
export const StoryRehearsal = z.object({
  storyAt: Timestamp,
  outcome: z.enum(RehearsalOutcome),
  steps: z.array(StoryStepResult),
  why: z.string().nullable(),
  at: Timestamp,
});
export type StoryRehearsal = z.infer<typeof StoryRehearsal>;

export const StoryStatus = {
  ...RehearsalOutcome,
  Queued: 'queued',
  Rehearsing: 'rehearsing',
  Refused: 'refused',
} as const;
export type StoryStatus = ValueOf<typeof StoryStatus>;

/** What `report_pages` answers for one reported story. */
export const StoryAnswer = z.object({
  route: z.string(),
  status: z.enum(StoryStatus),
  steps: z.array(StoryStepResult),
  why: z.string().nullable(),
});
export type StoryAnswer = z.infer<typeof StoryAnswer>;

/** A route's replayed story in a task's verdict: shown as a GIF, or the step that stopped it. */
export const RouteSteps = z.object({
  shown: z.boolean(),
  failedStep: z.int().min(1).nullable(),
  why: z.enum(StoryFailure).nullable(),
});
export type RouteSteps = z.infer<typeof RouteSteps>;

/** What a stored picture file is. */
export const PictureFormat = { Png: 'png', Gif: 'gif' } as const;
export type PictureFormat = ValueOf<typeof PictureFormat>;
