import { AppStartChoice, type AppAnswer, type AppBudgetAsk } from '@10db/contracts';
import { Button, Group, Stack, Text } from '@mantine/core';

/**
 * What 10db asks when a copy's app does not fit the memory budget: the sentence, and one button for each thing the
 * builder can do. Answering starts the same request again with the choice.
 */
export function AppBudgetAskView({
  ask,
  busy = false,
  onAnswer,
}: {
  readonly ask: AppBudgetAsk;
  readonly busy?: boolean;
  readonly onAnswer: (answer: AppAnswer) => void;
}) {
  return (
    <Stack gap={6} data-testid="app-budget-ask">
      <Text size="xs">{ask.sentence}</Text>
      <Group gap="xs">
        {ask.options.map((option) => (
          <Button
            key={`${option.choice}:${option.label}`}
            size="compact-xs"
            variant={option.choice === AppStartChoice.Cancel ? 'subtle' : 'default'}
            disabled={busy}
            onClick={() => {
              onAnswer({ choice: option.choice, stops: option.stops });
            }}
          >
            {option.label}
          </Button>
        ))}
      </Group>
    </Stack>
  );
}
