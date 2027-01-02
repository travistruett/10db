import type { CardReplyUpdate as CardReplyUpdateDto } from '@10db/contracts';
import { Text } from '@mantine/core';
import { IconMessageReply } from '@tabler/icons-react';
import { useEffect, useRef } from 'react';
import { useMarkUpdates } from '../../daemon/updates-queries';
import { AskAboutCard, type AskHandle } from './card-ask';
import { CardSection } from './card-section';
import { optionLabel } from './permission-labels';
import { UpdatePage } from './update-page';

/**
 * What an agent said about a card once the card had closed: the answer the card got, then what was asked and said,
 * in the same chat, which still takes a reply.
 */
export function CardReplyUpdate({ update }: { readonly update: CardReplyUpdateDto }) {
  const ask = useRef<AskHandle>(null);
  const { mutate: mark } = useMarkUpdates();
  const { card, at } = update;
  const answered = card.options.find(({ label }) => label === card.answer?.choice);
  // A reply that lands while the builder is talking here is read as it lands.
  const seen = useRef(at);
  useEffect(() => {
    if (seen.current === at) return;
    seen.current = at;
    if (!document.hidden) mark({ updates: [update], read: true });
    // Only a newer reply reads it: not Mark Unread.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [at]);
  return (
    <AskAboutCard item={card} askRef={ask}>
      <UpdatePage
        update={update}
        icon={IconMessageReply}
        kind="Reply to your question"
        sentence="You asked about this card, and the reply came after it closed."
        projectId={card.projectId}
        start={[]}
      >
        {card.answer === null ? null : (
          <CardSection label="What you answered">
            <Text size="sm">
              {answered === undefined ? card.answer.choice : optionLabel(card, answered)}
            </Text>
          </CardSection>
        )}
      </UpdatePage>
    </AskAboutCard>
  );
}
