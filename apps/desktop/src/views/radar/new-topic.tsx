import type {
  ChatDto,
  ProjectViewDto,
  ResearchRunDto,
  ResearchRunId,
  ResearchTopicDto,
  ResearchTopicId,
} from '@10db/contracts';
import { ActionIcon, Box, Button, Group, Menu, Stack, Text } from '@mantine/core';
import { useElementSize } from '@mantine/hooks';
import { IconDots } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useOpenChats } from '../../daemon/chat-queries';
import {
  useDeleteTopic,
  usePatchTopic,
  useResearchTopic,
  useRunTopic,
  useSaveTopic,
} from '../../daemon/radar-topic-queries';
import { ConfirmModal } from '../../shell/confirm-modal';
import { useUnsavedGuard, useUnsavedLabels } from '../../shell/unsaved-guard';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { TitleRow } from '../../shell/title-row';
import { FirstRunLine } from './first-run';
import { briefProgress, valuesOf } from './brief-values';
import { RunOnceDrawer } from './run-once-drawer';
import { BriefSection, TopicBrief } from './topic-brief';
import { TopicConversation } from './topic-conversation';
import { briefBeside, TopicWorkspace } from './topic-workspace';

/** The section the conversation is on: the first one still empty, then the first run. */
function askingNow(done: readonly boolean[]): BriefSection {
  const sections = [
    BriefSection.Objective,
    BriefSection.Setup,
    BriefSection.Sources,
    BriefSection.Rhythm,
  ] as const;
  return sections.find((_, index) => done[index] !== true) ?? BriefSection.FirstRun;
}

/**
 * New Topic: the conversation on the left and the brief it fills on the right, laid out as Plan's. The
 * builder can edit any field by hand, try the brief with Run Once Now, and Save Topic to schedule it.
 */
export function NewTopic({
  topicId,
  projects,
}: {
  readonly topicId: ResearchTopicId;
  readonly projects: readonly ProjectViewDto[];
}) {
  const detail = useResearchTopic(topicId);
  const chats = useOpenChats();
  const loaded = detail.data;
  if (loaded === undefined || loaded === null)
    return (
      <Box p="md">
        <TitleRow title="New Topic" />
        <PageLoading shape={PageLoadingShape.Lines} label="Loading the topic" />
      </Box>
    );
  return (
    <Loaded
      topic={loaded.topic}
      latestRun={loaded.runs[0] ?? null}
      chat={chats.data?.find((c) => c.id === loaded.topic.chatId) ?? null}
      chatsLoading={chats.isPending}
      projects={projects}
    />
  );
}

function Loaded({
  topic,
  latestRun,
  chat,
  chatsLoading,
  projects,
}: {
  readonly topic: ResearchTopicDto;
  readonly latestRun: ResearchRunDto | null;
  readonly chat: ChatDto | null;
  /** The open chats are still being read, so a missing chat is not yet a closed one. */
  readonly chatsLoading: boolean;
  readonly projects: readonly ProjectViewDto[];
}) {
  const navigate = useNavigate();
  const { ref, width } = useElementSize();
  const [briefOpen, setBriefOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [runId, setRunId] = useState<ResearchRunId | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const guard = useUnsavedGuard();
  // Save Topic was pressed past an unsaved field; the reason shows only while that field is still unsaved.
  const [pressed, setPressed] = useState(false);
  const unsavedNow = useUnsavedLabels();
  // Once every field is saved or reverted the press is spent, so a later edit shows no reason until pressed again.
  if (pressed && unsavedNow.length === 0) setPressed(false);
  const blockedBy = pressed && unsavedNow.length > 0 ? unsavedNow.join(' and ') : null;
  const patch = usePatchTopic(topic.id);
  const save = useSaveTopic(topic.id);
  const run = useRunTopic(topic.id);
  const remove = useDeleteTopic(topic.id);
  // The brief's last edit still being saved: a field left by pressing Save Topic or Run Once Now saves first,
  // and the button waits for it.
  const [inflight] = useState(() => new Map<'patch', Promise<unknown>>());
  const saveField = (next: Parameters<typeof patch.mutateAsync>[0]): Promise<unknown> => {
    const sent = patch.mutateAsync(next);
    inflight.set(
      'patch',
      sent.catch(() => undefined),
    );
    return sent;
  };
  const afterEdits = (go: () => void): void => {
    void (inflight.get('patch') ?? Promise.resolve()).then(go);
  };
  const values = valuesOf(topic);
  const progress = briefProgress(values, latestRun !== null);
  const done = progress.filter(Boolean).length;
  const canRun = values.objective.trim() !== '';
  const beside = briefBeside(width);
  const startRun = (): void => {
    afterEdits(() => {
      run.mutate(undefined, {
        onSuccess: (started) => {
          setRunId(started.id);
          setDrawerOpen(true);
        },
      });
    });
  };
  const shownRun = latestRun;
  const openReport = (): void => {
    if (shownRun === null) return;
    setRunId(shownRun.id);
    setDrawerOpen(true);
  };
  const pane = (
    <>
      <Group
        justify="space-between"
        wrap="nowrap"
        px="md"
        h={44}
        style={{ flex: 'none', borderBottom: '1px solid var(--mantine-color-default-border)' }}
      >
        <Group gap="xs" wrap="nowrap">
          <Text fz={13} fw={600} c="var(--mantine-color-bright)" component="h2" m={0}>
            Topic brief
          </Text>
          <Text fz={12} c="dimmed">{`${String(done)} of ${String(progress.length)}`}</Text>
        </Group>
        <Menu position="bottom-end" withinPortal>
          <Menu.Target>
            <ActionIcon variant="subtle" color="gray" aria-label="Brief menu">
              <IconDots size={16} stroke={1.5} />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item
              color="red"
              onClick={() => {
                setConfirming(true);
              }}
            >
              Discard Draft
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </Group>
      <Box px="md" py="md" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <TopicBrief
          topic={topic}
          projects={projects}
          asking={askingNow(progress)}
          onPatch={saveField}
          firstRun={<FirstRunLine run={shownRun} onOpen={openReport} />}
        />
      </Box>
      <Stack
        gap={4}
        px="md"
        py="sm"
        style={{
          flex: 'none',
          borderTop: '1px solid var(--mantine-color-default-border)',
          background: 'var(--mantine-color-body)',
        }}
      >
        <Group justify="flex-end" wrap="wrap" gap="xs">
          {blockedBy === null ? null : (
            <Text size="xs" c="red" role="alert" style={{ flex: '1 1 160px', minWidth: 0 }}>
              {`Save or revert ${blockedBy} first`}
            </Text>
          )}
          {save.isError || run.isError ? (
            <Text size="xs" c="red" role="alert" style={{ flex: '1 1 160px', minWidth: 0 }}>
              {save.error?.message ?? run.error?.message}
            </Text>
          ) : null}
          <Button variant="default" disabled={!canRun} loading={run.isPending} onClick={startRun}>
            Run Once Now
          </Button>
          <Button
            loading={save.isPending}
            onClick={() => {
              afterEdits(() => {
                // A field left with a refused save, or one still being typed in, holds the topic back.
                const unsaved = guard.unsavedLabels();
                setPressed(unsaved.length > 0);
                if (unsaved.length > 0) return;
                save.mutate(undefined, {
                  onSuccess: (saved) => {
                    void navigate({
                      to: '/radar/topics/$topicId',
                      params: { topicId: saved.id },
                      replace: true,
                    });
                  },
                });
              });
            }}
          >
            Save Topic
          </Button>
        </Group>
      </Stack>
    </>
  );
  return (
    <Box
      ref={ref}
      style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'row' }}
    >
      <TitleRow title={topic.name === '' ? 'New Topic' : topic.name} />
      <TopicWorkspace
        width={width}
        briefOpen={briefOpen}
        onCloseBrief={() => {
          setBriefOpen(false);
        }}
        brief={pane}
      >
        <Box
          style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}
        >
          {beside ? null : (
            <Group justify="flex-end" px="md" py={6} style={{ flex: 'none' }}>
              <Button
                size="compact-sm"
                variant="default"
                onClick={() => {
                  setBriefOpen(true);
                }}
              >
                Show Brief
              </Button>
            </Group>
          )}
          {chat !== null ? (
            <TopicConversation chat={chat} />
          ) : chatsLoading ? (
            <PageLoading shape={PageLoadingShape.Lines} label="Loading the conversation" />
          ) : (
            <Text size="sm" c="dimmed" p="md">
              This topic&apos;s conversation is closed. The brief still works: fill it in, or reopen
              the session from Sessions.
            </Text>
          )}
        </Box>
      </TopicWorkspace>
      <RunOnceDrawer
        runId={drawerOpen ? runId : null}
        projects={projects}
        onClose={() => {
          setDrawerOpen(false);
        }}
      />
      <ConfirmModal
        opened={confirming}
        title="Discard this draft?"
        confirmLabel="Discard Draft"
        destructive
        loading={remove.isPending}
        error={remove.error?.message ?? null}
        onCancel={() => {
          setConfirming(false);
        }}
        onConfirm={() => {
          remove.mutate(undefined, {
            onSuccess: () => {
              setConfirming(false);
              void navigate({ to: '/radar' });
            },
          });
        }}
      >
        The brief and its conversation are removed. Nothing has been scheduled.
      </ConfirmModal>
    </Box>
  );
}
