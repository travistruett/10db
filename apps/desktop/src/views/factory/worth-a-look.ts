import type { MetricsCardType, MetricsDto, MetricsTask } from '@10db/contracts';

/** The most of each that Metrics names; the figure's own list has the rest. */
const NAMED = 3;

/** A task stands out when it took this many times the usual sessions, and never for fewer than the floor. */
const SESSIONS_OVER_USUAL = 2;
const SESSIONS_FLOOR = 6;

/** A type of card stands out when at least this many were raised and this share of them closed with no answer. */
const CARDS_FLOOR = 5;
const UNANSWERED_SHARE = 0.8;

export interface WorthALook {
  /** The most sessions first. */
  readonly tasks: readonly MetricsTask[];
  /** The most closed unanswered first. */
  readonly cardTypes: readonly MetricsCardType[];
}

/** What stands out in a period: the tasks that took far more sessions than usual, and the cards that never needed the builder. */
export function worthALook(metrics: Pick<MetricsDto, 'now' | 'tasks' | 'cardTypes'>): WorthALook {
  const usual = metrics.now.sessionsPerTask ?? 0;
  const line = Math.max(SESSIONS_FLOOR, usual * SESSIONS_OVER_USUAL);
  return {
    tasks: metrics.tasks.sessions.filter((t) => t.sessions >= line).slice(0, NAMED),
    cardTypes: metrics.cardTypes
      .filter((c) => c.raised >= CARDS_FLOOR && c.closedUnanswered / c.raised >= UNANSWERED_SHARE)
      .toSorted((a, b) => b.closedUnanswered - a.closedUnanswered)
      .slice(0, NAMED),
  };
}
