import { problemsOf } from './use-topic-form';
import type { BriefField, BriefValues } from './brief-values';

/** The wizard's steps, in order. */
export const TopicStep = { Topic: 0, When: 1, Where: 2, Review: 3 } as const;
export type TopicStep = (typeof TopicStep)[keyof typeof TopicStep];

const ORDER = [TopicStep.Topic, TopicStep.When, TopicStep.Where, TopicStep.Review] as const;

/** The step at a position, held to the first and last. */
export function stepAt(position: number): TopicStep {
  return ORDER[Math.min(Math.max(position, 0), ORDER.length - 1)] ?? TopicStep.Topic;
}

export const STEP_LABELS = ['Topic', 'When', 'Where to look', 'Review'] as const;

/** What each step's header says. */
export const STEP_TITLES = [
  'What to stay on top of',
  'When it runs',
  'Where to look',
  'Review and save',
] as const;

/** The fields that must hold before a step lets the builder on. */
const REQUIRED: Record<TopicStep, readonly BriefField[]> = {
  [TopicStep.Topic]: ['name', 'objective'],
  [TopicStep.When]: ['rhythm'],
  [TopicStep.Where]: [],
  [TopicStep.Review]: [],
};

/** Why a step cannot be left yet, or null when it holds. */
export function stepProblem(step: TopicStep, values: BriefValues): string | null {
  const problems = problemsOf(values);
  for (const field of REQUIRED[step]) {
    const found = problems[field];
    if (found !== undefined) return found;
  }
  return null;
}

/** The furthest step the builder may open: the first whose earlier steps all hold. */
export function reachableStep(values: BriefValues): TopicStep {
  for (const step of [TopicStep.Topic, TopicStep.When, TopicStep.Where] as const)
    if (stepProblem(step, values) !== null) return step;
  return TopicStep.Review;
}
