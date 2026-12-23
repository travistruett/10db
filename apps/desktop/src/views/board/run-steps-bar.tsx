import type { WorkstreamStep } from '@10db/contracts';
import { Group } from '@mantine/core';
import classes from './task-card.module.css';

/** How far a run has come: one segment a step, filled up to the one under way. Nothing for a run of one step. */
export function RunSteps({
  steps,
  at,
}: {
  readonly steps: readonly WorkstreamStep[];
  readonly at: number;
}) {
  if (steps.length < 2) return null;
  return (
    <Group
      gap={3}
      wrap="nowrap"
      role="img"
      aria-label={`Step ${String(at + 1)} of ${String(steps.length)}`}
    >
      {steps.map((_, index) => (
        <span
          // A run's steps never move, so the place is the step.
          key={index}
          className={classes['step']}
          {...(index < at ? { 'data-done': true } : index === at ? { 'data-now': true } : {})}
        />
      ))}
    </Group>
  );
}
