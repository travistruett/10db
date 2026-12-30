import { ConversationState, WorkPlace, type ChatDto, type ConversationDto } from '@10db/contracts';
import {
  ActionIcon,
  Alert,
  Button,
  HoverCard,
  List,
  Popover,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import { IconShield, IconShieldOff } from '@tabler/icons-react';
import { useState } from 'react';
import { useFullAccessPreview, usePatchChat } from '../../daemon/chat-queries';
import { useFrameSlots } from '../../shell/frame-slots';
import { HooksOffNote } from './hooks-off-note';

/**
 * A chat's access: a thin green shield while sandboxed, a red shield-off with Full access, both an icon with no fill.
 * In a session it stands in the composer beside the model and opens a card saying what each side means, with the
 * button that flips it (`PATCH /chats/:chatId`, builder only). `compact` is Radar's header: an icon one click flips,
 * with the same card on hover.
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
  /** The daemon refused the change (its message), or a new change starts (null) and clears the last refusal; the caller shows it (`HeaderRefusal` in a header). */
  readonly onFailed: (message: string | null) => void;
  /** Radar's header: the size of its close button, rather than of the composer's icons. */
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
  const word = on ? 'Full Access' : 'Sandboxed';
  const icon = compact ? 14 : 18;
  const color = on ? 'red' : 'green';
  // A finger has no hover to read the card by, so a phone's Radar header opens it on a tap as the composer does.
  const opensCard = !compact || listFirst;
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
        {word}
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
          ? `It still asks before a force push, a production deploy or deleting files it didn’t make.${opensCard ? '' : ' Click to sandbox it again.'}`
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
  if (opensCard) {
    return (
      <Popover
        width={300}
        position={compact ? 'bottom-end' : 'top-start'}
        withArrow
        opened={carded}
        onChange={setCarded}
        // Esc then closes the card, which holds the focus, rather than reach the composer.
        trapFocus
        returnFocus
      >
        {/* Outside the target: inside it, the tooltip would keep what the popover tells the button about its card. */}
        <Tooltip label={word} openDelay={300} disabled={carded}>
          <Popover.Target>
            <ActionIcon
              variant="subtle"
              color={color}
              size={compact ? 'md' : 'lg'}
              aria-label={compact ? 'Full access' : `Access: ${word}`}
              onClick={() => {
                setCarded((was) => !was);
              }}
            >
              {shield}
            </ActionIcon>
          </Popover.Target>
        </Tooltip>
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
  }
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
          color={color}
          size="sm"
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

/** What the daemon refused from a header (access in Radar's, a rename in a session's), a dismissible red alert in it. */
export function HeaderRefusal({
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
