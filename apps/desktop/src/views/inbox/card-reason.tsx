import { CARD_CONSEQUENCE_DETAIL, CARD_WHY_DETAIL, type InboxItemDto } from '@10db/contracts';
import { Group, Stack, Text } from '@mantine/core';
import { IconShieldHalf } from '@tabler/icons-react';
import type { ReactNode } from 'react';

/** A card's detail value as a line of text, or null when it has none. */
export function detailLine(item: InboxItemDto, key: string): string | null {
  const value = item.detail?.[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

/** Whether the card carries 10db's line on what allowing means. */
export function hasConsequence(item: InboxItemDto): boolean {
  return detailLine(item, CARD_CONSEQUENCE_DETAIL) !== null;
}

/** Whether the card's body is said as two rows: what the agent says it is for, and what 10db says it means. */
export function hasReasonRows(item: InboxItemDto): boolean {
  return (
    detailLine(item, CARD_WHY_DETAIL) !== null || detailLine(item, CARD_CONSEQUENCE_DETAIL) !== null
  );
}

/**
 * The agent's reason (a "Why" row, in the text's own colour) apart from 10db's line (a dim row with a shield),
 * so the agent's words never read as 10db's. Both are text, never markup.
 */
export function CardReasonRows({
  item,
  part = 'both',
}: {
  readonly item: InboxItemDto;
  /** Which row to draw: a card that folds 10db's line under Details draws the agent's apart from it. */
  readonly part?: 'both' | 'why' | 'consequence';
}): ReactNode {
  const why = part === 'consequence' ? null : detailLine(item, CARD_WHY_DETAIL);
  const consequence = part === 'why' ? null : detailLine(item, CARD_CONSEQUENCE_DETAIL);
  if (why === null && consequence === null) return null;
  return (
    <Stack gap={6}>
      {why === null ? null : (
        <Group gap="xs" wrap="nowrap" align="flex-start">
          <Text size="xs" c="dimmed" w={28} style={{ flex: 'none' }}>
            Why
          </Text>
          <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
            {why}
          </Text>
        </Group>
      )}
      {consequence === null ? null : (
        <Group gap="xs" wrap="nowrap" align="flex-start">
          <IconShieldHalf
            size={14}
            stroke={1.5}
            color="var(--mantine-color-dimmed)"
            aria-hidden="true"
            style={{ flex: 'none', marginTop: 2, marginInline: 7 }}
          />
          <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
            {consequence}
          </Text>
        </Group>
      )}
    </Stack>
  );
}
