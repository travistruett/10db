import { Button, Code, Group, Text, Tooltip } from '@mantine/core';
import { IconPaperclip } from '@tabler/icons-react';

/**
 * Under a builder message: a chip for each attached file, its `@` mentions as mono chips, and, until the agent has
 * read it, Send Now, which says by being there that the message waits.
 */
export function MentionChips({
  files,
  paths,
  held,
  sendNow,
}: {
  readonly files: readonly { readonly id: string; readonly name: string }[];
  readonly paths: readonly string[];
  /** The session is in the builder's terminal, and the message waits for Hand Back. */
  readonly held: boolean;
  /** Stops the running step so the message is read now: the agent's name, what runs, and the action. */
  readonly sendNow: {
    readonly label: string;
    readonly behind: string | undefined;
    readonly send: () => void;
  } | null;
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
      {held ? (
        <Text size="xs" c="dimmed" pt={4}>
          Held until you hand back
        </Text>
      ) : null}
      {sendNow === null ? null : (
        <Group pt={6}>
          <Tooltip
            multiline
            maw={320}
            openDelay={300}
            position="bottom-start"
            label={`${sendNow.label} reads this when the current step ends. Send Now stops ${sendNow.behind ?? 'the step'} so it reads it right away.`}
          >
            <Button size="compact-xs" variant="default" onClick={sendNow.send}>
              Send Now
            </Button>
          </Tooltip>
        </Group>
      )}
    </>
  );
}
