import type { ResearchRunDto } from '@10db/contracts';
import { ConversationItemKind, ConversationState, ResearchRunState } from '@10db/contracts';
import { Button, Group, Loader, Paper, Skeleton, Stack, Text, Tooltip } from '@mantine/core';
import { IconEye } from '@tabler/icons-react';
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

/**
 * The card's status and its live step: a moving loader, one line "Working · 9 s" that never splits, and the step
 * the agent is on now.
 */
function RunWorking({ run }: { readonly run: ResearchRunDto }) {
  const conversation = useConversation(run.conversationId);
  const now = useNow(1_000);
  const step = useLatestStep(run);
  const starting = conversation.data?.state === ConversationState.Starting;
  const status = starting
    ? 'Waking up the session…'
    : `Working · ${sinceWords(now - Date.parse(run.startedAt))}`;
  return (
    <Stack gap={2} style={{ minWidth: 0 }}>
      <Group gap="xs" wrap="nowrap">
        <Loader type="dots" size="sm" aria-hidden />
        <Text size="md" fw={500} style={{ whiteSpace: 'nowrap' }} role="status">
          {status}
        </Text>
      </Group>
      <Text size="sm" c="dimmed" lineClamp={1} aria-label="Latest step">
        {step}
      </Text>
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
          px="md"
          py="sm"
          bd="1px solid var(--mantine-primary-color-filled)"
        >
          <Group justify="space-between" wrap="nowrap" gap="md">
            <Stack gap={6} style={{ minWidth: 0 }}>
              <RunWorking run={run} />
              <Text size="xs" c="dimmed">
                Usually a few minutes. You can leave: the Inbox tells you when it’s filed.
              </Text>
            </Stack>
            {run.conversationId === null || onWatch === undefined ? null : (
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
            )}
          </Group>
        </Paper>
      )}
      <FindingShapes />
    </Stack>
  );
}
