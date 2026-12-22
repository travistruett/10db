import { ActionIcon, Group, Text, TextInput } from '@mantine/core';
import { IconChevronDown, IconChevronUp, IconX } from '@tabler/icons-react';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { ConversationEntry } from './entry';
import { isComposing, OWNS_ESCAPE_ATTRIBUTE } from './escape';
import { findMatches, type FindMatch } from './find-matches';
import './find-highlight.css';

/** What the list is asked to show: the match, and a nonce that makes each press scroll to it again. */
export interface FindTarget {
  readonly query: string;
  readonly matches: readonly FindMatch[];
  readonly current: number;
  readonly nonce: number;
}

export interface ConversationFind {
  /** Opens the bar, or, when it is open, takes the focus back to its input with the query selected. */
  readonly show: () => void;
  /** The bar, for the top of the conversation column; null while closed. */
  readonly bar: ReactNode;
  /** The list's part: null while the bar is closed or the query is empty. */
  readonly target: FindTarget | null;
}

/**
 * ⌘F in a conversation: a find bar and the matches it walks. The text is searched in the entries, so
 * the articles the windowed list has not mounted are found; `ConversationList` scrolls to the match.
 * Esc closes the bar and the focus goes to `composer`.
 */
export function useConversationFind(
  entries: readonly ConversationEntry[],
  composer: RefObject<HTMLTextAreaElement | HTMLInputElement | null>,
): ConversationFind {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [current, setCurrent] = useState(0);
  const [nonce, setNonce] = useState(0);
  const [focusNonce, setFocusNonce] = useState(0);
  const barElement = useRef<HTMLDivElement>(null);
  // The list goes to a match only after a keystroke or a step, never on the bar opening with an old query.
  const [walking, setWalking] = useState(false);

  const matches = open ? findMatches(entries, query) : [];
  const at = matches.length === 0 ? 0 : Math.min(current, matches.length - 1);
  const go = (to: number): void => {
    setCurrent(to);
    setNonce((n) => n + 1);
    setWalking(true);
  };
  const step = (by: 1 | -1): void => {
    if (matches.length > 0) go((at + by + matches.length) % matches.length);
  };
  const close = (): void => {
    setOpen(false);
    setWalking(false);
    // A sealed session has no composer; the focus goes to the list, so it never falls to the page.
    (
      composer.current ??
      barElement.current
        ?.closest('section')
        ?.querySelector<HTMLElement>('[role="group"][aria-label="Messages"]')
    )?.focus();
  };

  return {
    show: () => {
      // An open bar keeps its place; only a closed one starts again without a scroll.
      if (!open) setWalking(false);
      setOpen(true);
      setFocusNonce((n) => n + 1);
    },
    bar: open ? (
      <FindBar
        rootRef={barElement}
        query={query}
        onQuery={(next) => {
          setQuery(next);
          go(0);
        }}
        position={matches.length === 0 ? 0 : at + 1}
        total={matches.length}
        onStep={step}
        onClose={close}
        focusNonce={focusNonce}
      />
    ) : null,
    target: open && walking && query !== '' ? { query, matches, current: at, nonce } : null,
  };
}

interface FindBarProps {
  readonly rootRef: RefObject<HTMLDivElement | null>;
  readonly query: string;
  readonly onQuery: (query: string) => void;
  readonly position: number;
  readonly total: number;
  readonly onStep: (by: 1 | -1) => void;
  readonly onClose: () => void;
  /** Each change takes the focus to the input and selects what is in it. */
  readonly focusNonce: number;
}

function FindBar({
  rootRef,
  query,
  onQuery,
  position,
  total,
  onStep,
  onClose,
  focusNonce,
}: FindBarProps) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [focusNonce]);
  return (
    <Group
      ref={rootRef}
      {...{ [OWNS_ESCAPE_ATTRIBUTE]: true }}
      role="search"
      aria-label="Find in conversation"
      gap={4}
      wrap="nowrap"
      px="md"
      py="xs"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        onClose();
      }}
    >
      <TextInput
        ref={input}
        size="xs"
        style={{ flex: 1 }}
        aria-label="Find in conversation"
        placeholder="Find"
        value={query}
        onChange={(event) => {
          onQuery(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || isComposing(event)) return;
          event.preventDefault();
          onStep(event.shiftKey ? -1 : 1);
        }}
      />
      <Text size="xs" c="dimmed" miw={56} ta="center" aria-live="polite">
        {query === '' ? '' : total === 0 ? 'No matches' : `${String(position)} of ${String(total)}`}
      </Text>
      <ActionIcon
        variant="subtle"
        color="gray"
        size="sm"
        aria-label="Previous match"
        disabled={total === 0}
        onClick={() => {
          onStep(-1);
        }}
      >
        <IconChevronUp size={14} stroke={1.5} />
      </ActionIcon>
      <ActionIcon
        variant="subtle"
        color="gray"
        size="sm"
        aria-label="Next match"
        disabled={total === 0}
        onClick={() => {
          onStep(1);
        }}
      >
        <IconChevronDown size={14} stroke={1.5} />
      </ActionIcon>
      <ActionIcon variant="subtle" color="gray" size="sm" aria-label="Close find" onClick={onClose}>
        <IconX size={14} stroke={1.5} />
      </ActionIcon>
    </Group>
  );
}
