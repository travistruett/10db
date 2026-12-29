<<<<<<< b359acb0b0ec4ef39d02932fe3f76f9031112d92
import type { ContextMakeup, ContextParts, ConversationDto } from '@10db/contracts';
import { Button, Popover, RingProgress, Stack, Text, UnstyledButton } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
||||||| 0f5f445f6
import type { ContextMakeup, ContextParts } from '@10db/contracts';
import { Box, RingProgress, Stack, Text, Tooltip } from '@mantine/core';
=======
import type { ContextMakeup, ContextParts } from '@10db/contracts';
import { Box, RingProgress, Stack, Text, Tooltip } from '@mantine/core';
import classes from './context-ring.module.css';
>>>>>>> b681dacd66d4f90d7394d9ab052ec527d9607136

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

type FreshStartState = NonNullable<ConversationDto['freshStart']>;

/** Why Start Fresh Now can't be pressed again; null while it can. */
const FRESH_START_REASON: Readonly<Record<FreshStartState, string | null>> = {
  available: null,
  waiting: 'Waiting for this turn and its background work to finish',
  writing: 'Writing the note…',
};

export interface ContextFreshStart {
  /** As the conversation says it. */
  readonly state: FreshStartState;
  /** Continues in a fresh session, from a hand-off note the agent writes first. */
  readonly onStart: () => void;
  /** The press is on its way to the daemon. */
  readonly pending: boolean;
}

export interface ContextRingProps {
  /** How full the session's context is, 0 to 100; null before the agent has reported any. */
  readonly percent: number | null;
  /** What it holds; null before the agent's first reading since 10db started. */
  readonly makeup: ContextMakeup | null;
  /** The agent's name, for what it doesn't report. */
  readonly agent: string;
  /** More lines for the card, after what it holds (what the session cost). */
  readonly more?: readonly string[];
  /** Start Fresh Now; absent where there is nothing to hand off. */
  readonly freshStart?: ContextFreshStart;
}

<<<<<<< b359acb0b0ec4ef39d02932fe3f76f9031112d92
/** A very small ring of how much of the session's context is used, which opens a card of what it holds. */
export function ContextRing({ percent, makeup, agent, more = [], freshStart }: ContextRingProps) {
  const [opened, { toggle, close, set }] = useDisclosure(false);
||||||| 0f5f445f6
/** A very small ring of how much of the session's context is used, with what it holds on hover. */
export function ContextRing({ percent, makeup, agent, more = [] }: ContextRingProps) {
=======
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
>>>>>>> b681dacd66d4f90d7394d9ab052ec527d9607136
  if (percent === null) return null;
  const used = Math.min(100, Math.max(0, percent));
<<<<<<< b359acb0b0ec4ef39d02932fe3f76f9031112d92
  const lines = [
    `${String(Math.round(used))}% of the context used`,
    ...makeupLines(makeup, agent),
    ...more,
  ];
  const reason = freshStart === undefined ? null : FRESH_START_REASON[freshStart.state];
||||||| 0f5f445f6
  const lines = [
    `${String(Math.round(used))}% of the context used`,
    ...makeupLines(makeup, agent),
    ...more,
  ];
=======
  const total: Share = { pct: `${String(Math.round(used))}%`, of: 'of the context used' };
  const parts = makeup === null || makeup.parts === null ? [] : partShares(makeup.parts);
  const notes = [...makeupNotes(makeup, agent), ...more];
  const spoken = [...[total, ...parts].map(({ pct, of }) => `${pct} ${of}`), ...notes].join('. ');
>>>>>>> b681dacd66d4f90d7394d9ab052ec527d9607136
  return (
<<<<<<< b359acb0b0ec4ef39d02932fe3f76f9031112d92
    // Opened by a press, so a finger and the keyboard reach it too; the focus goes in, so Esc closes it.
    <Popover
      width={240}
      position="top"
      withArrow
      shadow="md"
      trapFocus
      opened={opened}
      onChange={set}
      hideDetached={false}
    >
      <Popover.Target>
        <UnstyledButton
          aria-label={lines.join('. ')}
          onClick={toggle}
          display="inline-flex"
          // A finger's room around the ring, which takes none in the row.
          p={6}
          m={-6}
        >
          <RingProgress
            size={18}
            thickness={3}
            sections={[{ value: used, color: used >= WARN_AT_PCT ? 'orange' : 'gray' }]}
          />
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap={2} tabIndex={-1} data-autofocus>
          {lines.map((line) => (
            <Text key={line} size="xs">
              {line}
            </Text>
          ))}
||||||| 0f5f445f6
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
=======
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
>>>>>>> b681dacd66d4f90d7394d9ab052ec527d9607136
        </Stack>
<<<<<<< b359acb0b0ec4ef39d02932fe3f76f9031112d92
        {freshStart === undefined ? null : (
          <Stack gap={4} mt="xs">
            <Button
              size="xs"
              variant="default"
              fullWidth
              disabled={reason !== null}
              loading={freshStart.pending}
              onClick={() => {
                close();
                freshStart.onStart();
              }}
            >
              Start Fresh Now
            </Button>
            {reason === null ? null : (
              <Text size="xs" c="dimmed">
                {reason}
              </Text>
            )}
          </Stack>
        )}
      </Popover.Dropdown>
    </Popover>
||||||| 0f5f445f6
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
=======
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
>>>>>>> b681dacd66d4f90d7394d9ab052ec527d9607136
  );
}
