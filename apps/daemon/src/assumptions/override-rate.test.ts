import { AssumptionOutcome, QuestionCategory, type AssumptionDto } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { authoringPrompts } from './override-rate';

const now = new Date('2026-12-05T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

function row(
  outcome: AssumptionOutcome,
  over: { topic?: string | null; daysAgo?: number; category?: QuestionCategory } = {},
): AssumptionDto {
  // Only the fields the rate reads matter; the rest is filler for the row's shape.
  return {
    category: over.category ?? QuestionCategory.Product,
    topic: over.topic ?? null,
    outcome,
    answeredAt: new Date(now.getTime() - (over.daysAgo ?? 1) * DAY).toISOString(),
  } as AssumptionDto;
}

const kept = (o = {}) => row(AssumptionOutcome.Kept, o);
const over = (o = {}) => row(AssumptionOutcome.Overridden, o);

describe('authoringPrompts', () => {
  it('lists a class only with 5 answered and more than 20% overridden, in a 30-day window', () => {
    expect(authoringPrompts([over(), kept(), kept(), kept()], now)).toEqual([]);
    expect(authoringPrompts([over(), kept(), kept(), kept(), kept()], now)).toEqual([]);
    const two = authoringPrompts([over(), over(), kept(), kept(), kept()], now);
    expect(two).toEqual([
      {
        category: 'product',
        topic: null,
        overridden: 2,
        answered: 5,
        line: 'Product questions went another way than the lane guessed 2 of 5 times in 30 days: say what you want in the task.',
      },
    ]);
    // Rows past the window and outcomes that never count are left out.
    const old = [over({ daysAgo: 31 }), over({ daysAgo: 40 })];
    const noise = [
      row(AssumptionOutcome.Answered),
      row(AssumptionOutcome.Unanswered),
      row(AssumptionOutcome.Delivered),
    ];
    expect(authoringPrompts([...old, kept(), kept(), kept(), ...noise], now)).toEqual([]);
    // A null topic and a set topic are separate classes; the more overridden comes first.
    const mixed = [
      over({ topic: 'pricing' }),
      over({ topic: 'pricing' }),
      over({ topic: 'pricing' }),
      kept({ topic: 'pricing' }),
      kept({ topic: 'pricing' }),
      over(),
      over(),
      kept(),
      kept(),
      kept(),
    ];
    const out = authoringPrompts(mixed, now);
    expect(out.map((p) => [p.topic, p.overridden, p.answered])).toEqual([
      ['pricing', 3, 5],
      [null, 2, 5],
    ]);
    expect(out[0]?.line).toContain('Product questions about pricing');
  });
});
