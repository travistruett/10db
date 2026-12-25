import type { OnboardingRunDto } from '@10db/contracts';
import { Anchor, Button, Code, Group, Stack, Text } from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useOnboardingActions } from '../../daemon/onboarding-queries';
import { CodeSpans } from '../../shell/code-spans';
import { stoppedAt } from './stopped-at';

/**
 * A failed run: what stopped it in a few words, the one question it needs decided when it has one, a single
 * action (Allow the refused hosts and set up again, or just Set Up Again), Open as a Task to have it worked on from
 * the Board, and the full account under Details.
 */
export function Failure({
  run,
  onOpened,
}: {
  readonly run: OnboardingRunDto;
  /** Told the Board is showing the task, for a holder that would cover it. */
  readonly onOpened?: (() => void) | undefined;
}) {
  const actions = useOnboardingActions(run.projectId);
  const navigate = useNavigate();
  const [details, setDetails] = useState(false);
  const { failure } = run;
  if (failure === null) return null;
  const hosts = failure.blockedHosts;
  const pending = hosts.length > 0 ? actions.allowHosts : actions.retry;
  // Without a headline the sentence is the only account of what went wrong, so it is said here, not under Details.
  const unnamed = failure.headline === null && failure.sentence !== '';
  const hasDetails = failure.sentence !== '' || failure.tail !== '';
  return (
    <Stack gap="xs" data-onboarding-failure={failure.step}>
      <Text size="sm" fw={500} role="alert">
        {failure.headline ?? stoppedAt(failure.step)}
      </Text>
      {unnamed && !details ? (
        <Text size="sm" c="dimmed" lineClamp={3}>
          <CodeSpans text={failure.sentence} />
        </Text>
      ) : null}
      {failure.decide === null ? null : (
        <Text size="sm" c="dimmed">
          {failure.decide}
        </Text>
      )}
      {failure.repairBlocked === null ? null : (
        <Text size="xs" c="dimmed">
          {failure.repairBlocked}
        </Text>
      )}
      <Group gap="sm">
        <Button
          variant="default"
          loading={pending.isPending}
          onClick={() => {
            if (hosts.length > 0) actions.allowHosts.mutate({ hosts });
            else actions.retry.mutate();
          }}
        >
          {hosts.length > 0
            ? `Allow ${String(hosts.length)} ${hosts.length === 1 ? 'Host' : 'Hosts'} and Set Up Again`
            : 'Set Up Again'}
        </Button>
        {hosts.length === 0 ? null : (
          // A retry without allowing anything stays in reach, whatever the hosts turn out to be.
          <Button
            variant="subtle"
            color="gray"
            loading={actions.retry.isPending}
            onClick={() => {
              actions.retry.mutate();
            }}
          >
            Set Up Again
          </Button>
        )}
        <Button
          variant="subtle"
          color="gray"
          loading={actions.openAsTask.isPending}
          onClick={() => {
            actions.openAsTask.mutate(undefined, {
              onSuccess: ({ taskId }) => {
                // The holder closes first: the first run goes to a bare Board as it does, and the
                // task's address has to be the one that stands.
                onOpened?.();
                void navigate({ to: '/board', search: { task: taskId } });
              },
            });
          }}
        >
          Open as a Task
        </Button>
        {(pending.error ?? actions.retry.error ?? actions.openAsTask.error) === null ? null : (
          <Text size="xs" c="red" role="alert">
            {(pending.error ?? actions.retry.error ?? actions.openAsTask.error)?.message}
          </Text>
        )}
      </Group>
      {hosts.length === 0 ? null : (
        <Text size="xs" c="dimmed" ff="monospace" aria-label="Blocked hosts">
          {hosts.join(' · ')}
        </Text>
      )}
      {hasDetails ? (
        <Stack gap={4}>
          <Anchor
            component="button"
            type="button"
            size="xs"
            aria-expanded={details}
            style={{ alignSelf: 'flex-start' }}
            onClick={() => {
              setDetails(!details);
            }}
          >
            {details ? 'Hide Details' : 'Details'}
          </Anchor>
          {details ? (
            <Stack gap="xs">
              {failure.sentence === '' ? null : (
                <Text size="sm" c="dimmed">
                  <CodeSpans text={failure.sentence} />
                </Text>
              )}
              {failure.tail === '' ? null : (
                <Code block fz="xs" aria-label="What it printed">
                  {failure.tail}
                </Code>
              )}
            </Stack>
          ) : null}
        </Stack>
      ) : null}
    </Stack>
  );
}
