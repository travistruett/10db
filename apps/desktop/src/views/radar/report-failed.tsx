import type { ResearchRunDto } from '@10db/contracts';
import { Group, Stack, Text } from '@mantine/core';
import { IconCircleX } from '@tabler/icons-react';
import { WhatYouAsked } from './what-you-asked';
import { sentence } from './run-words';

/** A run that stopped without filing: what happened and why. Run Again is on the page's actions. */
export function ReportFailed({ run }: { readonly run: ResearchRunDto }) {
  return (
    <Stack gap="lg">
      <WhatYouAsked input={run.input} />
      <Stack gap={4}>
        <Group gap={8} wrap="nowrap" align="flex-start">
          <IconCircleX
            size={18}
            stroke={1.5}
            color="var(--mantine-color-red-filled)"
            style={{ flex: 'none', marginTop: 2 }}
            aria-hidden
          />
          <Text size="sm">
            The run stopped without filing a report. Run Again starts it over with the same
            question.
          </Text>
        </Group>
        {run.error === null ? null : (
          <Text size="xs" c="dimmed" pl={26}>
            {sentence(run.error)}
          </Text>
        )}
      </Stack>
    </Stack>
  );
}
