import type { ConversationDto, ResearchRunDto } from '@10db/contracts';
import { ConversationItemKind, ConversationState, ResearchRunState } from '@10db/contracts';
import {
  Button,
  Divider,
  Group,
  Loader,
  Paper,
  Skeleton,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import { IconEye, IconPlayerPause } from '@tabler/icons-react';
import dayjs from 'dayjs';
import type { ReactNode } from 'react';
import { toolDoing } from '../../conversation';
import {
  useConversation,
  useConversationItems,
  useConversationLive,
} from '../../daemon/conversation-queries';
import { SKELETON_ON_PANEL } from '../../shell/page-loading';
import { useNow } from '../../shell/relative';
import { WhatYouAsked } from './what-you-asked';

/**
 * Three card shapes mark where the findings will go. They stand still and sit back: a run takes minutes and the
 * working card above is its motion, so a pulsing or bright ghost beneath would compete with it.
 */
function FindingShapes() {
  return (
    <Stack gap="md" className={SKELETON_ON_PANEL} opacity={0.45} aria-hidden>
      {[0, 1, 2].map((index) => (
        <Paper key={index} variant="raised" radius="md" p="md">
          <Stack gap="xs">
            <Skeleton height={14} width="45%" animate={false} />
            <Skeleton height={10} width="30%" animate={false} />
            <Skeleton height={64} animate={false} />
          </Stack>
        </Paper>
      ))}
    </Stack>
  );
}

/** "9 s" under a minute, then whole minutes. */
function sinceWords(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return seconds < 60
    ? `${String(seconds)} s`
    : `${String(Math.max(1, Math.round(seconds / 60)))} min`;
}

/** The step the agent is on, in the words Watch It Work's list uses ("Reading a.ts…"), or what it is streaming. */
function useLatestStep(run: ResearchRunDto): string {
  const items = useConversationItems(run.conversationId);
  const live = useConversationLive(run.conversationId);
  const last = [...live.values()].at(-1);
  if (last?.kind === 'reasoning') return 'Thinking…';
  if (last?.kind === 'agent_message') return 'Writing…';
  const call =
    last?.kind === 'tool_call' && last.call !== null
      ? last.call
      : items.findLast((item) => item.kind === ConversationItemKind.ToolCall)?.call;
  if (call === undefined) return 'Getting started…';
  const doing = toolDoing(call);
  return `${doing.charAt(0).toUpperCase()}${doing.slice(1)}…`;
}

/** What the card's header says for the conversation's state; null when the session shows nothing. */
function statusOf(
  conversation: ConversationDto,
  run: ResearchRunDto,
  now: number,
): {
  readonly title: string;
  readonly timer?: string;
  readonly icon?: ReactNode;
  readonly moving: boolean;
} | null {
  switch (conversation.state) {
    case ConversationState.Starting:
    case ConversationState.IdleCold:
      return { title: 'Waking up the session…', moving: true };
    case ConversationState.Running:
      return {
        title: 'Working',
        timer: sinceWords(now - Date.parse(run.startedAt)),
        moving: true,
      };
    case ConversationState.WaitingCard:
      return { title: 'Waiting for your answer', moving: false };
    case ConversationState.Stopping:
      return { title: 'Stopping…', moving: false };
    case ConversationState.PausedAccount:
      return {
        title:
          conversation.pausedUntil === null
            ? 'Paused: the account’s monthly limit'
            : `Paused: usage limit, resumes ${dayjs(conversation.pausedUntil).format('HH:mm')}`,
        icon: (
          <IconPlayerPause
            size={14}
            stroke={1.5}
            color="var(--mantine-color-orange-filled)"
            aria-hidden="true"
          />
        ),
        moving: false,
      };
    case ConversationState.IdleWarm:
    case ConversationState.TakenOver:
    case ConversationState.EndedError:
    case ConversationState.Sealed:
      return null;
  }
}

/**
 * The working card: a header row (the loader, the state at title weight, the timer dim, and the screen's action at
 * the right), the step the agent is on under a "Now" label while it moves, a hairline, then the footer.
 */
function RunWorking({
  run,
  action,
  footer,
}: {
  readonly run: ResearchRunDto;
  readonly action: ReactNode;
  readonly footer: ReactNode;
}) {
  const conversation = useConversation(run.conversationId).data;
  const now = useNow(1_000);
  const step = useLatestStep(run);
  const status = conversation === undefined ? null : statusOf(conversation, run, now);
  return (
    <Stack gap="md">
      <Group justify="space-between" wrap="nowrap" gap="md" mih={30}>
        {status === null ? (
          <span />
        ) : (
          <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
            {status.moving ? <Loader type="dots" size="sm" aria-hidden /> : status.icon}
            <Text size="md" fw={600} style={{ whiteSpace: 'nowrap' }}>
              {status.title}
            </Text>
            {status.timer === undefined ? null : (
              <Text size="sm" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                {status.timer}
              </Text>
            )}
          </Group>
        )}
        {action}
      </Group>
      {status?.moving === true ? (
        <Group gap="xs" wrap="nowrap">
          <Text size="xs" c="dimmed" style={{ flex: 'none' }}>
            Now
          </Text>
          <Text size="sm" lineClamp={1} aria-label="Latest step" style={{ minWidth: 0 }}>
            {step}
          </Text>
        </Group>
      ) : null}
      <Divider />
      {footer}
    </Stack>
  );
}

/**
 * A queued or running run: what was asked, the working line (a running run only) with Watch It Work, which
 * shows the agent's work read only, and how long it usually takes. The report replaces it when it files.
 */
export function ReportRunning({
  run,
  queuedReason,
  onWatch,
}: {
  readonly run: ResearchRunDto;
  /** Why a queued run waits, in the queue's own words. */
  readonly queuedReason: string | null;
  /** Opens the run's work; absent where there's no room to show it. */
  readonly onWatch?: () => void;
}) {
  const queued = run.state === ResearchRunState.Queued;
  return (
    <Stack gap="lg">
      <WhatYouAsked input={run.input} />
      {queued ? (
        <Text size="sm" c="dimmed">
          {queuedReason ??
            'Waiting: 10db’s own work is at today’s ceiling. It starts by itself when there’s room.'}
        </Text>
      ) : (
        <Paper
          variant="raised"
          radius="md"
          p="lg"
          bd="1px solid var(--mantine-primary-color-filled)"
        >
          <RunWorking
            run={run}
            action={
              run.conversationId === null || onWatch === undefined ? null : (
                <Tooltip
                  label="What the agent is reading and doing. It doesn’t interrupt the run."
                  position="left"
                  openDelay={300}
                >
                  <Button
                    variant="default"
                    size="xs"
                    style={{ flex: 'none' }}
                    leftSection={<IconEye size={14} stroke={1.5} />}
                    onClick={onWatch}
                  >
                    Watch It Work
                  </Button>
                </Tooltip>
              )
            }
            footer={
              <Text size="xs" c="dimmed">
                Usually a few minutes. Feel free to leave — we’ll let you know in the Inbox when
                it’s ready.
              </Text>
            }
          />
        </Paper>
      )}
      <FindingShapes />
    </Stack>
  );
}
