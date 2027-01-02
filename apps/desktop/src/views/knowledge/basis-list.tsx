import type { InterviewEvidence } from '@10db/contracts';
import { Anchor, Collapse, Paper, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { BASIS_LABELS, basisText } from './interview-words';

/** What a question was made from, counted in one line that opens to the words themselves. */
export function BasisList({ basis }: { readonly basis: readonly InterviewEvidence[] }) {
  const [shown, setShown] = useState(false);
  if (basis.length === 0) return null;
  return (
    <Stack gap="xs" align="stretch">
      <Anchor
        component="button"
        type="button"
        size="xs"
        ta="left"
        aria-expanded={shown}
        onClick={() => {
          setShown(!shown);
        }}
      >
        What This Is Based On: {basisText(basis)}
      </Anchor>
      <Collapse expanded={shown}>
        <Paper bg="var(--mantine-color-default)" p="sm">
          <Stack gap="sm">
            {basis.map(({ kind, text }) => (
              <div key={text}>
                <Text size="xs" fw={600}>
                  {BASIS_LABELS[kind]}
                </Text>
                <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
                  {text}
                </Text>
              </div>
            ))}
          </Stack>
        </Paper>
      </Collapse>
    </Stack>
  );
}
