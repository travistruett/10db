import {
  AssumptionOutcome,
  type AssumptionDto,
  type AuthoringPrompt,
  type QuestionCategory,
} from '@10db/contracts';

export const OVERRIDE_WINDOW_DAYS = 30;
export const OVERRIDE_MIN_ANSWERED = 5;
export const OVERRIDE_RATE_LINE = 0.2;

const DAY_MS = 24 * 60 * 60 * 1000;

interface Tally {
  readonly category: QuestionCategory;
  readonly topic: string | null;
  answered: number;
  overridden: number;
}

function lineOf(t: Tally): string {
  const category = t.category.charAt(0).toUpperCase() + t.category.slice(1);
  const about = t.topic === null ? '' : ` about ${t.topic}`;
  return `${category} questions${about} went another way than the lane guessed ${String(t.overridden)} of ${String(t.answered)} times in ${String(OVERRIDE_WINDOW_DAYS)} days: say what you want in the task.`;
}

/**
 * The kinds of question (category and topic) whose answers overturned the lane's guess more than
 * the line allows, most overridden first. Only `kept` and `overridden` count as answered.
 */
export function authoringPrompts(rows: readonly AssumptionDto[], now: Date): AuthoringPrompt[] {
  const since = now.getTime() - OVERRIDE_WINDOW_DAYS * DAY_MS;
  const classes = new Map<string, Tally>();
  for (const row of rows) {
    const overridden =
      row.outcome === AssumptionOutcome.Overridden ||
      row.outcome === AssumptionOutcome.OverriddenTold;
    if (row.outcome !== AssumptionOutcome.Kept && !overridden) continue;
    if (row.answeredAt === null || Date.parse(row.answeredAt) < since) continue;
    const key = JSON.stringify([row.category, row.topic]);
    let tally = classes.get(key);
    if (!tally) {
      tally = { category: row.category, topic: row.topic, answered: 0, overridden: 0 };
      classes.set(key, tally);
    }
    tally.answered += 1;
    if (overridden) tally.overridden += 1;
  }
  return [...classes.values()]
    .filter(
      (t) => t.answered >= OVERRIDE_MIN_ANSWERED && t.overridden / t.answered > OVERRIDE_RATE_LINE,
    )
    .sort(
      (a, b) =>
        b.overridden - a.overridden || b.overridden / b.answered - a.overridden / a.answered,
    )
    .map((t) => ({
      category: t.category,
      topic: t.topic,
      overridden: t.overridden,
      answered: t.answered,
      line: lineOf(t),
    }));
}
