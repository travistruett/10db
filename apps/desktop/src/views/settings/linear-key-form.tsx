import { Button, Group, List, PasswordInput, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { ExternalLink } from '../board/pull-request-link';

const KEY_SETTINGS_URL = 'https://linear.app/settings/account/security';

/** Adds or replaces a project's Linear key: the exact boxes to tick in Linear, then the key itself. */
export function LinearKeyForm({
  replacing,
  saving,
  error,
  onSave,
  onCancel,
}: {
  readonly replacing: boolean;
  readonly saving: boolean;
  readonly error: string | null;
  readonly onSave: (apiKey: string) => void;
  readonly onCancel: () => void;
}) {
  const [apiKey, setApiKey] = useState('');
  return (
    <Stack
      component="form"
      gap="sm"
      onSubmit={(event) => {
        event.preventDefault();
        if (apiKey.trim() !== '') onSave(apiKey.trim());
      }}
    >
      <List type="ordered" size="sm" spacing={4}>
        <List.Item>
          Create a personal API key in{' '}
          <ExternalLink url={KEY_SETTINGS_URL} label="Linear’s Security & Access settings" inText />
          .
        </List.Item>
        <List.Item>
          Under Permissions, tick <b>Read</b>, <b>Create and update issues</b> and{' '}
          <b>Create comments</b>. Leave Write and Admin off.
        </List.Item>
        <List.Item>Under Team access, pick this project’s teams.</List.Item>
      </List>
      <Group align="flex-start" gap="xs" wrap="nowrap">
        <PasswordInput
          aria-label="Linear API Key"
          placeholder="lin_api_…"
          autoComplete="off"
          flex={1}
          disabled={saving}
          value={apiKey}
          error={error ?? undefined}
          onChange={(event) => {
            setApiKey(event.currentTarget.value);
          }}
        />
        <Button type="submit" loading={saving} disabled={apiKey.trim() === ''}>
          {replacing ? 'Replace Key' : 'Add Key'}
        </Button>
        <Button variant="default" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
      </Group>
      <Text size="xs" c="dimmed">
        10db uses it to read issues, comment with screenshots and move their status. It stays in
        your Mac’s Keychain.
      </Text>
    </Stack>
  );
}
