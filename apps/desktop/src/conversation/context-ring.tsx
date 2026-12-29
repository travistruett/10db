import type { ContextMakeup, ContextParts } from '@10db/contracts';
import { Box, RingProgress, Stack, Text, Tooltip } from '@mantine/core';
import classes from './context-ring.module.css';

/** Past this share the ring warns: the next turn of a chat continues in a fresh session. */
const WARN_AT_PCT = 70;

const shareText = (share: number): string =>
  share > 0 && share < 0.5 ? '<1%' : `${String(Math.round(share))}%`;

/** One share of the context: how much, then of what. */
interface Share {
  readonly pct: string;
  readonly of: string;
}

/** What the context holds, in one order whatever the sizes. */
const partShares = ({ tools, instructions, conversation }: ContextParts): Share[] =>
  [
    { share: tools, of: 'Tools' },
    { share: instructions, of: 'Instructions' },
    { share: conversation, of: 'Conversation' },
  ].map(({ share, of }) => ({ pct: shareText(share), of }));

/** What the shares don't say: why there is no split, and that the tools all loaded at the start. */
function makeupNotes(makeup: ContextMakeup | null, agent: string): string[] {
  if (makeup === null) return ['What it holds shows after the next reply'];
  return [
    ...(makeup.parts === null
      ? [`${agent} doesn’t say how much is tools, instructions and conversation`]
      : []),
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

/** The number and its words, each in its own column so the numbers line up down the card. */
function ShareRow({ share, fw }: { readonly share: Share; readonly fw?: number }) {
  return (
    <>
      <Text size="xs" {...(fw === undefined ? {} : { fw })} className={classes['pct']}>
        {share.pct}
      </Text>
      <Text size="xs" {...(fw === undefined ? {} : { fw })}>
        {share.of}
      </Text>
    </>
  );
}

/** A very small ring of how much of the session's context is used, with what it holds on hover. */
export function ContextRing({ percent, makeup, agent, more = [] }: ContextRingProps) {
  if (percent === null) return null;
  const used = Math.min(100, Math.max(0, percent));
  const total: Share = { pct: `${String(Math.round(used))}%`, of: 'of the context used' };
  const parts = makeup === null || makeup.parts === null ? [] : partShares(makeup.parts);
  const notes = [...makeupNotes(makeup, agent), ...more];
  const spoken = [...[total, ...parts].map(({ pct, of }) => `${pct} ${of}`), ...notes].join('. ');
  return (
    <Tooltip
      multiline
      w={300}
      p="sm"
      // A tap or the keyboard opens it too: what it holds is nowhere else, and a phone has no hover.
      events={{ hover: true, focus: true, touch: true }}
      label={
        <Stack gap="xs">
          <div className={classes['shares']}>
            <ShareRow share={total} fw={600} />
            {parts.map((share) => (
              <ShareRow key={share.of} share={share} />
            ))}
          </div>
          {notes.length > 0 && (
            <Stack gap={4}>
              {notes.map((note) => (
                <Text key={note} size="xs" opacity={0.75}>
                  {note}
                </Text>
              ))}
            </Stack>
          )}
        </Stack>
      }
    >
      <Box component="span" role="img" aria-label={spoken} tabIndex={0} display="inline-flex">
        <RingProgress
          size={18}
          thickness={3}
          sections={[{ value: used, color: used >= WARN_AT_PCT ? 'orange' : 'gray' }]}
        />
      </Box>
    </Tooltip>
  );
}
