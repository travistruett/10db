import { OnboardingRowState, type OnboardingRunDto } from '@10db/contracts';
import { Button, Code, Group, Stack, Text } from '@mantine/core';
import { useOnboardingActions } from '../../daemon/onboarding-queries';
import { CodeSpans } from '../../shell/code-spans';

/** A failed run: the step, a sentence, the masked tail and Set Up Again. */
export function Failure({ run }: { readonly run: OnboardingRunDto }) {
  const actions = useOnboardingActions(run.projectId);
  const { failure } = run;
  if (failure === null) return null;
  const row = run.rows.find(
    (r) => r.step === failure.step && r.state === OnboardingRowState.Failed,
  );
  return (
    <Stack gap="xs" data-onboarding-failure={failure.step}>
      <Text size="sm" c="red" role="alert">
        {row === undefined ? '' : `${row.label}: `}
        <CodeSpans text={failure.sentence} />
      </Text>
      {failure.tail === '' ? null : (
        <Code block fz="xs" aria-label="What it printed">
          {failure.tail}
        </Code>
      )}
      {failure.repairBlocked === null ? null : (
        <Text size="xs" c="dimmed">
          {failure.repairBlocked}
        </Text>
      )}
      <Group gap="sm">
        <Button
          variant="default"
          loading={actions.retry.isPending}
          onClick={() => {
            actions.retry.mutate();
          }}
        >
          Set Up Again
        </Button>
        {actions.retry.error === null ? null : (
          <Text size="xs" c="red" role="alert">
            {actions.retry.error.message}
          </Text>
        )}
      </Group>
    </Stack>
  );
}
