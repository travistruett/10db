import type { JudgeReplayResultDto } from '@10db/contracts';
import { paretoFrontier } from './pareto';

/** What a replayed model's agreement is plotted against. */
export const ReplayAxis = { Cost: 'cost', Time: 'time' } as const;
export type ReplayAxis = (typeof ReplayAxis)[keyof typeof ReplayAxis];

const share = (result: JudgeReplayResultDto): number =>
  result.scored === 0 ? -1 : result.agreed / result.scored;

/** Best agreement first, the cheaper of two equals ahead; a model with no score last. */
export function byAgreement(results: readonly JudgeReplayResultDto[]): JudgeReplayResultDto[] {
  return [...results].sort(
    (a, b) =>
      share(b) - share(a) ||
      (a.costPerMillionUsd ?? Infinity) - (b.costPerMillionUsd ?? Infinity) ||
      a.name.localeCompare(b.name),
  );
}

/** One scored model on the chart. */
export interface ReplayPoint {
  readonly id: string;
  readonly name: string;
  /** Dollars per million decisions, or seconds per decision. */
  readonly value: number;
  /** A free model has no place on a log axis, so it is drawn at `x`, not at its cost. */
  readonly x: number;
  /** The share of its scored answers that agreed, as a percentage. */
  readonly agreement: number;
  readonly scored: number;
  readonly agreed: number;
}

/** Where a free model sits when no model charges anything. */
const FREE_X_WITHOUT_PAID = 0.01;

/**
 * The scored models of one decision, placed by their agreement and the axis asked for. A model with no score, or no
 * number for the axis, is left out and counted. `frontier` is those no other beats on both, cheapest first.
 */
export function replaySeries(
  results: readonly JudgeReplayResultDto[],
  axis: ReplayAxis,
): {
  readonly points: readonly ReplayPoint[];
  readonly omitted: number;
  readonly freeX: number | null;
  readonly frontier: readonly ReplayPoint[];
} {
  const placed = results.flatMap((result) => {
    const value = axis === ReplayAxis.Cost ? result.costPerMillionUsd : result.secondsPerDecision;
    // A free call is a cost of zero; a time of zero is no time at all.
    if (result.scored === 0 || value === null || (axis === ReplayAxis.Time && value <= 0))
      return [];
    return [{ result, value }];
  });
  const paid = placed.map((p) => p.value).filter((value) => value > 0);
  const anyFree = placed.some((p) => p.value === 0);
  const freeX = anyFree ? (paid.length === 0 ? FREE_X_WITHOUT_PAID : Math.min(...paid) / 4) : null;
  const points = placed.map(({ result, value }): ReplayPoint => ({
    id: result.model,
    name: result.name,
    value,
    x: value === 0 && freeX !== null ? freeX : value,
    agreement: (result.agreed / result.scored) * 100,
    scored: result.scored,
    agreed: result.agreed,
  }));
  const frontier = paretoFrontier(
    points.map((point) => ({
      model: point.id,
      effort: '',
      cost: point.x,
      intelligence: point.agreement,
      point,
    })),
  ).map((found) => found.point);
  return { points, omitted: results.length - placed.length, freeX, frontier };
}
