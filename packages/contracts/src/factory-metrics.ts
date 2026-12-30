import { z } from 'zod';
import { AcceptanceChecking } from './acceptance';
import { TaskId } from './ids';

/** The periods, in days, Factory's Metrics covers. */
export const METRICS_PERIODS = [7, 14, 30] as const;

const Period = z.literal(METRICS_PERIODS);
export type MetricsPeriod = z.infer<typeof Period>;

/** The period Metrics covers when none is asked for. */
export const DEFAULT_METRICS_PERIOD: MetricsPeriod = 7;

/** The query string of `GET /projects/:projectId/metrics`. */
export const MetricsQuery = z.strictObject({
  days: z.coerce.number().pipe(Period).default(DEFAULT_METRICS_PERIOD),
});
export type MetricsQuery = z.output<typeof MetricsQuery>;

/** The most tasks listed behind one figure. */
export const METRICS_LIST_LIMIT = 50;

/** One period's figures. A task still in a Workbench pass, and a pass's own runs, are in none of them. */
export const MetricsFigures = z.object({
  /** Tasks that became done in the period and are done now. */
  finished: z.int().nonnegative(),
  /** Of `finished`, those a check (a review, QA, the plan's or the acceptance check) sent back at least once. */
  sentBack: z.int().nonnegative(),
  /** The median sessions of the finished tasks that ran at least one; null when none did. */
  sessionsPerTask: z.number().positive().nullable(),
  /** Inbox cards raised in the period, but for a reviewer's feedback and a question answered from a record. */
  cardsRaised: z.int().nonnegative(),
  /** Of `cardsRaised`, those that got a real choice from the builder, or from an agent on their behalf. */
  cardsAnswered: z.int().nonnegative(),
});
export type MetricsFigures = z.infer<typeof MetricsFigures>;

/** A finished task behind a figure. */
export const MetricsTask = z.object({
  taskId: TaskId,
  title: z.string(),
  doneAt: z.string(),
  sessions: z.int().nonnegative(),
  /** Who sent it back and how often, the most often first: a step's role, or `acceptance` or `plan_check`. */
  sentBack: z.array(z.object({ by: z.string(), times: z.int().positive() })),
});
export type MetricsTask = z.infer<typeof MetricsTask>;

/** What became of the cards of one type raised in the period. A card still open is in `raised` only. */
export const MetricsCardType = z.object({
  /**
   * The card's fold-key prefix (the text before its first colon); for a card whose key names no type, a flag's
   * title up to its first colon, and any other kind the kind's name.
   */
  type: z.string().min(1),
  /** The newest card's title, which says what the type is about. */
  example: z.string(),
  raised: z.int().positive(),
  /** Answered with a real choice by the builder, or by an agent on their behalf. */
  answered: z.int().nonnegative(),
  /** Closed with nothing chosen: withdrawn by 10db, expired, or dismissed. */
  closedUnanswered: z.int().nonnegative(),
});
export type MetricsCardType = z.infer<typeof MetricsCardType>;

/**
 * `GET /projects/:projectId/metrics`: a period's figures beside the same figures for the period just before it,
 * and what is behind each.
 */
export const MetricsDto = z.object({
  days: Period,
  now: MetricsFigures,
  before: MetricsFigures,
  /** The finished tasks behind each figure, at most {@link METRICS_LIST_LIMIT} in each list. */
  tasks: z.object({
    /** Newest first. */
    finished: z.array(MetricsTask),
    /** The most sent back first. */
    sentBack: z.array(MetricsTask),
    /** The most sessions first. */
    sessions: z.array(MetricsTask),
  }),
  /** The most raised first. */
  cardTypes: z.array(MetricsCardType),
  /** Whether the acceptance check runs: while it doesn't, nothing is sent back by it. */
  acceptance: AcceptanceChecking,
});
export type MetricsDto = z.infer<typeof MetricsDto>;
