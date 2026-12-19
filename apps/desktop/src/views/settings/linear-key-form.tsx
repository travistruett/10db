import { Button, Group, PasswordInput, Stack, Text } from '@mantine/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ExternalLink } from '../board/pull-request-link';
import { LinearWays } from './linear-ways';

const KEY_SETTINGS_URL = 'https://linear.app/settings/account/security';

/**
 * Takes a project's Linear key. It asks for Write, which is more than today's comments and status moves need, so
 * a key made now still works when 10db creates projects and issues from a plan.
 */
export function LinearKeyForm({
  action,
  saving,
  error,
  onSave,
  onCancel,
  onDisconnect,
  saved,
  comparing,
}: {
  /** The button's words: Connect, or Replace Key. */
  readonly action: string;
  readonly saving: boolean;
  readonly error: string | null;
  readonly onSave: (apiKey: string) => void;
  /** Absent when the project can't go on without a key, so there is nothing to go back to. */
  readonly onCancel: (() => void) | null;
  /** Offered in Cancel's place for a key that stopped working: the way back to the account's sign-in. */
  readonly onDisconnect: () => void;
  /** Keys already saved for other projects, under the field. */
  readonly saved?: ReactNode;
  /** Shows the two ways side by side: for a project that has no key yet, where there is a choice to make. */
  readonly comparing: boolean;
}) {
  const [apiKey, setApiKey] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const opened = onCancel !== null;
  // The builder pressed a button to get here, so the field is ready to paste into. A form that is simply
  // there, for a key that stopped working, takes no focus.
  useEffect(() => {
    if (opened) field.current?.focus();
  }, [opened]);
  return (
    <Stack
      component="form"
      gap="xs"
      mt="xs"
      onSubmit={(event) => {
        event.preventDefault();
        if (apiKey.trim() !== '') onSave(apiKey.trim());
      }}
    >
      <Text size="sm">
        <ExternalLink url={KEY_SETTINGS_URL} label="Create a key in Linear" inText /> with{' '}
        <b>Read</b> and <b>Write</b>, for this project’s teams.
      </Text>
      <Group align="flex-start" gap="xs" wrap="nowrap">
        <PasswordInput
          ref={field}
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
          {action}
        </Button>
        <Button variant="default" disabled={saving} onClick={onCancel ?? onDisconnect}>
          {onCancel === null ? 'Disconnect' : 'Cancel'}
        </Button>
      </Group>
      {saved}
      {comparing ? <LinearWays /> : null}
    </Stack>
  );
}
