import type { ConversationFileDto } from '@10db/contracts';
import { Badge, Code, Collapse, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import type { SentMessage, SentRow } from './sent-message';

// A message that holds picks or a reviewer's notes, drawn under the builder's words as one row each: the
// picture 10db took, the element and the words. The fenced block the agent got is behind a quiet toggle.
// Every word here is the page's or the reviewer's: drawn as text.

export interface SentRowsProps {
  readonly sent: SentMessage;
  readonly files: readonly ConversationFileDto[];
  /** The message exactly as the agent got it. */
  readonly raw: string;
  readonly picture: (file: ConversationFileDto) => ReactNode;
}

/** The picture of each row, by its place: a pick says which, a note's crops go in order when they all fit. */
function pictureOf(
  sent: SentMessage,
  files: readonly ConversationFileDto[],
): (ConversationFileDto | undefined)[] {
  const crops = files.filter((f) => f.name.startsWith('note-'));
  const pointed = sent.rows.filter((r) => r.from !== null && r.element).length;
  let next = 0;
  return sent.rows.map((row) => {
    if (row.picture !== null) return files[row.picture - 1];
    if (row.from === null || !row.element || crops.length !== pointed) return undefined;
    return crops[next++];
  });
}

function Row({
  row,
  file,
  picture,
}: {
  readonly row: SentRow;
  readonly file: ConversationFileDto | undefined;
  readonly picture: SentRowsProps['picture'];
}) {
  return (
    <Group wrap="nowrap" align="flex-start" gap="sm">
      {file === undefined ? null : picture(file)}
      <Stack gap={2} style={{ minWidth: 0, flex: 1 }}>
        <Group gap={6}>
          <Badge size="sm" variant="light" color="gray" style={{ textTransform: 'none' }}>
            {row.title}
          </Badge>
          {row.from === null ? null : (
            <Text size="xs" c="dimmed">
              from {row.from}
            </Text>
          )}
        </Group>
        {row.words === '' ? null : (
          <Text size="sm" c="bright" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {row.words}
          </Text>
        )}
      </Stack>
    </Group>
  );
}

export function SentRows({ sent, files, raw, picture }: SentRowsProps) {
  const [shown, setShown] = useState(false);
  const pictures = pictureOf(sent, files);
  const used = new Set(pictures.flatMap((f) => (f === undefined ? [] : [f.id])));
  // Pictures the rows don't claim (the builder's own) keep the place they had.
  const rest = files.filter((f) => !used.has(f.id));
  return (
    <Stack gap="sm" pt="xs">
      <Stack gap="sm" component="ul" m={0} p={0} style={{ listStyle: 'none' }}>
        {sent.rows.map((row, i) => (
          <li key={`${String(i)}-${row.title}`}>
            <Row row={row} file={pictures[i]} picture={picture} />
          </li>
        ))}
      </Stack>
      {rest.length === 0 ? null : (
        <Group gap="xs" align="flex-start">
          {rest.map((file) => (
            <span key={file.id}>{picture(file)}</span>
          ))}
        </Group>
      )}
      <UnstyledButton
        onClick={() => {
          setShown((s) => !s);
        }}
        aria-expanded={shown}
        style={{ alignSelf: 'flex-start' }}
      >
        <Text size="xs" c="dimmed">
          {shown ? 'Hide what the agent got' : 'Show what the agent got'}
        </Text>
      </UnstyledButton>
      <Collapse expanded={shown}>
        <Code block style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {raw}
        </Code>
      </Collapse>
    </Stack>
  );
}
