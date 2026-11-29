import { Alert, Anchor, Stack, Text } from '@mantine/core';
import { IconShieldHalf } from '@tabler/icons-react';

/** What a reviewer's copy can see and reach, in the words the dialog and Review Builds share. */
export function sandboxLines(reviewer: string): readonly string[] {
  return [
    'Anyone with the link can use this copy of your app, signed in as whoever the Sign-In Command names.',
    `It runs sandboxed, without internet or your .env files. Otherwise ${reviewer} can see and change whatever you can in your dev environment, your dev database included.`,
  ];
}

/**
 * The blue Alert that says what a reviewer can see and reach, with Ways to limit this. `reviewer` is the
 * reviewer's name in the Share dialog and "the reviewer" in Settings.
 */
export function SandboxAlert({
  reviewer,
  size = 'xs',
  onWaysToLimit,
}: {
  readonly reviewer: string;
  readonly size?: 'xs' | 'sm';
  readonly onWaysToLimit: () => void;
}) {
  return (
    <Alert
      variant="light"
      color="blue"
      p="sm"
      icon={<IconShieldHalf size={18} />}
      title="What the reviewer can see and reach"
    >
      <Stack gap={6}>
        {sandboxLines(reviewer).map((line) => (
          <Text key={line} size={size}>
            {line}
          </Text>
        ))}
        <Anchor component="button" type="button" size={size} ta="left" onClick={onWaysToLimit}>
          Ways to limit this
        </Anchor>
      </Stack>
    </Alert>
  );
}
