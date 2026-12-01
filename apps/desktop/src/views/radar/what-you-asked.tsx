import { Anchor, Box, Group, Text } from '@mantine/core';
import { useState } from 'react';

const SHOWN_LINES = 2;
const LINK = /^https?:\/\/\S+$/;

/**
 * What a one-off was asked, read-only: the first two lines (mono for a link) with Show All, on bg_0 with
 * a hairline, as code and read-only lines are.
 */
export function WhatYouAsked({ input }: { readonly input: string }) {
  const [all, setAll] = useState(false);
  const text = input.trim();
  const lines = text.split('\n');
  const long = lines.length > SHOWN_LINES;
  return (
    <Box
      component="section"
      aria-label="What you asked"
      p="sm"
      bg="var(--mantine-color-body)"
      style={{
        border: '1px solid var(--mantine-color-default-border)',
        borderRadius: 'var(--mantine-radius-md)',
      }}
    >
      <Text fz={12} fw={600} c="dimmed" mb={4}>
        What you asked
      </Text>
      <Text
        fz={13}
        {...(LINK.test(text) ? { ff: 'monospace' } : {})}
        style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
      >
        {all ? text : lines.slice(0, SHOWN_LINES).join('\n')}
        {long && !all ? '…' : ''}
      </Text>
      {long ? (
        <Group mt={4}>
          <Anchor
            component="button"
            type="button"
            fz={12}
            onClick={() => {
              setAll((now) => !now);
            }}
          >
            {all ? 'Show Less' : 'Show All'}
          </Anchor>
        </Group>
      ) : null}
    </Box>
  );
}
