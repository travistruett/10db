import { Box, Group, Progress, Stack, Text, type MantineColor } from '@mantine/core';

// A row of steps, one short bar each, under which each step names itself: done steps filled, the
// running one striped and moving, one held in 10db's queue filled grey and still, what waits on the
// builder yellow, a failure red, the rest empty. The
// Workbench draws a pass's start and a committed page's way to its pull request with it, so both read
// as the same kind of progress.

export const StepState = {
  Done: 'done',
  Running: 'running',
  /** Held in 10db's queue before it can run: not working, and nothing for the builder to do. */
  Waiting: 'waiting',
  /** Waits on the builder. */
  Attention: 'attention',
  Failed: 'failed',
  Todo: 'todo',
} as const;
export type StepState = (typeof StepState)[keyof typeof StepState];

export interface Step {
  readonly key: string;
  readonly label: string;
  readonly state: StepState;
  /** A few words after the label: how long the running step has run, a pull request's number. */
  readonly detail?: string | null;
}

const COLORS: Readonly<Record<StepState, MantineColor>> = {
  [StepState.Done]: 'blue',
  [StepState.Running]: 'blue',
  [StepState.Waiting]: 'gray',
  [StepState.Attention]: 'yellow',
  [StepState.Failed]: 'red',
  [StepState.Todo]: 'gray',
};

export function StepsBar({
  steps,
  label,
}: {
  readonly steps: readonly Step[];
  readonly label: string;
}) {
  const current = steps.find((step) => step.state !== StepState.Done) ?? steps.at(-1);
  return (
    <Stack gap={6} role="group" aria-label={label}>
      <Group gap={4} wrap="nowrap" aria-hidden>
        {steps.map((step) => (
          <Progress
            key={step.key}
            size={6}
            radius="xl"
            style={{ flex: 1 }}
            color={COLORS[step.state]}
            value={step.state === StepState.Todo ? 0 : 100}
            striped={step.state === StepState.Running}
            animated={step.state === StepState.Running}
          />
        ))}
      </Group>
      <Group gap={4} wrap="nowrap" align="flex-start">
        {steps.map((step) => (
          <Box key={step.key} style={{ flex: 1, minWidth: 0 }}>
            <Text
              size="xs"
              c={step === current ? 'var(--mantine-color-bright)' : 'dimmed'}
              fw={step === current ? 600 : 400}
              truncate="end"
              aria-current={step === current ? 'step' : undefined}
            >
              {step.label}
              {step.detail == null || step.detail === '' ? '' : ` · ${step.detail}`}
            </Text>
          </Box>
        ))}
      </Group>
    </Stack>
  );
}
