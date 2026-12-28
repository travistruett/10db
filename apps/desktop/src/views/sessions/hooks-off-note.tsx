import { InboxKind, type ProjectId } from '@10db/contracts';
import { Anchor, Text } from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import { useInbox } from '../../daemon/queries';
import { hookReview } from '../inbox/hook-approval';
import { InboxTab, ON_CARD, rememberSelected } from '../inbox/inbox-search';

/**
 * Why the repo's hooks are not running, in a sandboxed chat's access card: the project's hook card is open in the
 * Inbox, which Review opens. Nothing while no such card waits.
 */
export function HooksOffNote({ projectId }: { readonly projectId: ProjectId }) {
  const inbox = useInbox();
  const navigate = useNavigate();
  const card = (inbox.data ?? []).find(
    (item) =>
      item.state === 'OPEN' &&
      item.kind === InboxKind.Flag &&
      item.projectId === projectId &&
      hookReview(item) !== null,
  );
  if (card === undefined) return null;
  return (
    <Text size="xs">
      This repo’s hooks are off until you review them.{' '}
      <Anchor
        component="button"
        type="button"
        size="xs"
        onClick={() => {
          // A single card's row is keyed by its id, so the Inbox opens on it.
          rememberSelected(InboxTab.Decisions, card.id);
          void navigate({ to: '/inbox', state: ON_CARD });
        }}
      >
        Review Hooks
      </Anchor>
    </Text>
  );
}
