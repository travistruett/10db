import { OnboardingState, type ProjectId } from '@10db/contracts';
import { Button, CloseButton, Group, Loader, Stack, Text } from '@mantine/core';
import { IconCircleCheckFilled } from '@tabler/icons-react';
import { useEffect } from 'react';
import { showChecklist } from '../../desktop/notify-onboarding';
import { isRunning, useOnboarding, useOnboardingActions } from '../../daemon/onboarding-queries';
import { elapsedWords } from './elapsed-words';
import { Failure } from './failure';
import { NoApp } from './no-app';
import { Proof } from './proof';
import { Rows } from './rows';

export interface WorkItOutProps {
  readonly projectId: ProjectId;
  /** Where the checklist is drawn; the sentence under the heading follows it. */
  readonly place: 'add_project' | 'workbench' | 'settings';
  /** Told when the builder presses Keep Going in the Background, so a dialog can close. */
  readonly onBackground?: () => void;
  /** Puts the checklist away; given where it is drawn inline, so the card closes itself. */
  readonly onHide?: () => void;
}

const HEADINGS: Readonly<Record<OnboardingState, string>> = {
  [OnboardingState.Noticing]: 'Working out the app',
  [OnboardingState.Proving]: 'Working out the app',
  [OnboardingState.Repairing]: "Fixing the app's setup",
  [OnboardingState.Proved]: 'The app works in a copy',
  [OnboardingState.Failed]: "Couldn't work out the app",
  [OnboardingState.Committed]: 'The app is worked out',
  [OnboardingState.NoApp]: 'No app to work out',
};

/**
 * The checklist for a project's app: what 10db read, each step of proving it in a throwaway copy with its live
 * line, then the proof or why it failed. It never blocks: Keep Going in the Background leaves the run to the
 * sidebar, the Inbox and a notification.
 */
export function WorkItOut({ projectId, place, onBackground, onHide }: WorkItOutProps) {
  const run = useOnboarding(projectId);
  const actions = useOnboardingActions(projectId);
  // While this checklist is drawn, the run's end is not also told by a toast.
  useEffect(() => showChecklist(projectId), [projectId]);

  if (run.isPending) return <Loader size="sm" aria-label="Reading the checklist" />;
  if (run.isError)
    return (
      <Text size="sm" c="red" role="alert">
        {run.error.message}
      </Text>
    );
  const current = run.data;
  if (current === null)
    return (
      <Stack gap="xs" align="flex-start" data-place={place}>
        <Text size="sm" c="dimmed">
          10db hasn't worked out this project's app yet.
        </Text>
        <Button
          loading={actions.start.isPending}
          onClick={() => {
            actions.start.mutate(true);
          }}
        >
          Work It Out
        </Button>
      </Stack>
    );
  const running = isRunning(current.state);
  const ask = current.wait?.ask ?? null;
  const proved =
    current.state === OnboardingState.Proved || current.state === OnboardingState.Committed;
  return (
    <Stack gap="md" data-place={place} data-onboarding-state={current.state}>
      <Group justify="space-between" align="center" wrap="nowrap" gap="sm">
        <Group gap="xs" align="center" wrap="nowrap" style={{ minWidth: 0 }}>
          {proved ? (
            <IconCircleCheckFilled
              size={20}
              color="var(--mantine-color-green-6)"
              style={{ flexShrink: 0 }}
              aria-hidden
            />
          ) : null}
          <Text fw={600} component="h3" m={0} size="md">
            {HEADINGS[current.state]}
          </Text>
          {proved && current.proof !== null ? (
            <Text size="sm" c="dimmed">
              {`Proved in ${elapsedWords(current.proof.elapsedMs)}`}
            </Text>
          ) : null}
        </Group>
        {onHide === undefined ? null : (
          <CloseButton size="sm" aria-label="Hide Checklist" onClick={onHide} />
        )}
      </Group>
      {running ? (
        <Text size="sm" c="dimmed">
          You can close this. 10db keeps going and shows the result on the project.
        </Text>
      ) : null}
      {proved ? (
        <Proof run={current} />
      ) : current.state === OnboardingState.NoApp ? (
        <NoApp run={current} />
      ) : (
        <Rows run={current} />
      )}
      {current.wait === null ? null : (
        <Stack gap={6} data-onboarding-wait>
          <Text size="sm">{current.wait.sentence}</Text>
          {ask === null ? null : (
            <Group gap="xs">
              {ask.options.flatMap((option) =>
                option.stops !== null
                  ? [
                      <Button
                        key={option.label}
                        size="compact-xs"
                        variant="default"
                        loading={actions.speedUp.isPending}
                        onClick={() => {
                          if (option.stops !== null) actions.speedUp.mutate(option.stops);
                        }}
                      >
                        {option.label}
                      </Button>,
                    ]
                  : [],
              )}
            </Group>
          )}
        </Stack>
      )}
      {current.state === OnboardingState.Failed ? <Failure run={current} /> : null}
      {running ? (
        <Group gap="sm">
          <Button
            variant="default"
            loading={actions.background.isPending}
            onClick={() => {
              actions.background.mutate();
              onBackground?.();
            }}
          >
            Keep Going in the Background
          </Button>
          <Button
            variant="subtle"
            color="red"
            loading={actions.stop.isPending}
            onClick={() => {
              actions.stop.mutate();
            }}
          >
            Stop
          </Button>
        </Group>
      ) : null}
      {current.state === OnboardingState.Committed || current.state === OnboardingState.NoApp ? (
        <Group>
          <Button
            variant="default"
            size="xs"
            loading={actions.start.isPending}
            onClick={() => {
              actions.start.mutate(false);
            }}
          >
            Work It Out Again
          </Button>
        </Group>
      ) : null}
    </Stack>
  );
}
