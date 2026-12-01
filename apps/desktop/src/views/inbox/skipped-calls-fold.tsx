import { SKIPPED_CALLS_DETAIL, type InboxItemDto } from '@10db/contracts';
import { Anchor, Collapse, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { z } from 'zod';

const SkippedCalls = z.array(z.string()).min(1);

/** The calls 10db skipped in a failed run (`detail.skippedCalls`), or an empty list when the card has none. */
export function skippedCallsOf(item: InboxItemDto): readonly string[] {
  return SkippedCalls.safeParse(item.detail?.[SKIPPED_CALLS_DETAIL]).data ?? [];
}

/** A failed-run card's skipped calls, folded behind a link so they don't fill the card. */
export function SkippedCallsFold({ calls }: { readonly calls: readonly string[] }) {
  const [open, setOpen] = useState(false);
  const noun = calls.length === 1 ? 'call' : 'calls';
  return (
    <Stack gap="xs">
      <Anchor
        component="button"
        type="button"
        size="sm"
        onClick={() => {
          setOpen((was) => !was);
        }}
      >
        {open
          ? `Hide the ${noun} 10db skipped`
          : `Show the ${String(calls.length)} ${noun} 10db skipped`}
      </Anchor>
      <Collapse expanded={open}>
        <Stack gap={4}>
          {calls.map((call, index) => (
            <Text
              key={`${String(index)}:${call}`}
              size="sm"
              ff="monospace"
              style={{ overflowWrap: 'anywhere' }}
            >
              {call}
            </Text>
          ))}
        </Stack>
      </Collapse>
    </Stack>
  );
}
