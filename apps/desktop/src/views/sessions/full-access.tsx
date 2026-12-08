import { ConversationState, type ChatDto, type ConversationDto } from '@10db/contracts';
import { Alert, Badge, Button, Group, List, Modal, Text, Tooltip } from '@mantine/core';
import { IconShield, IconShieldOff } from '@tabler/icons-react';
import { useState } from 'react';
import { useFullAccessPreview, usePatchChat } from '../../daemon/chat-queries';

const TURN_RUNNING: ReadonlySet<string> = new Set([
  ConversationState.Starting,
  ConversationState.Running,
  ConversationState.WaitingCard,
  ConversationState.Stopping,
]);

/**
 * A chat's access as a header control: "Sandboxed" (dim) or "Full Access" (accent). Turning it on asks first
 * (`FullAccessConfirm`); turning it off does not. Nothing shows once the work moved to a task or the chat is in the
 * terminal. A running turn keeps its access; the change starts with the next one.
 */
export function ChatAccessControl({
  chat,
  conversation,
}: {
  readonly chat: ChatDto;
  readonly conversation: ConversationDto;
}) {
  const patch = usePatchChat();
  const [confirming, setConfirming] = useState(false);
  const [dismissedError, setDismissedError] = useState<unknown>(null);
  const preview = useFullAccessPreview(chat.id, confirming);
  if (
    chat.taskId !== null ||
    conversation.state === ConversationState.Sealed ||
    conversation.state === ConversationState.TakenOver
  ) {
    return null;
  }
  const on = chat.fullAccess;
  const running = TURN_RUNNING.has(conversation.state);
  const label = on
    ? 'This chat runs without 10db’s sandbox, as it would in your terminal. It still asks before anything that can’t be undone. Click to turn it off.'
    : 'This chat runs inside 10db’s sandbox. Click to turn Full Access on.';
  return (
    <>
      <FullAccessConfirm
        opened={confirming}
        agent={conversation.capabilities.label}
        notes={preview.data?.notes ?? []}
        onCancel={() => {
          setConfirming(false);
        }}
        onConfirm={() => {
          setConfirming(false);
          patch.mutate({ chatId: chat.id, fullAccess: true });
        }}
      />
      {patch.isError && patch.error !== dismissedError ? (
        <Alert
          color="red"
          py={2}
          role="alert"
          withCloseButton
          onClose={() => {
            setDismissedError(patch.error);
          }}
        >
          {patch.error.message}
        </Alert>
      ) : null}
      <Tooltip
        multiline
        w={280}
        label={running ? `${label} It applies from the next turn.` : label}
      >
        <Badge
          component="button"
          type="button"
          variant="light"
          color={on ? 'orange' : 'gray'}
          size="lg"
          radius="sm"
          leftSection={
            on ? <IconShieldOff size={14} stroke={1.5} /> : <IconShield size={14} stroke={1.5} />
          }
          style={{ cursor: 'pointer', textTransform: 'none', flexShrink: 0 }}
          onClick={() => {
            if (on) patch.mutate({ chatId: chat.id, fullAccess: false });
            else setConfirming(true);
          }}
        >
          {on ? 'Full Access' : 'Sandboxed'}
        </Badge>
      </Tooltip>
    </>
  );
}

export interface FullAccessConfirmProps {
  readonly opened: boolean;
  /** The agent's name, `capabilities.label`. */
  readonly agent: string;
  /** Where the chat's settings, plugins and servers come from, as the daemon words it; empty until read. */
  readonly notes: readonly string[];
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

/** What Full access lifts and what still holds, asked once each time it is turned on. */
export function FullAccessConfirm({
  opened,
  agent,
  notes,
  onCancel,
  onConfirm,
}: FullAccessConfirmProps) {
  return (
    <Modal
      opened={opened}
      onClose={onCancel}
      title="Turn On Full Access?"
      centered
      closeButtonProps={{ 'aria-label': 'Close' }}
    >
      <Text size="sm">For this chat, {agent} runs as it does in your terminal:</Text>
      <List size="sm" mt="xs" spacing={4}>
        <List.Item>
          No 10db sandbox: it can write anywhere you can, run any command and reach any host.
        </List.Item>
        {notes.map((note) => (
          <List.Item key={note}>{note}</List.Item>
        ))}
        <List.Item>This project’s own settings, hooks and MCP servers load and run too.</List.Item>
        <List.Item>
          It still asks before a force push, a production deploy or deleting files it didn’t make.
        </List.Item>
      </List>
      <Text size="sm" c="dimmed" mt="sm">
        Board tasks are never affected. It starts with your next message and stays on for this chat
        until you turn it off.
      </Text>
      <Group justify="flex-end" gap="xs" mt="md">
        <Button variant="subtle" onClick={onCancel}>
          Cancel
        </Button>
        <Button color="orange" data-autofocus onClick={onConfirm}>
          Turn On Full Access
        </Button>
      </Group>
    </Modal>
  );
}
