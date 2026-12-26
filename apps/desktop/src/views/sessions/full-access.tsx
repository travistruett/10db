import { ConversationState, WorkPlace, type ChatDto, type ConversationDto } from '@10db/contracts';
import { ActionIcon, Alert, Button, HoverCard, List, Popover, Stack, Text } from '@mantine/core';
import { IconShield, IconShieldOff } from '@tabler/icons-react';
import { useState } from 'react';
import { useFullAccessPreview, usePatchChat } from '../../daemon/chat-queries';
import { useFrameSlots } from '../../shell/frame-slots';
import { HooksOffNote } from './hooks-off-note';

/**
 * A chat's access as a header toggle: a dim shield while sandboxed, a muted-orange shield-off with Full access, both
 * subtle (no fill). One click flips it (`PATCH /chats/:chatId`, builder only); its hover card says what each side means.
 * Nothing shows once the work moved to a task or the chat is in the terminal. A change during a turn is accepted and
 * shown at once, marked as starting with the next message (`fullAccessPending`); the running turn keeps its access.
 * The daemon refuses a change while the work moves, so the control says so and does nothing until then.
 */
export function ChatAccessControl({
  chat,
  conversation,
  onFailed,
  compact = false,
}: {
  readonly chat: ChatDto;
  readonly conversation: ConversationDto;
  /** The daemon refused the change (its message), or a new change starts (null) and clears the last refusal; the caller shows it (`AccessRefusal`). */
  readonly onFailed: (message: string | null) => void;
  /** The size of a header's close button (Radar's) rather than the title row's icons. */
  readonly compact?: boolean;
}) {
  const { listFirst } = useFrameSlots();
  const patch = usePatchChat();
  const [carded, setCarded] = useState(false);
  // A click remounts the card closed, so it never sits over the menu beside the icon.
  const [card, setCard] = useState(0);
  const preview = useFullAccessPreview(chat.id, carded);
  if (
    chat.taskId !== null ||
    conversation.state === ConversationState.Sealed ||
    conversation.state === ConversationState.TakenOver
  ) {
    return null;
  }
  const on = chat.fullAccess;
  const waiting = chat.work?.place === WorkPlace.Moving ? 'Wait for the move to finish.' : null;
  const agent = conversation.capabilities.label;
  const icon = compact ? 14 : 16;
  const flip = (): void => {
    if (waiting !== null) return;
    onFailed(null);
    patch.mutate(
      { chatId: chat.id, fullAccess: !on },
      {
        onError: (error) => {
          onFailed(error.message);
        },
      },
    );
  };
  const shield = on ? (
    <IconShieldOff size={icon} stroke={1.5} />
  ) : (
    <IconShield size={icon} stroke={1.5} />
  );
  const explained = (
    <Stack gap={6}>
      <Text size="sm" fw={500}>
        {on ? 'Full Access' : 'Sandboxed'}
      </Text>
      <Text size="xs">
        {on
          ? `This chat can run as ${agent} does in your terminal:`
          : `This chat runs inside 10db’s sandbox. Full access lets it run as ${agent} does in your terminal:`}
      </Text>
      <List size="xs" spacing={2}>
        <List.Item>Run any command and write anywhere you can.</List.Item>
        <List.Item>Reach any host.</List.Item>
        {(preview.data?.notes ?? []).map((note) => (
          <List.Item key={note}>{note}</List.Item>
        ))}
        <List.Item>Load this project’s own settings, hooks and MCP servers too.</List.Item>
      </List>
      {on ? null : <HooksOffNote projectId={chat.projectId} />}
      <Text size="xs" c="dimmed">
        {on
          ? `It still asks before a force push, a production deploy or deleting files it didn’t make.${listFirst ? '' : ' Click to sandbox it again.'}`
          : 'Board tasks are never affected. It starts with your next message.'}
      </Text>
      {chat.fullAccessPending ? (
        <Text size="xs" c="dimmed">
          {on ? 'Full access' : 'Sandboxed'} starts with your next message; the turn that is running
          keeps its access.
        </Text>
      ) : null}
      {waiting === null ? null : (
        <Text size="xs" c="dimmed">
          {waiting}
        </Text>
      )}
    </Stack>
  );
  // A finger has no hover to read the card by, so there the shield opens it and a button in it makes the change.
  if (listFirst)
    return (
      <Popover width={300} position="bottom-end" withArrow opened={carded} onChange={setCarded}>
        <Popover.Target>
          <ActionIcon
            variant="subtle"
            color={on ? 'orange.4' : 'gray'}
            aria-label="Full access"
            aria-expanded={carded}
            onClick={() => {
              setCarded((was) => !was);
            }}
          >
            {shield}
          </ActionIcon>
        </Popover.Target>
        <Popover.Dropdown>
          {explained}
          <Button
            fullWidth
            mt="sm"
            variant={on ? 'filled' : 'default'}
            disabled={waiting !== null}
            onClick={() => {
              setCarded(false);
              flip();
            }}
          >
            {on ? 'Sandbox It Again' : 'Turn On Full Access'}
          </Button>
        </Popover.Dropdown>
      </Popover>
    );
  return (
    <HoverCard
      key={card}
      width={300}
      position="bottom-end"
      withArrow
      openDelay={150}
      onOpen={() => {
        setCarded(true);
      }}
    >
      <HoverCard.Target>
        <ActionIcon
          variant="subtle"
          color={on ? 'orange.4' : 'gray'}
          {...(compact ? { size: 'sm' } : {})}
          aria-label="Full access"
          aria-pressed={on}
          // Not `disabled`: the card must still open to say why.
          aria-disabled={waiting !== null}
          data-disabled={waiting !== null}
          onClick={() => {
            setCard((n) => n + 1);
            flip();
          }}
        >
          {shield}
        </ActionIcon>
      </HoverCard.Target>
      <HoverCard.Dropdown>{explained}</HoverCard.Dropdown>
    </HoverCard>
  );
}

/** The daemon's refusal of an access change, a dismissible red alert under the header that asked. */
export function AccessRefusal({
  message,
  onClose,
}: {
  readonly message: string | null;
  readonly onClose: () => void;
}) {
  if (message === null) return null;
  return (
    <Alert color="red" py={2} role="alert" withCloseButton onClose={onClose}>
      {message}
    </Alert>
  );
}
