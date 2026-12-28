import { Box, Group, Stack, Text, Title } from '@mantine/core';
import type { ReactNode } from 'react';
import { HelpHint } from './help-hint';
import classes from './section-heading.module.css';

/** The space between a heading's text and its action, wider than Mantine's largest gap. */
const HEADING_GUTTER = 48;

/**
 * The one layout for a title with a dimmed line under it and an action at the right: the text takes the
 * room and wraps, the action keeps its full width and is centered on the text, and a fixed gutter sits
 * between them. Too narrow for both, the action goes under the text.
 */
export function HeadingRow({
  heading,
  line,
  action,
}: {
  readonly heading: ReactNode;
  readonly line?: string | undefined;
  readonly action?: ReactNode;
}) {
  return (
    <Box className={classes['frame']}>
      <Box
        className={classes['row']}
        __vars={{ '--heading-gutter': `${String(HEADING_GUTTER)}px` }}
      >
        <Stack gap={2} className={classes['text']}>
          {heading}
          {line === undefined ? null : (
            <Text size="xs" c="dimmed">
              {line}
            </Text>
          )}
        </Stack>
        {action === undefined ? null : <Box className={classes['action']}>{action}</Box>}
      </Box>
    </Box>
  );
}

/**
 * A section's heading: its title with an optional info button whose card holds the longer explanation, one
 * short dimmed line under it, and the section's one primary action at the right.
 */
export function SectionHeading({
  title,
  line,
  help,
  action,
  id,
  note,
}: {
  readonly title: string;
  /** A dimmed word in the title's own line, such as "on backup". */
  readonly note?: string;
  /** Names a region with this heading (`aria-labelledby`). */
  readonly id?: string;
  /** One short line under the title. */
  readonly line?: string;
  /** The longer explanation, in a card opened from an info button beside the title. */
  readonly help?: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <HeadingRow
      line={line}
      action={action}
      heading={
        <Group gap={4} wrap="nowrap">
          <Title order={4} {...(id === undefined ? {} : { id })}>
            {title}
            {note === undefined ? null : (
              <Text span inherit c="dimmed" fw={400}>
                {` (${note})`}
              </Text>
            )}
          </Title>
          {help === undefined ? null : <HelpHint label={title}>{help}</HelpHint>}
        </Group>
      }
    />
  );
}
