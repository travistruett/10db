import { OnboardingState, type ProjectId } from '@10db/contracts';
import { Anchor, Button, CloseButton, Group, Loader, Stack, Text } from '@mantine/core';
import { IconCircleCheckFilled } from '@tabler/icons-react';
import { Link } from '@tanstack/react-router';
import { useEffect } from 'react';
import { showChecklist } from '../../desktop/notify-onboarding';
import { isRunning, useOnboarding, useOnboardingActions } from '../../daemon/onboarding-queries';
import { fromNow, useNow } from '../../shell/relative';
import { SettingsSectionKey } from '../settings/sections';
import { HostNames } from './host-names';
import { elapsedWords } from './elapsed-words';
import { Failure } from './failure';
import { NoApp } from './no-app';
import { Proof } from './proof';
import { Rows } from './rows';

export interface WorkItOutProps {
  readonly projectId: ProjectId;
  /** Where the checklist is drawn; the sentence under the heading follows it. */
  readonly place: 'add_project' | 'workbench' | 'settings';
  /** Told when the builder presses Continue on a new project, so the dialog can close while setup runs on. */
  readonly onBackground?: () => void;
  /** Puts the checklist away; given where it is drawn inline, so the card closes itself. */
  readonly onHide?: () => void;
}

const HEADINGS: Readonly<Record<OnboardingState, string>> = {
  [OnboardingState.Noticing]: 'Setting up the app',
  [OnboardingState.Proving]: 'Setting up the app',
  [OnboardingState.Repairing]: "Fixing the app's setup",
  [OnboardingState.Proved]: 'The app is set up',
  [OnboardingState.Failed]: 'App setup failed',
  [OnboardingState.Committed]: 'The app is set up',
  [OnboardingState.NoApp]: 'No app to work out',
};

/**
 * The checklist for a project's app: what 10db read, each step of proving it in a throwaway copy with its live
 * line, then the proof or why it failed. It never blocks: setup runs on when the checklist closes, and a new
 * project's Continue leaves it to the sidebar, the Inbox and a notification.
 */
export function WorkItOut({ projectId, place, onBackground, onHide }: WorkItOutProps) {
  const run = useOnboarding(projectId);
  const actions = useOnboardingActions(projectId);
  const now = useNow();
  // While this checklist is drawn, the run's end is not also told by a toast.
  useEffect(() => showChecklist(projectId), [projectId]);

  // Every state carries the close, so a checklist drawn over a pass can always be put away.
  const close =
    onHide === undefined ? null : (
      <CloseButton size="sm" ml="auto" aria-label="Hide App Setup" onClick={onHide} />
    );

  if (run.isPending)
    return (
      <Group wrap="nowrap" gap="sm">
        <Loader size="sm" role="status" aria-label="Reading the checklist" />
        {close}
      </Group>
    );
  if (run.isError)
    return (
      <Group wrap="nowrap" align="flex-start" gap="sm">
        <Text size="sm" c="red" role="alert">
          {run.error.message}
        </Text>
        {close}
      </Group>
    );
  const current = run.data;
  if (current === null)
    return (
      <Group wrap="nowrap" align="flex-start" gap="sm" data-place={place}>
        <Stack gap="xs" align="flex-start">
          <Text size="sm" c="dimmed">
            10db hasn't set up this project's app yet.
          </Text>
          <Button
            loading={actions.start.isPending}
            onClick={() => {
              actions.start.mutate(true);
            }}
          >
            Set Up the App
          </Button>
        </Stack>
        {close}
      </Group>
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
          {current.state === OnboardingState.Failed && current.endedAt !== null ? (
            <Text size="sm" c="dimmed">
              {fromNow(current.endedAt, now)}
            </Text>
          ) : null}
        </Group>
        {close}
      </Group>

      {proved ? (
        <Proof run={current} />
      ) : current.state === OnboardingState.NoApp ? (
        <NoApp run={current} />
      ) : (
        <Rows run={current} />
      )}
      {current.runHosts.length === 0 ? null : (
        <Text size="xs" c="dimmed" component="div">
          <HostNames hosts={current.runHosts} />
          {'Allowed for this run.'}
        </Text>
      )}
      {current.dockerTurnedOn ? (
        <Text size="xs" c="dimmed">
          {"Docker is on for this project's copies. Turn it off in "}
          <Anchor
            size="xs"
            renderRoot={(props) => (
              <Link
                {...props}
                to="/settings/$section"
                params={{ section: SettingsSectionKey.NetworkHosts }}
              />
            )}
          >
            Settings
          </Anchor>
          .
        </Text>
      ) : null}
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
      {current.state === OnboardingState.Failed ? (
        // In the new project's modal the task opens behind it, so the modal closes.
        <Failure run={current} onOpened={place === 'add_project' ? onBackground : undefined} />
      ) : null}
      {running ? (
        <Group gap="sm">
          {place === 'add_project' ? (
            <Button
              variant="default"
              loading={actions.background.isPending}
              onClick={() => {
                actions.background.mutate();
                onBackground?.();
              }}
            >
              Continue
            </Button>
          ) : null}
          <Button
            variant="subtle"
            color="gray"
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
            Set Up Again
          </Button>
        </Group>
      ) : null}
    </Stack>
  );
}
