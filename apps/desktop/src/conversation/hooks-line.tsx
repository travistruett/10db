import {
  InboxKind,
  InboxListState,
  type ConversationId,
  type InboxItemDto,
  type ProjectId,
} from '@10db/contracts';
import { Button, Group, Text } from '@mantine/core';
import { IconInfoCircle } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useSyncExternalStore } from 'react';
import { useInbox } from '../daemon/queries';
import { hookReview } from '../views/inbox/hook-approval';
import { rememberSelected } from '../views/inbox/inbox-search';

// The project's hook card is answered in the Inbox only. A chat names it in one quiet line, once per project:
// the first chat to show a card keeps it, so a second chat in the same project does not repeat it. A card the
// daemon raises again for a changed hook has a new id, so its line shows once more.

const claims = new Map<string, ConversationId>();
const listeners = new Set<() => void>();

const hookLineClaims = {
  holder: (cardId: string): ConversationId | undefined => claims.get(cardId),
  claim: (cardId: string, conversationId: ConversationId): void => {
    if (claims.has(cardId)) return;
    claims.set(cardId, conversationId);
    for (const listener of listeners) listener();
  },
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

const isHookCard = (item: InboxItemDto, projectId: ProjectId): boolean =>
  item.state === 'OPEN' &&
  item.kind === InboxKind.Flag &&
  item.projectId === projectId &&
  hookReview(item) !== null;

/** The events the card asks about or leaves out, each once. */
function hookEvents(item: InboxItemDto): string[] {
  const review = hookReview(item);
  if (review === null) return [];
  const byHash = new Map<string, string>();
  for (const hook of [...review.pending, ...review.leftOut]) byHash.set(hook.hash, hook.event);
  return [...byHash.values()];
}

const MOST_NAMED = 3;

function hooksWords(events: readonly string[]): string {
  if (events.length === 0 || events.length > MOST_NAMED) return 'the repo’s hooks';
  const named = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' }).format(events);
  return `the repo’s ${named} ${events.length === 1 ? 'hook' : 'hooks'}`;
}

/**
 * One line naming the project's open hook card, or nothing. It says the session is running without the
 * hooks and that the question is about the project, not the message just sent; Review opens the card in
 * the Inbox, where its answers are.
 */
export function HooksLine({
  conversationId,
  projectId,
}: {
  readonly conversationId: ConversationId | null;
  readonly projectId: ProjectId | null;
}) {
  const inbox = useInbox();
  const navigate = useNavigate();
  const card =
    conversationId === null || projectId === null
      ? undefined
      : (inbox.data ?? []).find((item) => isHookCard(item, projectId));
  const cardId = card?.id ?? null;
  const holder = useSyncExternalStore(hookLineClaims.subscribe, () =>
    cardId === null ? undefined : hookLineClaims.holder(cardId),
  );
  useEffect(() => {
    if (cardId !== null && conversationId !== null) hookLineClaims.claim(cardId, conversationId);
  }, [cardId, conversationId]);
  if (card === undefined || (holder !== undefined && holder !== conversationId)) return null;
  return (
    <Group gap="xs" px="md" pb="xs" wrap="nowrap" align="center" style={{ flex: 'none' }}>
      <Text size="xs" c="dimmed" role="status" style={{ flex: 1 }}>
        <IconInfoCircle
          size={14}
          stroke={1.5}
          aria-hidden="true"
          style={{ verticalAlign: '-2px' }}
        />{' '}
        This session is running without {hooksWords(hookEvents(card))}. That is a standing question
        about this project, not about your message.
      </Text>
      <Button
        size="compact-xs"
        variant="subtle"
        color="gray"
        onClick={() => {
          // A single card's row is keyed by its id, so the Inbox opens on it.
          rememberSelected(InboxListState.Open, card.id);
          void navigate({ to: '/inbox' });
        }}
      >
        Review
      </Button>
    </Group>
  );
}
