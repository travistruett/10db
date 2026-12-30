import { Box, Button, Group, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { Elapsed } from '../../conversation/elapsed';
import type { ConversationEntry, ToolEntry } from '../../conversation/entry';
import { Markdown } from '../../conversation/markdown';
import { RowStateProvider } from '../../conversation/row-state';
import { useSubagentControls } from '../../conversation/subagent-controls';
import { descendantsOf, isRunning, standingCall } from '../../conversation/subagent-run';
import { ToolCallCard } from '../../conversation/tool-call-card';
import { toolRowWords } from '../../conversation/tool-words';
import { SurfaceDrawer } from '../../shell/surface-drawer';

function Heading({ children }: { readonly children: ReactNode }) {
  return (
    <Text size="xs" c="dimmed" fw={600}>
      {children}
    </Text>
  );
}

/**
 * One subagent of a session, read beside the conversation: how it stands, what it was asked, its steps as
 * they arrive and its report. The conversation keeps its place under it.
 */
export function SubagentDrawer({
  callId,
  entries,
  loadFull,
  onClose,
}: {
  /** The subagent's call, or null while none is open. */
  readonly callId: string | null;
  readonly entries: readonly ConversationEntry[];
  readonly loadFull: (callId: string) => Promise<string>;
  readonly onClose: () => void;
}) {
  const controls = useSubagentControls();
  const entry = entries.find(
    (e): e is ToolEntry => e.kind === 'tool' && e.call.kind === 'subagent' && e.call.id === callId,
  );
  if (entry === undefined) return null;
  const call = standingCall(entry.call, controls?.live ?? null);
  if (call.kind !== 'subagent') return null;
  const asked = call.description ?? call.promptPreview;
  const steps = descendantsOf(entries, call.id);
  const running = isRunning(call);
  const stoppable = controls !== null && running ? (call.run?.taskId ?? null) : null;
  const report = call.run?.report ?? null;
  const words = toolRowWords(call, steps.length);
  return (
    <SurfaceDrawer
      opened
      onClose={onClose}
      label="Subagent"
      showing={call.id}
      // Watched while the builder goes on with the chat beside it.
      closeOnClickOutside={false}
      title={
        <Text size="sm" fw={600} truncate="end" title={asked}>
          {asked}
        </Text>
      }
    >
      <Stack gap="sm">
        <Group gap="xs" wrap="nowrap" justify="space-between">
          <Text size="xs" c="dimmed" role="status">
            {words.meta}
            {running ? (
              <>
                {words.meta === null ? null : ' · '}
                <Elapsed since={Date.parse(call.startedAt)} />
              </>
            ) : null}
          </Text>
          {stoppable === null || controls === null ? null : (
            <Button
              size="compact-xs"
              variant="default"
              loading={controls.stopping === stoppable}
              style={{ flex: 'none' }}
              onClick={() => {
                controls.stop(stoppable);
              }}
            >
              Stop
            </Button>
          )}
        </Group>
        {call.promptPreview === '' ? null : (
          <Box role="group" aria-label="What it was asked">
            <Heading>Asked</Heading>
            <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {call.promptPreview}
            </Text>
          </Box>
        )}
        <Box role="group" aria-label="Its steps">
          <Heading>Steps</Heading>
          {steps.length === 0 ? (
            <Text size="sm" c="dimmed">
              {running ? 'No steps yet.' : 'No steps.'}
            </Text>
          ) : (
            // A store of its own: what the builder opens here is not the thread's to open.
            <RowStateProvider key={call.id}>
              <Stack gap={2}>
                {steps.map((step) => (
                  <ToolCallCard key={step.id} entry={step} nested={[]} loadFull={loadFull} />
                ))}
              </Stack>
            </RowStateProvider>
          )}
        </Box>
        {report === null ? null : (
          <Box role="group" aria-label="Its report">
            <Heading>Report</Heading>
            <Markdown text={report} />
          </Box>
        )}
      </Stack>
    </SurfaceDrawer>
  );
}
