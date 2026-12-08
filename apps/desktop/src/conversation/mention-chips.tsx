import { Code, Group, Text } from '@mantine/core';
import { IconPaperclip } from '@tabler/icons-react';

/**
 * Under a builder message: a chip for each attached file, its `@` mentions as mono chips, and the line
 * saying the agent has not read it yet.
 */
export function MentionChips({
  files,
  paths,
  waiting,
}: {
  readonly files: readonly { readonly id: string; readonly name: string }[];
  readonly paths: readonly string[];
  readonly waiting: string | null;
}) {
  return (
    <>
      {files.length === 0 ? null : (
        <Group component="ul" aria-label="Attached files" gap="xs" m={0} p={0} pt={6}>
          {files.map((file) => (
            <Group key={file.id} component="li" gap={4} wrap="nowrap" style={{ listStyle: 'none' }}>
              <IconPaperclip size={12} stroke={1.5} style={{ flexShrink: 0 }} aria-hidden />
              <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
                {file.name}
              </Text>
            </Group>
          ))}
        </Group>
      )}
      {paths.length === 0 ? null : (
        <Group gap={4} pt={6} aria-label="Mentioned files">
          {paths.map((path) => (
            // A long path wraps rather than scrolls, so the chip never becomes a scroll box.
            <Code key={path} style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
              {path}
            </Code>
          ))}
        </Group>
      )}
      {waiting === null ? null : (
        <Text size="xs" c="dimmed" pt={4}>
          {waiting}
        </Text>
      )}
    </>
  );
}
