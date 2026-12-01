import type { PassViewDto } from '@10db/contracts';
import { Group, Stack, Text } from '@mantine/core';
import { elapsedWords } from './copy-state';
import { PrPhase, type PrState } from './pass-pr-state';
import { PrControl, prName, usePassPr } from './pr-button';
import { StepState, StepsBar, type Step } from './steps-bar';

// A committed page's way out, at the foot of its thread where the builder committed it: committed,
// reviewed, in the pull request, checked, as one steps bar with what to do next under it.

function steps(view: PassViewDto, pr: PrState, now: number): Step[] {
  const running = pr.since === null ? null : (elapsedWords(now - pr.since) ?? '1 s');
  const review: Step = {
    key: 'review',
    label: 'Review',
    ...(pr.phase === PrPhase.Reviewing
      ? { state: StepState.Running, detail: running }
      : pr.phase === PrPhase.Held
        ? { state: StepState.Attention, detail: 'findings' }
        : pr.phase === PrPhase.Opening || pr.phase === PrPhase.Open
          ? { state: StepState.Done }
          : { state: StepState.Todo }),
  };
  const pull: Step = {
    key: 'pr',
    label: 'Pull request',
    ...(pr.phase === PrPhase.Open
      ? { state: StepState.Done, detail: pr.url === null ? null : prName(pr.url) }
      : pr.phase === PrPhase.Opening
        ? { state: StepState.Running, detail: running }
        : { state: StepState.Todo }),
  };
  const gate = view.checks.gate.state;
  const checks: Step = {
    key: 'checks',
    label: 'Checks',
    state:
      pr.phase !== PrPhase.Open || gate === 'not_run'
        ? StepState.Todo
        : gate === 'running'
          ? StepState.Running
          : gate === 'passed'
            ? StepState.Done
            : StepState.Failed,
  };
  return [{ key: 'commit', label: 'Committed', state: StepState.Done }, review, pull, checks];
}

function nextLine(pr: PrState, why: string | null): string {
  switch (pr.phase) {
    case PrPhase.None:
      return why === null ? 'Committed.' : `Committed. ${why.replace(/\.$/, '')}.`;
    case PrPhase.Ready:
      return 'Open PR has the committed pages reviewed first, then opens the pull request.';
    case PrPhase.Reviewing:
      return 'Reviewing the committed pages before the pull request opens.';
    case PrPhase.Held:
      return 'The review found things to look at, above: ask the agent to fix them, or open the pull request anyway.';
    case PrPhase.Opening:
      return 'Pushing the committed pages and opening the pull request.';
    case PrPhase.Open:
      return 'In the pull request, where CI checks it. Each page you commit is pushed to it.';
  }
}

export function PageSteps({ view, now }: { readonly view: PassViewDto; readonly now: number }) {
  const { state, why, lands } = usePassPr(view, now);
  // A pass that lands at its close has no pull request to step to: the foot says how it lands.
  if (lands === 'close')
    return (
      <Text size="sm" c="dimmed" px="md" py="xs">
        {nextLine(state, why)}
      </Text>
    );
  return (
    <Stack gap="xs" px="md" py="xs">
      <StepsBar steps={steps(view, state, now)} label="Where this page's change is" />
      <Group gap="sm" justify="space-between" wrap="wrap">
        <Text size="sm" c="dimmed" style={{ flex: '1 1 240px' }}>
          {nextLine(state, why)}
        </Text>
        <PrControl view={view} now={now} />
      </Group>
    </Stack>
  );
}
