import type { ChatDto, ConversationItemDto } from '@10db/contracts';
import { UnstyledButton } from '@mantine/core';
import { IconMessages } from '@tabler/icons-react';
import type { ConversationEntry } from '../../conversation';
import classes from './nested.module.css';
import { useOpenSessionNotice } from './open-session';
import type { RowState } from './row-state';
import { MarkIcon } from './session-row';

/** What a nested session's card says after its title: its state, then its branch. */
function saysOf(chat: ChatDto, state: RowState | undefined): string {
  const now =
    chat.archivedAt !== null
      ? 'archived'
      : chat.tabPosition === null
        ? 'closed'
        : (state?.spoken ?? '');
  const branch = chat.work?.branch ?? null;
  const says = [now, ...(branch === null ? [] : [branch])].filter((part) => part !== '');
  return says.length === 0 ? 'nested session' : says.join(' · ');
}

/** A nested session in its parent's conversation: its title, state and branch. Pressing it opens the session. */
function NestedCard({
  chat,
  state,
}: {
  readonly chat: ChatDto;
  readonly state: RowState | undefined;
}) {
  const { open, notice } = useOpenSessionNotice();
  const says = saysOf(chat, state);
  const mark = state?.mark ?? null;
  return (
    <>
      <UnstyledButton
        className={classes['card']}
        aria-label={`Nested session ${chat.title}, ${says}`}
        onClick={() => {
          open(chat.id);
        }}
      >
        <span className={classes['cardIcon']} aria-hidden="true">
          {mark === null ? <IconMessages size={14} stroke={1.5} /> : <MarkIcon mark={mark} />}
        </span>
        <span className={classes['cardTitle']}>{chat.title}</span>
        <span className={classes['cardSays']}>{says}</span>
      </UnstyledButton>
      {notice}
    </>
  );
}

/**
 * The conversation with a card for each session nested in it, where it split off: under the turn that ran then,
 * so before the first message sent since, or at the foot while there is none.
 */
export function withNestedCards(
  entries: readonly ConversationEntry[],
  items: readonly ConversationItemDto[],
  nested: readonly ChatDto[],
  stateOf: (chat: ChatDto) => RowState | undefined,
): readonly ConversationEntry[] {
  if (nested.length === 0) return entries;
  const cards = nested.map((chat) => ({
    before:
      items.find((item) => item.kind === 'message' && item.createdAt > chat.createdAt)?.id ?? null,
    entry: {
      kind: 'custom',
      id: `nested:${chat.id}`,
      render: () => <NestedCard chat={chat} state={stateOf(chat)} />,
    } satisfies ConversationEntry,
  }));
  const at = (id: string | null): readonly ConversationEntry[] =>
    cards.filter((card) => card.before === id).map((card) => card.entry);
  return [...entries.flatMap((entry) => [...at(entry.id), entry]), ...at(null)];
}
