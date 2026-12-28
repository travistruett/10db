import type { ContextMakeup, ContextParts } from '@10db/contracts';
import { Box, RingProgress, Stack, Text, Tooltip } from '@mantine/core';

/** Past this share the ring warns: the next turn of a chat continues in a fresh session. */
const WARN_AT_PCT = 70;

const shareText = (share: number): string =>
  share > 0 && share < 0.5 ? '<1%' : `${String(Math.round(share))}%`;

const partsLine = ({ tools, instructions, conversation }: ContextParts): string =>
  `Tools ${shareText(tools)} · instructions ${shareText(instructions)} · conversation ${shareText(conversation)}`;

/** What the context holds: the split, why there is none, and that the tools all loaded at the start. */
function makeupLines(makeup: ContextMakeup | null, agent: string): string[] {
  if (makeup === null) return ['What it holds shows after the next reply'];
  return [
    makeup.parts === null
      ? `${agent} doesn’t say how much is tools, instructions and conversation`
      : partsLine(makeup.parts),
    ...(makeup.toolsUpFront
      ? ['Connected tools all load when this session starts, not as they’re needed']
      : []),
  ];
}

export interface ContextRingProps {
  /** How full the session's context is, 0 to 100; null before the agent has reported any. */
  readonly percent: number | null;
  /** What it holds; null before the agent's first reading since 10db started. */
  readonly makeup: ContextMakeup | null;
  /** The agent's name, for what it doesn't report. */
  readonly agent: string;
  /** More lines for the tooltip, after what it holds (what the session cost). */
  readonly more?: readonly string[];
}

/** A very small ring of how much of the session's context is used, with what it holds on hover. */
export function ContextRing({ percent, makeup, agent, more = [] }: ContextRingProps) {
  if (percent === null) return null;
  const used = Math.min(100, Math.max(0, percent));
  const lines = [
    `${String(Math.round(used))}% of the context used`,
    ...makeupLines(makeup, agent),
    ...more,
  ];
  return (
    <Tooltip
      multiline
      w={240}
      // A tap or the keyboard opens it too: what it holds is nowhere else, and a phone has no hover.
      events={{ hover: true, focus: true, touch: true }}
      label={
        <Stack gap={2}>
          {lines.map((line) => (
            <Text key={line} size="xs">
              {line}
            </Text>
          ))}
        </Stack>
      }
    >
      <Box
        component="span"
        role="img"
        aria-label={lines.join('. ')}
        tabIndex={0}
        display="inline-flex"
      >
        <RingProgress
          size={18}
          thickness={3}
          sections={[{ value: used, color: used >= WARN_AT_PCT ? 'orange' : 'gray' }]}
        />
      </Box>
    </Tooltip>
  );
}
