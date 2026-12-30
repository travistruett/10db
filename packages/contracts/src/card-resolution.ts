import { z } from 'zod';
import {
  BatchId,
  DecisionId,
  PrincipleId,
  ProjectId,
  ProposalId,
  ResearchRunId,
  TaskId,
  WorkstreamId,
} from './ids';

/**
 * The `detail` key of a flag that reports a failed action. It says what makes the card stale, so 10db
 * can close it when the action succeeds later.
 */
export const CARD_RESOLVES_WHEN = 'resolvesWhen';

export const CardResolvesWhen = z.discriminatedUnion('event', [
  /** A refused start: stale once every one of these tasks has started. */
  z.object({ event: z.literal('tasks_started'), taskIds: z.array(TaskId).min(1) }),
  /** A batch that did not ship: stale once the batch ships. */
  z.object({ event: z.literal('batch_shipped'), batchId: BatchId }),
  /** A refusal that offers to trust a checkout: stale once the checkout is trusted. */
  z.object({ event: z.literal('checkout_trusted'), repo: z.string().startsWith('/') }),
  /**
   * A failed self-update: stale once an app at or past `commit` runs. `commit` is the build the failed
   * install was for, so a start can compare it with the commit it runs.
   */
  z.object({ event: z.literal('update_installed'), commit: z.string().min(1) }),
  /**
   * A failed run's card: stale once its batch is over (its pull request merged, or the batch was closed
   * or abandoned), since nothing the card offers can still change the outcome.
   */
  z.object({ event: z.literal('batch_over'), batchId: BatchId }),
  /** A batch that waits on, or failed over, the wrong checkout branch: stale once the checkout is on the batch's branch. */
  z.object({ event: z.literal('branch_ready'), batchId: BatchId }),
  /** A Stuck card: stale once the stall sweep no longer finds the stall `key` names. */
  z.object({ event: z.literal('stall_cleared'), key: z.string().min(1) }),
  /**
   * A repo MCP config card: stale once the config's content hash differs from `hash`, the one the card
   * was raised on.
   */
  z.object({
    event: z.literal('mcp_config_changed'),
    projectId: ProjectId,
    hash: z.string().min(1),
  }),
  /**
   * A card about migrations a landing brought in, or a migrate that failed or has no command: stale once the
   * project's Migrate Command has run cleanly after it, since the command applies everything pending.
   */
  z.object({ event: z.literal('migrate_ran'), projectId: ProjectId }),
]);
export type CardResolvesWhen = z.infer<typeof CardResolvesWhen>;

/**
 * The `detail` key of a card that closes when its condition clears and not when the builder answers it
 * (`closesWhen` is `by: 'event'`). Such a card is never dismissed: the Inbox offers no Dismiss and the
 * daemon refuses one, so nothing can be dismissed and come back.
 */
export const CARD_CLOSES_ITSELF = 'closesItself';

/**
 * The `detail` key of a card that names a place in the app or on disk where its fix is made: the
 * Inbox draws a link to it beside the card's answers.
 */
export const CARD_OPENS = 'opens';

/**
 * The one System Settings pane a card may send the builder to outside the app, Privacy & Security ›
 * Developer Tools. The desktop opener's scope holds exactly this address, so no other card text opens one.
 */
export const DEVELOPER_TOOLS_SETTINGS_URL =
  'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_DevTools';

/** Privacy & Security › Microphone, where the builder allows 10db Dictation; the opener's scope holds it too. */
export const MICROPHONE_SETTINGS_URL =
  'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Microphone';

export const CardOpens = z.discriminatedUnion('to', [
  /** A pane of macOS System Settings, by its key; the app maps each key to its one address. */
  z.object({
    to: z.literal('macos_settings'),
    pane: z.literal('developer-tools'),
    label: z.string().min(1),
  }),
  /** A Settings section, by its key. */
  z.object({ to: z.literal('settings'), section: z.string().min(1), label: z.string().min(1) }),
  /** A file or folder on this Mac. */
  z.object({ to: z.literal('path'), path: z.string().startsWith('/'), label: z.string().min(1) }),
  /** A project's Work It Out checklist on the Workbench start page: the proof, or the failing step. */
  z.object({ to: z.literal('onboarding'), projectId: ProjectId, label: z.string().min(1) }),
  /** A Radar report, by its run, with what it holds to act on and to try ("1 to act on") beside the link. */
  z.object({
    to: z.literal('radar_report'),
    runId: ResearchRunId,
    label: z.string().min(1),
    counts: z.string().min(1).optional(),
  }),
]);
export type CardOpens = z.infer<typeof CardOpens>;

/**
 * The `detail` key of a card that lost a lane's target when that lane was cancelled while other lanes
 * stayed on it: the cancelled workstream ids, so the card still says every lane it was about.
 */
export const CARD_RELEASED_WORKSTREAMS = 'releasedWorkstreams';

export const ReleasedWorkstreams = z.array(WorkstreamId).min(1);
export type ReleasedWorkstreams = z.infer<typeof ReleasedWorkstreams>;

/**
 * The answer choices that dismiss a card instead of choosing: the Inbox's Dismiss button sends the
 * first, and a card that offers a Dismiss option beside real ones sends the second.
 */
export const DISMISS_CHOICES: readonly string[] = ['dismissed', 'Dismiss'];

/** The `detail` key 10db writes on a card it closed because its cause was gone. */
export const CARD_RESOLUTION = 'resolution';

export const CardResolution = z.object({
  by: z.literal('10db'),
  reason: z.string().min(1),
});
export type CardResolution = z.infer<typeof CardResolution>;

/**
 * The `detail` key of a question card 10db answered with the builder's answer to the same question: the
 * decision it came from. Such a card was never open and asked nothing of anyone.
 */
export const CARD_ANSWERED_FROM = 'answeredFrom';

export const AnsweredFrom = z.object({ decisionId: DecisionId });
export type AnsweredFrom = z.infer<typeof AnsweredFrom>;

/**
 * The `detail` key of a failed-run card: the calls 10db skipped in the run (an array of strings), which the
 * card folds behind a link instead of listing in its body.
 */
export const SKIPPED_CALLS_DETAIL = 'skippedCalls';

/**
 * The `detail` key of a card that shows a guardrail file's change: the text of its diff, cut to a line cap
 * (`cut` says it was), or why there is none to show.
 */
export const GUARDRAIL_DIFF_DETAIL = 'guardrailDiff';

export const GuardrailDiffDetail = z.discriminatedUnion('shown', [
  /** A diff against the committed file, or the whole text of a file that is not committed. */
  z.object({
    shown: z.literal('text'),
    text: z.string(),
    cut: z.boolean(),
    lines: z.number().int().nonnegative(),
    isNew: z.boolean(),
  }),
  /** A file git or 10db can't show as text (binary, a link, too big). */
  z.object({ shown: z.literal('none'), reason: z.string() }),
]);
export type GuardrailDiffDetail = z.infer<typeof GuardrailDiffDetail>;

/**
 * The `detail` key of a question card whose answer's note stated a standing rule (it said "always" or
 * "never"): the principle proposals that answer made, so the resolved card can say so and link to them.
 */
export const CARD_PROPOSED_PRINCIPLES = 'proposedPrinciples';

export const ProposedPrinciples = z
  .array(z.object({ proposalId: ProposalId, principleId: PrincipleId }))
  .min(1);
export type ProposedPrinciples = z.infer<typeof ProposedPrinciples>;
