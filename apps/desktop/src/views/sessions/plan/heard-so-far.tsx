import { List, Stack, Text, UnstyledButton } from '@mantine/core';
import { useRef } from 'react';
import { AttachOverlay, AttachTarget } from '../../../attach';

/**
 * Before the first row the panel has only the files brought in and what has been heard so far; with neither it is a drop zone
 * for the documents, mock-ups and screenshots the agent will read.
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
  const openPicker = useRef<() => void>(null);
  return (
    <Stack gap="sm">
      {heard.length === 0 ? null : (
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            Heard So Far
          </Text>
          <List size="sm" spacing={2} listStyleType="none" withPadding={false}>
            {heard.map((item) => (
              <List.Item key={item}>{item}</List.Item>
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
            {files.map((name) => (
              <List.Item key={name}>{name}</List.Item>
            ))}
          </List>
        </Stack>
      )}
      {heard.length > 0 || files.length > 0 || onFiles === undefined ? null : (
        <AttachTarget
          onFiles={(files) => {
            void onFiles(files);
          }}
          openRef={openPicker}
          inputLabel="Choose files for the plan"
        >
          <UnstyledButton
            w="100%"
            p="lg"
            aria-label="Drop a document, mock-up or screenshot here"
            onClick={() => openPicker.current?.()}
            style={{
              border: '1px dashed var(--mantine-color-dark-4)',
              borderRadius: 'var(--mantine-radius-md)',
              textAlign: 'center',
              position: 'relative',
            }}
          >
            <AttachOverlay>Drop Files to Add</AttachOverlay>
            <Text size="sm" c="dimmed">
              Drop a document, mock-up or screenshot here
            </Text>
          </UnstyledButton>
        </AttachTarget>
      )}
    </Stack>
  );
}
