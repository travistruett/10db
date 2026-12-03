import type { ResearchRunDto } from '@10db/contracts';
import { ResearchRunState } from '@10db/contracts';
import { Box, Button, Group, Paper, Skeleton, Stack, Text, Tooltip } from '@mantine/core';
import { IconEye } from '@tabler/icons-react';
import { toolDoing, WorkingLine } from '../../conversation';
import { ConversationItemKind } from '@10db/contracts';
import {
  useConversation,
  useConversationItems,
  useConversationLive,
} from '../../daemon/conversation-queries';
import { SKELETON_ON_PANEL } from '../../shell/page-loading';
import { WhatYouAsked } from './what-you-asked';

/**
 * Three card shapes mark where the findings will go. They stand still: a run takes minutes and the working line
 * above is its motion, so a pulsing ghost beneath would be a second animation competing with it.
 */
function FindingShapes() {
  return (
    <Stack gap="md" className={SKELETON_ON_PANEL} aria-hidden>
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

/** How many tool steps the run has taken, in quiet words; the working line beside it holds the one clock. */
function RunProgress({ run }: { readonly run: ResearchRunDto }) {
  const steps = useConversationItems(run.conversationId).filter(
    (item) => item.kind === ConversationItemKind.ToolCall,
  ).length;
  const words = `· ${String(steps)} ${steps === 1 ? 'step' : 'steps'}`;
  return (
    <Text size="sm" c="dimmed" style={{ flex: 'none' }} aria-label="Run progress">
      {words}
    </Text>
  );
}

/** The working line over the run's session: a clock and the tool it is using now. */
function RunWorking({ run }: { readonly run: ResearchRunDto }) {
  const conversation = useConversation(run.conversationId);
  const live = useConversationLive(run.conversationId);
  const last = [...live.values()].at(-1);
  const streaming =
    last === undefined
      ? null
      : last.kind === 'agent_message'
        ? 'text'
        : last.kind === 'reasoning'
          ? 'reasoning'
          : 'tool';
  const tool = last?.kind === 'tool_call' && last.call !== null ? toolDoing(last.call) : undefined;
  return conversation.data === undefined ? null : (
    <Box mx={-16}>
      <WorkingLine
        conversation={conversation.data}
        streaming={streaming}
        startedAt={run.startedAt}
        extra={<RunProgress run={run} />}
        {...(tool === undefined ? {} : { tool })}
      />
    </Box>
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
        <Paper variant="raised" radius="md" px="md" py="sm">
          <Group justify="space-between" wrap="nowrap" gap="md">
            <Stack gap={0} style={{ minWidth: 0 }}>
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
