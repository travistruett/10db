import { agentWordsOf, type InboxCardContextDto, type InboxItemDto } from '@10db/contracts';
import { Stack, Text } from '@mantine/core';
import { senderOf } from '../../conversation/item-entries';
import { useCardContext } from '../../daemon/inbox-queries';

type SaidMessage = InboxCardContextDto['messages'][number];

/** Who said it: the task's own agent, the builder, or an agent or 10db that wrote to it for them. */
function authorOf(message: SaidMessage): string {
  if (message.author === 'agent') return 'Agent';
  return senderOf(message.text) ?? 'You';
}

/**
 * The last of a question's task conversation, up to three lines: who said it and what. The text is the
 * agent's or the builder's own, so it is drawn as text only. Nothing shows while it loads, when it fails,
 * or when there is none; a card of any other kind reads nothing.
 */
export function CardContext({ item }: { readonly item: InboxItemDto }) {
  const context = useCardContext(item);
  const messages = context.data?.messages ?? [];
  if (messages.length === 0) return null;
  return (
    <Stack gap={4}>
      <Text size="xs" fw={600} c="dimmed">
        Last Messages
      </Text>
      {messages.map((message) => (
        <Text key={`${message.at}:${message.author}:${message.text}`} size="sm" lineClamp={2}>
          {`${authorOf(message)}: ${agentWordsOf(message.text)}`}
        </Text>
      ))}
    </Stack>
  );
}
