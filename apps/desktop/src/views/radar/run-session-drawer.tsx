import { ConversationState, type ResearchRunDto } from '@10db/contracts';
import { Box } from '@mantine/core';
import { ConversationList } from '../../conversation';
import { itemEntries } from '../../conversation/item-entries';
import {
  useConversation,
  useConversationItemsState,
  useConversationLive,
} from '../../daemon/conversation-queries';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { SurfaceDrawer } from '../../shell/surface-drawer';

/** A turn is under way in these states. */
const IN_TURN: ReadonlySet<string> = new Set([
  ConversationState.Starting,
  ConversationState.Running,
  ConversationState.WaitingCard,
  ConversationState.Stopping,
]);

/** A run's session, read only: what the agent did and said while it researched. It takes no message. */
export function RunSessionDrawer({
  run,
  opened,
  onClose,
}: {
  readonly run: ResearchRunDto;
  readonly opened: boolean;
  readonly onClose: () => void;
}) {
  const conversation = useConversation(run.conversationId).data;
  const { items, loading } = useConversationItemsState(run.conversationId);
  const live = useConversationLive(run.conversationId);
  const label = conversation?.capabilities.label ?? 'Agent';
  const entries = itemEntries(items, live, {
    sendNow: () => undefined,
    label,
    receipts: false,
    working: conversation !== undefined && IN_TURN.has(conversation.state),
    cards: [],
  });
  return (
    <SurfaceDrawer
      opened={opened}
      onClose={onClose}
      label="What the run did"
      closeLabel="Close"
      widthPx={720}
      title="What the run did · read only"
    >
      {/* The list pads its own sides; the drawer's inset already does, so the steps line up with the title. */}
      <Box
        mx={-16}
        style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}
      >
        {loading ? (
          <Box px="md" pt="md">
            <PageLoading shape={PageLoadingShape.Lines} label="Loading the session" />
          </Box>
        ) : null}
        <ConversationList entries={entries} highlight={null} agentLabel={label} unfolded />
      </Box>
    </SurfaceDrawer>
  );
}
