import { Badge, Box, Group, Text } from '@mantine/core';
import { IconSearchOff } from '@tabler/icons-react';
import type { KnowledgeState } from '@10db/contracts';
import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { KnowledgeAnswer } from '../../daemon/knowledge-queries';
import { STATE_COLORS, STATE_LABELS } from './knowledge-labels';

/** Every state is said, Current too: a decision has no kind, so this badge is all a row says about it. */
export function StateBadge({ state }: { readonly state: KnowledgeState }) {
  return (
    <Badge size="sm" variant="light" color={STATE_COLORS[state]}>
      {STATE_LABELS[state]}
    </Badge>
  );
}

/**
 * What a list says in its body when no row is shown. A search the index could not run says nothing:
 * the line `ListStates` draws above says why.
 */
export function emptyText(
  answer: KnowledgeAnswer | undefined,
  what: string,
  empty: string,
  narrowed: boolean,
): string {
  if (answer && !answer.search.available && answer.searched) return '';
  return (answer?.searched ?? false) || narrowed ? `No ${what} match.` : empty;
}

/**
 * Whether a list has nothing to say yet. An empty answer to the previous filter says nothing about the new
 * one: the list waits for it rather than claim that nothing exists or nothing matched.
 */
export const isLoadingList = (query: UseQueryResult<KnowledgeAnswer>): boolean =>
  query.isPending || (query.isPlaceholderData && query.data.items.length === 0);

/** Why a record is under Past, below its words, so that Past needs no column the other shelves lack. */
export function PastState({ state }: { readonly state: KnowledgeState }) {
  return (
    <Text size="xs" c="dimmed">
      {STATE_LABELS[state]}
    </Text>
  );
}

/** Why a list could not be read, for its table to say where the rows would be. */
export const failureOf = (
  query: Pick<UseQueryResult, 'error'>,
  what: string,
): { readonly title: string; readonly message: string } | null =>
  query.error === null
    ? null
    : { title: `Couldn't load the ${what}`, message: query.error.message };

/**
 * The lines around a list's table, `children`: above it when search is unavailable, and `also` under it, which
 * an empty list says in its own body. The table says itself that it is loading, empty or failed, so its
 * filters stay in reach.
 */
export function ListStates({
  query,
  also,
  children,
}: {
  readonly query: UseQueryResult<KnowledgeAnswer>;
  readonly also: ReactNode;
  readonly children: ReactNode;
}) {
  const search = query.data?.search;
  return (
    <>
      {/* A damaged index clears only when 10db restarts, so it is a line, not an alert to act on. */}
      {search?.available === false ? (
        <Group gap={6} wrap="nowrap" px="md" pt="sm">
          <IconSearchOff size={16} stroke={1.5} />
          <Text size="xs" c="dimmed">
            {search.message ?? 'Search is unavailable.'}
          </Text>
        </Group>
      ) : null}
      {children}
      {also !== null && !query.isError && (query.data?.items.length ?? 0) > 0 ? (
        <Box px="md" py="sm">
          {also}
        </Box>
      ) : null}
    </>
  );
}
