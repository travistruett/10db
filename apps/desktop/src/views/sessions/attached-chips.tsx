import { CloseButton, Group, Text } from '@mantine/core';
import { IconPaperclip } from '@tabler/icons-react';

/** The files waiting to go with the next message, each with a way to leave it out. */
export function AttachedChips<T extends { readonly id: string; readonly name: string }>({
  files,
  onDetach,
}: {
  readonly files: readonly T[];
  readonly onDetach: (file: T) => void;
}) {
  if (files.length === 0) return null;
  return (
    <Group component="ul" aria-label="Files to send" gap="xs" m={0} p={0} px="md" pt={4}>
      {files.map((file) => (
        <Group key={file.id} component="li" gap={4} wrap="nowrap" style={{ listStyle: 'none' }}>
          <IconPaperclip size={12} stroke={1.5} />
          <Text size="xs" c="dimmed">
            {file.name}
          </Text>
          <CloseButton
            size="xs"
            aria-label={`Leave out ${file.name}`}
            onClick={() => {
              onDetach(file);
            }}
          />
        </Group>
      ))}
    </Group>
  );
}
