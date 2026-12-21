import type { InboxItemDto } from '@10db/contracts';
import { Code, Stack, Text } from '@mantine/core';
import { z } from 'zod';
import { APPROVED_TEXT } from './code-surface';

/** The detail keys of a card that draws what an answer approves as one block (`inbox/call-rows.ts`). */
const BlockRows = z.array(z.object({ text: z.string(), note: z.string().nullable() })).min(1);

function line(item: InboxItemDto, key: string): string | null {
  const value = item.detail?.[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

/** The block's rows when the card has them. */
export function blockRowsOf(item: InboxItemDto): z.infer<typeof BlockRows> | null {
  const rows = BlockRows.safeParse(item.detail?.['blockRows']);
  return rows.success ? rows.data : null;
}

const PROSE = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } as const;

/**
 * What the answers approve, whole and wrapped, never cut. Each call or host has a block of its own, so a long or
 * many-lined one never reads as two, nor two as one. The reason they share is said once above them; a row with a
 * reason of its own has it dimmed under it. Card text is untrusted, so everything here is text.
 */
export function CallBlock({ item }: { readonly item: InboxItemDto }) {
  const rows = blockRowsOf(item);
  if (rows === null) return null;
  const head = line(item, 'blockHead');
  const note = line(item, 'blockNote');
  const tail = line(item, 'blockTail');
  return (
    <Stack gap="xs" data-testid="call-block">
      {head === null ? null : (
        <Text size="sm" style={PROSE}>
          {head}
        </Text>
      )}
      {note === null ? null : (
        <Text size="sm" c="dimmed">
          {note}
        </Text>
      )}
      <Stack gap={6}>
        {rows.map((row, index) => (
          <Stack key={`${String(index)}:${row.text}`} gap={2}>
            <Code block style={APPROVED_TEXT}>
              {row.text}
            </Code>
            {row.note === null ? null : (
              <Text size="xs" c="dimmed">
                {row.note}
              </Text>
            )}
          </Stack>
        ))}
      </Stack>
      {tail === null ? null : (
        <Text size="sm" style={PROSE}>
          {tail}
        </Text>
      )}
    </Stack>
  );
}
