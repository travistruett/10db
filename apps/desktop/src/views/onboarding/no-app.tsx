import type { OnboardingRunDto } from '@10db/contracts';
import { SettingsSectionKey } from '../settings/sections';
import { Anchor, Group, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';

/** A run that found nothing serving pages: what it read and the one sentence, with where to name a start. */
export function NoApp({ run }: { readonly run: OnboardingRunDto }) {
  const sentence = run.facts.at(-1)?.line ?? '';
  return (
    <Stack gap="xs" data-onboarding-no-app>
      <Text size="sm" c="dimmed">
        {sentence}
      </Text>
      <Group gap="sm">
        <Anchor
          size="sm"
          renderRoot={(props) => (
            <Link
              {...props}
              to="/settings/$section"
              params={{ section: SettingsSectionKey.PagesAndPictures }}
            />
          )}
        >
          Open App Commands
        </Anchor>
      </Group>
    </Stack>
  );
}
