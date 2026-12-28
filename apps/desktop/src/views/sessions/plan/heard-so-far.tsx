import { List, Stack, Text, UnstyledButton } from '@mantine/core';
import { useRef } from 'react';
import { useFrameSlots } from '../../../shell/frame-slots';

/**
 * Before the first row the panel has only the files brought in and what has been heard so far; with neither it
 * offers to pick documents, mock-ups or screenshots for the agent to read (a drop anywhere on the tab does the
 * same).
 */
export function HeardSoFar({
  heard,
  files = [],
  onFiles,
}: {
  readonly heard: readonly string[];
  /** The documents brought into the session so far. */
  readonly files?: readonly string[];
  readonly onFiles?: (files: File[]) => Promise<void> | void;
}) {
  // Nothing can be dropped on a phone; the box is a button there as here.
  const { listFirst } = useFrameSlots();
  const picker = useRef<HTMLInputElement>(null);
  return (
    <Stack gap="sm">
      {heard.length === 0 ? null : (
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            Heard So Far
          </Text>
          <List size="sm" spacing={2} listStyleType="none" withPadding={false}>
            {heard.map((item, index) => (
              <List.Item key={`${String(index)}-${item}`}>{item}</List.Item>
            ))}
          </List>
        </Stack>
      )}
      {files.length === 0 ? null : (
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            Files
          </Text>
          <List size="sm" spacing={2} listStyleType="none" withPadding={false}>
            {files.map((name, index) => (
              <List.Item key={`${String(index)}-${name}`}>{name}</List.Item>
            ))}
          </List>
        </Stack>
      )}
      {heard.length > 0 || files.length > 0 || onFiles === undefined ? null : (
        <>
          <UnstyledButton
            w="100%"
            p="lg"
            onClick={() => picker.current?.click()}
            style={{
              border: '1px dashed var(--mantine-color-dark-4)',
              borderRadius: 'var(--mantine-radius-md)',
              textAlign: 'center',
            }}
          >
            <Text size="sm" c="dimmed">
              {listFirst
                ? 'Add a document, mock-up or screenshot'
                : 'Drop a document, mock-up or screenshot here'}
            </Text>
          </UnstyledButton>
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            aria-label="Choose files for the plan"
            onChange={(event) => {
              const picked = [...(event.currentTarget.files ?? [])];
              event.currentTarget.value = '';
              if (picked.length > 0) void onFiles(picked);
            }}
          />
        </>
      )}
    </Stack>
  );
}
