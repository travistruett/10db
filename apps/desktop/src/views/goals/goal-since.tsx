import type { GoalDigestDto } from '@10db/contracts';
import { Button, Skeleton, Stack, Text, Tooltip } from '@mantine/core';
import { useState } from 'react';
import { BriefRow } from '../board/brief-row';

/** Where the window of changes stands: the daemon's answer to opening the goal. */
export interface OpenedDigest {
  readonly data: GoalDigestDto | undefined;
  readonly error: string | null;
}

/** Agent prose names the sessions it came from; the line keeps the words and the tooltip the ids. */
function withoutSessionIds(text: string): string {
  return text
    .replace(/\s*\(\s*ses_\w+(?:\s*,\s*ses_\w+)*\s*\)/g, '')
    .replace(/\bses_\w+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

interface Line {
  readonly id: string;
  readonly text: string;
  /** The whole of it, for the tooltip. */
  readonly full: string;
}

/** What the agents settled or did differently since the builder last looked, and the earlier ones on request. */
export function SinceRow({ opened }: { readonly opened: OpenedDigest }) {
  const [earlier, setEarlier] = useState(false);
  const { data, error } = opened;
  const label = 'New';
  if (error !== null) return <BriefRow label={label} value={`Couldn't read it: ${error}`} />;
  if (data === undefined)
    return <BriefRow label={label} value={<Skeleton height={12} width="50%" />} />;
  const lines = (of: 'recent' | 'earlier'): Line[] => [
    ...data.deviations[of].map((d) => ({
      id: d.id,
      text: withoutSessionIds(d.summary),
      full: d.summary,
    })),
    ...data.decisions[of].map((d) => ({
      id: d.id,
      text: d.choice,
      full: `${d.question}\n${d.choice}`,
    })),
  ];
  const recent = lines('recent');
  const before = lines('earlier');
  const value =
    recent.length === 0
      ? 'Nothing since you last looked'
      : `${String(recent.length)} since you last looked`;
  if (recent.length + before.length === 0) return <BriefRow label={label} value={value} />;
  return (
    <BriefRow label={label} value={value}>
      <Stack gap={6}>
        {[...recent, ...(earlier ? before : [])].map((line) => (
          <Tooltip key={line.id} label={line.full} multiline maw={420} openDelay={300}>
            <Text size="sm" lineClamp={2}>
              {line.text}
            </Text>
          </Tooltip>
        ))}
        {before.length > 0 ? (
          <Button
            size="compact-xs"
            variant="subtle"
            style={{ alignSelf: 'flex-start' }}
            onClick={() => {
              setEarlier(!earlier);
            }}
          >
            {earlier ? 'Hide Earlier' : 'Show Earlier'}
          </Button>
        ) : null}
      </Stack>
    </BriefRow>
  );
}
