import { Alert, Badge, Box, Group, Text } from '@mantine/core';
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

/**
 * What stands in for a list that failed, the line above it when search is unavailable, and `also`, the line
 * under it, which an empty list says in its own body. Otherwise it draws `children`, the table, which says
 * itself when it is loading or empty, so its filters stay in reach.
 */
export function ListStates({
  query,
  what,
  also,
  children,
}: {
  readonly query: UseQueryResult<KnowledgeAnswer>;
  /** "principles" / "decisions", for the messages. */
  readonly what: string;
  readonly also: ReactNode;
  readonly children: ReactNode;
}) {
  if (query.isError)
    return (
      <Box p="md">
        <Alert color="red" title={`Couldn't load the ${what}`}>
          {query.error.message}
        </Alert>
      </Box>
    );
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
      {also !== null && (query.data?.items.length ?? 0) > 0 ? (
        <Box px="md" py="sm">
          {also}
        </Box>
      ) : null}
    </>
  );
}
